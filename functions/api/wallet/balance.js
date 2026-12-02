import { walletAuth, walletJson } from "../_wallet.js";

const SUPABASE_URL = "https://mbihyrbfeatcynspzune.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_alh5WL2JbOK6yW_5z5Fq4A_kJQHWt1-";

export async function onRequestGet({ request, env }) {
  try {
    if (env.EIS_WALLET_ENABLED !== "true") {
      return walletJson({ error: "Wallet is not enabled yet." }, 503);
    }
    const auth = await walletAuth(request);
    if (auth.error) return auth.error;
    const token = auth.token;
    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/wallet_get_my_balance`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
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
