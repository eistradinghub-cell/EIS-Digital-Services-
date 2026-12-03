export function walletJson(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

export function walletReference() {
  return "EISW-" + crypto.randomUUID().replace(/-/g, "");
}

export async function walletAuth(request, env) {
  // This integration is still an isolated Preview sandbox. Never allow the
  // wallet endpoints to run on the Production Pages branch.
  const pagesBranch = String(env.CF_PAGES_BRANCH || "").trim();
  if (pagesBranch !== "feat/arewasmart-wallet-integration") {
    return { error: walletJson({ error: "Wallet sandbox is available only in a Preview deployment." }, 404) };
  }
  const supabaseUrl = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) return { error: walletJson({ error: "Wallet authentication configuration is incomplete." }, 500) };
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { error: walletJson({ error: "Authentication required." }, 401) };

  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` }
  });
  if (!response.ok) return { error: walletJson({ error: "Please sign in again." }, 401) };

  return { token, user: await response.json() };
}

export async function walletRest(env, path, options = {}) {
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const supabaseUrl = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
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
  const supabaseUrl = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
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
