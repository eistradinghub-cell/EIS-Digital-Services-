import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = "https://mbihyrbfeatcynspzune.supabase.co";
const POLLER_URL = SUPABASE_URL + "/functions/v1/arewasmart-verification-poller";
const MATCHABLE_TYPES = new Set(["bvn_retrieval", "nin_ipe", "nin_personalisation"]);

function reply(data: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

async function readJson(response: Response): Promise<any> {
  try { return await response.json(); } catch { return null; }
}

function safeReference(value: unknown): string {
  const text = String(value ?? "").trim();
  return /^[A-Za-z0-9_-]{6,100}$/.test(text) ? text : "";
}

function normalizeServiceType(value: unknown): string {
  const type = String(value ?? "").toLowerCase().replace(/[\s-]+/g, "_");
  if (["nin_ipe_clearance", "ipe_clearance"].includes(type)) return "nin_ipe";
  if (["bvn_search", "bvn_phone_search", "bvn_phone_no"].includes(type)) return "bvn_retrieval";
  if (["nin_personalisation", "nin_personalization"].includes(type)) return "nin_personalisation";
  return type;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return mismatch === 0;
}

async function validSignature(rawBody: string, supplied: string, secret: string): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/i.test(supplied)) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const expected = [...new Uint8Array(signed)].map(value => value.toString(16).padStart(2, "0")).join("");
  return constantTimeEqual(expected.toLowerCase(), supplied.toLowerCase());
}

async function rest(path: string, serviceKey: string, method = "GET", body?: unknown) {
  return fetch(SUPABASE_URL + "/rest/v1/" + path, {
    method,
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10000)
  });
}

async function rpc(name: string, args: Record<string, unknown>, serviceKey: string) {
  const response = await rest("rpc/" + name, serviceKey, "POST", args);
  const payload = await readJson(response);
  if (!response.ok) throw new Error(String(payload?.message || payload?.details || name + " failed"));
  return payload;
}

async function queueImmediateCheck(serviceKey: string) {
  const token = await rpc("get_eis_verification_poller_secret", {}, serviceKey);
  if (typeof token !== "string" || !token) throw new Error("Poller token is unavailable.");
  const response = await fetch(POLLER_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: "sb_publishable_alh5WL2JbOK6yW_5z5Fq4A_kJQHWt1-",
      "x-eis-poller-token": token
    },
    body: "{}",
    signal: AbortSignal.timeout(65000)
  });
  if (!response.ok) throw new Error("Immediate verification check was not accepted.");
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return reply({ error: "Method not allowed." }, 405);

  const secret = Deno.env.get("AREWASMART_WEBHOOK_SECRET");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || !serviceKey) return reply({ error: "Arewa Smart webhook is not configured." }, 503);

  try {
    const rawBody = await request.text();
    if (!rawBody || rawBody.length > 1024 * 1024) return reply({ error: "Invalid webhook payload." }, 400);

    const signature = request.headers.get("X-ArewaSmart-Signature") || "";
    if (!await validSignature(rawBody, signature, secret)) return reply({ error: "Invalid signature." }, 401);

    let payload: any;
    try { payload = JSON.parse(rawBody); } catch { return reply({ error: "Invalid JSON payload." }, 400); }

    const headerEvent = String(request.headers.get("X-ArewaSmart-Event") || "").trim();
    const event = String(payload?.event || headerEvent).trim();
    if (!event || (headerEvent && payload?.event && headerEvent !== String(payload.event))) {
      return reply({ error: "Webhook event header does not match its payload." }, 400);
    }

    if (!["agency.completed", "agency.failed", "agency.status_updated"].includes(event)) {
      return reply({ status: "ok", ignored: true });
    }

    const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
    const reference = safeReference(data.reference || data.transaction_ref);
    const trackingId = safeReference(data.tracking_id);
    const refs = [...new Set([reference, trackingId].filter(Boolean))];
    if (!refs.length) {
      console.warn("Arewa Smart agency webhook has no usable reference:", event);
      return reply({ status: "ok", matched: false });
    }

    const providerType = normalizeServiceType(data.service_type || data.service_name || data.service);
    const supportedType = MATCHABLE_TYPES.has(providerType) ? providerType : "";
    const filters = refs.flatMap(value => [
      "provider_reference.eq." + value,
      "provider_transaction_ref.eq." + value
    ]).join(",");
    const query = new URLSearchParams({
      select: "id,service_type,provider_reference,provider_transaction_ref,status",
      or: "(" + filters + ")",
      status: "in.(processing,unknown)",
      order: "created_at.desc",
      limit: "3"
    });
    const lookup = await rest("wallet_verification_requests?" + query.toString(), serviceKey);
    const rows = await readJson(lookup);
    if (!lookup.ok || !Array.isArray(rows)) throw new Error("Could not locate the matching verification request.");

    const matches = rows.filter(row =>
      MATCHABLE_TYPES.has(String(row.service_type)) &&
      (!supportedType || supportedType === String(row.service_type))
    );
    if (matches.length !== 1) {
      console.warn("Arewa Smart webhook could not be uniquely matched:", {
        event,
        providerType: providerType || "unknown",
        candidateCount: matches.length
      });
      return reply({ status: "ok", matched: false, review_required: matches.length > 1 });
    }

    const row = matches[0];
    const providerStatus = String(data.status || event).toLowerCase().slice(0, 80);
    const message = String(data.comment || data.message || (
      event === "agency.completed" ? "Arewa Smart has marked your request as completed. EIS is retrieving the final result." :
      event === "agency.failed" ? "Arewa Smart has marked the request as failed. EIS is confirming the final status before any wallet refund." :
      "Arewa Smart has updated your request. EIS will check the latest status."
    )).slice(0, 300);

    const update = await rest(
      "wallet_verification_requests?id=eq." + encodeURIComponent(String(row.id)),
      serviceKey,
      "PATCH",
      {
        last_provider_status: providerStatus,
        progress_message: message,
        ...(reference ? { provider_transaction_ref: reference } : {}),
        ...(trackingId && !row.provider_reference ? { provider_reference: trackingId } : {}),
        next_provider_check_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      }
    );
    if (!update.ok) throw new Error("Could not queue the verification status update.");

    const background = queueImmediateCheck(serviceKey).catch(error => {
      console.error("Immediate verification check deferred to scheduled poller:", error instanceof Error ? error.name : "unexpected_error");
    });
    // @ts-ignore Supabase Edge Runtime background-task API.
    EdgeRuntime.waitUntil(background);

    return reply({ status: "ok", matched: true, queued: true });
  } catch (error) {
    console.error("Arewa Smart webhook handler failed:", error instanceof Error ? error.name : "unexpected_error");
    return reply({ error: "Webhook processing failed. Arewa Smart may retry this event." }, 500);
  }
});
