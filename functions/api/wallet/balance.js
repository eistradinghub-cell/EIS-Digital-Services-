import { walletAuth, walletJson, walletEnsureAccount, walletRpc } from "../_wallet.js";

export async function onRequestGet({ request, env }) {
  try {
    const auth = await walletAuth(request, env);
    if (auth.error) return auth.error;
    if (env.EIS_WALLET_ENABLED !== "true") {
      return walletJson({ error: "Wallet preview is not enabled yet." }, 503);
    }
    if (!env.SUPABASE_SERVICE_ROLE_KEY || !env.SUPABASE_URL) {
      return walletJson({ error: "Wallet test database configuration is incomplete." }, 500);
    }

    const ready = await walletEnsureAccount(env, auth.user.id);
    if (!ready) return walletJson({ error: "Could not prepare the customer wallet." }, 500);

    const response = await walletRpc(env, "wallet_get_balance_for_user", {
      p_user_id: auth.user.id
    });
    if (!response.ok) return walletJson({ error: "Could not retrieve wallet balance." }, 500);
    return walletJson({ success: true, balance: Number(await response.json()) || 0, currency: "NGN" });
  } catch {
    return walletJson({ error: "An unexpected wallet error occurred." }, 500);
  }
}
