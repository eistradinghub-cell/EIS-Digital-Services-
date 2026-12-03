export function walletJson(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

export function walletReference() {
  return "EISW-" + crypto.randomUUID().replace(/-/g, "");
}

const CUSTOMER_AUTH_URL = "https://mbihyrbfeatcynspzune.supabase.co";
const CUSTOMER_AUTH_KEY = "sb_publishable_alh5WL2JbOK6yW_5z5Fq4A_kJQHWt1-";

export async function walletAuth(request, env) {
  // Wallet access is intentionally restricted to the Production Pages deployment.
  // Preview and feature branches cannot read or mutate the live wallet database.
  if (String(env.CF_PAGES_BRANCH || "").trim() !== "main") {
    return { error: walletJson({ error: "The live wallet is available only on the EIS production site." }, 404) };
  }
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { error: walletJson({ error: "Authentication required." }, 401) };

  const response = await fetch(`${CUSTOMER_AUTH_URL}/auth/v1/user`, {
    headers: { apikey: CUSTOMER_AUTH_KEY, Authorization: `Bearer ${token}` }
  });
  if (!response.ok) return { error: walletJson({ error: "Your customer session could not be verified. Please sign in again." }, 401) };
  const user = await response.json();
  if (!user?.id || !user?.email) return { error: walletJson({ error: "Customer account details are incomplete." }, 401) };
  return { token, user };
}

export function walletTopupsEnabled(env) {
  const liveKey = String(env.PAYSTACK_SECRET_KEY || "");
  return String(env.CF_PAGES_BRANCH || "").trim() === "main" && /^sk_live_/i.test(liveKey) && env.EIS_WALLET_ENABLED !== "false";
}

export async function walletRest(env, path, options = {}) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = String(String(env.CF_PAGES_BRANCH || "").trim() === "main" ? CUSTOMER_AUTH_URL : (env.SUPABASE_URL || "")).replace(/\/+$/, "");
  if (!key || !supabaseUrl) throw new Error("Supabase wallet configuration is incomplete.");
  return fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      ...(options.headers || {})
    }
  });
}

export async function walletRpc(env, name, body) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = String(String(env.CF_PAGES_BRANCH || "").trim() === "main" ? CUSTOMER_AUTH_URL : (env.SUPABASE_URL || "")).replace(/\/+$/, "");
  if (!key || !supabaseUrl) throw new Error("Supabase wallet configuration is incomplete.");
  return fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

export async function walletEnsureAccount(env, userId) {
  const response = await walletRest(env, "wallet_accounts?on_conflict=user_id", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Prefer: "resolution=ignore-duplicates,return=minimal"
    },
    body: JSON.stringify({ user_id: userId, currency: "NGN" })
  });
  return response.ok;
}


export function walletWithdrawalsEnabled(env) {
  const liveKey = String(env.PAYSTACK_SECRET_KEY || "");
  return String(env.CF_PAGES_BRANCH || "").trim() === "main" &&
    /^sk_live_/i.test(liveKey) &&
    Boolean(env.SUPABASE_SERVICE_ROLE_KEY) &&
    String(env.EIS_WALLET_WITHDRAWALS_ENABLED || "").toLowerCase() === "true";
}
