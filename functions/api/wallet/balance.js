import { walletAuth, walletJson } from "../_wallet.js";

export async function onRequestGet({ request, env }) {
  try {
    if (env.EIS_WALLET_ENABLED !== "true") {
      return walletJson({ error: "Wallet is not enabled yet." }, 503);
    }

    const auth = await walletAuth(request, env);
    if (auth.error) return auth.error;

    const supabaseUrl = String(env.SUPABASE_URL || "").replace(/\/+$/, "");
    const anonKey = env.SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) {
      return walletJson({ error: "Wallet configuration is incomplete." }, 500);
    }

    const response = await fetch(`${supabaseUrl}/rest/v1/rpc/wallet_get_my_balance`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${auth.token}`,
        "Content-Type": "application/json"
      },
      body: "{}"
    });
    if (!response.ok) return walletJson({ error: "Could not retrieve wallet balance." }, 500);
    return walletJson({ success: true, balance: Number(await response.json()) || 0, currency: "NGN" });
  } catch {
    return walletJson({ error: "An unexpected wallet error occurred." }, 500);
  }
}
