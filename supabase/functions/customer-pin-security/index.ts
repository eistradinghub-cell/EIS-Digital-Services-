import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!;
const ITERATIONS = 310000;
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const passwordAuth = createClient(SUPABASE_URL, ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function respond(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0));
}

async function hashPin(pin: string, salt: Uint8Array) {
  // The service-role key is used only as a server-side pepper; it never leaves this function.
  const material = new TextEncoder().encode(`${pin}:${SERVICE_ROLE_KEY}`);
  const key = await crypto.subtle.importKey("raw", material, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  return toBase64(new Uint8Array(bits));
}

function constantTimeEqual(a: string, b: string) {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  const max = Math.max(left.length, right.length);
  for (let i = 0; i < max; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

function base64UrlEncode(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")), char => char.charCodeAt(0));
}

function readJwtClaims(jwt: string) {
  const part = jwt.split(".")[1];
  if (!part) throw new Error("Invalid authenticated session.");
  return JSON.parse(new TextDecoder().decode(base64UrlDecode(part)));
}

async function getUnlockSigningKey() {
  return await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SERVICE_ROLE_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function issueUnlockToken(userToken: string, userId: string) {
  const claims = readJwtClaims(userToken);
  if (claims.sub !== userId || typeof claims.session_id !== "string") {
    throw new Error("Could not bind PIN access to this browser session.");
  }
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({
    sub: userId,
    sid: claims.session_id,
    exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
  })));
  const signature = await crypto.subtle.sign(
    "HMAC",
    await getUnlockSigningKey(),
    new TextEncoder().encode(payload),
  );
  return payload + "." + base64UrlEncode(new Uint8Array(signature));
}

async function validateUnlockToken(unlockToken: string, userToken: string, userId: string) {
  try {
    const [payload, signature, extra] = String(unlockToken || "").split(".");
    if (!payload || !signature || extra) return false;
    const validSignature = await crypto.subtle.verify(
      "HMAC",
      await getUnlockSigningKey(),
      base64UrlDecode(signature),
      new TextEncoder().encode(payload),
    );
    if (!validSignature) return false;
    const stored = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
    const claims = readJwtClaims(userToken);
    return stored.sub === userId &&
      stored.sid === claims.session_id &&
      claims.sub === userId &&
      Number(stored.exp) > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

async function savePin(userId: string, pin: string, upsert: boolean) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const pin_hash = await hashPin(pin, salt);
  const record = {
    user_id: userId,
    pin_hash,
    pin_salt: toBase64(salt),
    failed_attempts: 0,
    locked_until: null,
    updated_at: new Date().toISOString(),
  };

  const query = upsert
    ? admin.from("customer_security_pins").upsert(record, { onConflict: "user_id" })
    : admin.from("customer_security_pins").insert(record);

  const { error } = await query;
  if (error) throw error;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return respond(405, { error: "Method not allowed." });

  try {
    const authorization = req.headers.get("Authorization") ?? "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!token) return respond(401, { error: "Your session has expired. Please sign in again." });

    const { data: authData, error: authError } = await admin.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return respond(401, { error: "Your session is invalid. Please sign in again." });

    const { data: profile } = await admin
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();

    if (["admin", "super_admin"].includes(String(profile?.role ?? "").toLowerCase())) {
      return respond(403, { error: "Customer PIN security is not enabled for administrator accounts." });
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "");

    const { data: existing, error: lookupError } = await admin
      .from("customer_security_pins")
      .select("pin_hash, pin_salt, failed_attempts, locked_until")
      .eq("user_id", user.id)
      .maybeSingle();

    if (lookupError) throw lookupError;

    if (action === "status") {
      const sessionUnlocked = existing?.pin_hash
        ? await validateUnlockToken(String(body?.unlockToken ?? ""), token, user.id)
        : false;
      return respond(200, {
        pinConfigured: Boolean(existing?.pin_hash),
        sessionUnlocked,
      });
    }

    if (action === "set" || action === "verify" || action === "reset") {
      const pin = String(body?.pin ?? "");
      if (!/^\d{4}$/.test(pin)) return respond(400, { error: "PIN must contain exactly four digits." });
    }

    if (action === "set") {
      if (existing) return respond(409, { error: "A PIN already exists. Use Forgot PIN to change it." });
      await savePin(user.id, String(body.pin), false);
      return respond(200, {
        success: true,
        unlockToken: await issueUnlockToken(token, user.id),
      });
    }

    if (action === "verify") {
      if (!existing) return respond(409, { error: "PIN setup is required before you can continue." });
      if (existing.locked_until && new Date(existing.locked_until).getTime() > Date.now()) {
        const retryAfter = Math.ceil((new Date(existing.locked_until).getTime() - Date.now()) / 1000);
        return respond(429, { error: "Too many incorrect attempts. Please wait before trying again.", retryAfter });
      }

      const candidate = await hashPin(String(body.pin), fromBase64(existing.pin_salt));
      if (!constantTimeEqual(candidate, existing.pin_hash)) {
        const attempts = Number(existing.failed_attempts ?? 0) + 1;
        const lockedUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
        const { error } = await admin.from("customer_security_pins")
          .update({ failed_attempts: attempts, locked_until: lockedUntil, updated_at: new Date().toISOString() })
          .eq("user_id", user.id);
        if (error) throw error;
        return respond(401, {
          error: lockedUntil ? "Five incorrect PIN attempts. Access is temporarily locked for 15 minutes." : "Incorrect PIN. Please try again.",
          attemptsRemaining: Math.max(0, 5 - attempts),
        });
      }

      const { error } = await admin.from("customer_security_pins")
        .update({ failed_attempts: 0, locked_until: null, updated_at: new Date().toISOString() })
        .eq("user_id", user.id);
      if (error) throw error;
      return respond(200, {
        success: true,
        unlockToken: await issueUnlockToken(token, user.id),
      });
    }

    if (action === "reset") {
      const password = String(body?.password ?? "");
      if (!password) return respond(400, { error: "Enter your EIS account password to continue." });

      const { data: passwordData, error: passwordError } = await passwordAuth.auth.signInWithPassword({
        email: user.email ?? "",
        password,
      });

      if (passwordError || passwordData?.user?.id !== user.id) {
        return respond(401, { error: "The account password is incorrect. Please try again." });
      }

      await passwordAuth.auth.signOut({ scope: "local" });
      await savePin(user.id, String(body.pin), true);
      return respond(200, {
        success: true,
        unlockToken: await issueUnlockToken(token, user.id),
      });
    }

    return respond(400, { error: "Unsupported PIN security action." });
  } catch (error) {
    console.error("Customer PIN security error:", error);
    return respond(500, { error: "We could not complete that security request. Please try again." });
  }
});