import { walletAuth, walletJson, walletEnsureAccount, walletRpc, walletTopupsEnabled, walletWithdrawalsEnabled } from "../_wallet.js";

export async function onRequestGet({ request, env }) {
  try {
    const auth = await walletAuth(request, env);
    if (auth.error) return auth.error;
    if (!env.SUPABASE_SERVICE_ROLE_KEY) {
      return walletJson({ error: "Wallet database credentials are not configured." }, 500);
    }

    const ready = await walletEnsureAccount(env, auth.user.id);
    if (!ready) return walletJson({ error: "Could not prepare the customer wallet." }, 500);

    const response = await walletRpc(env, "wallet_get_balance_for_user", {
      p_user_id: auth.user.id
    });
    if (!response.ok) return walletJson({ error: "Could not retrieve wallet balance." }, 500);
    return walletJson({ success: true, balance: Number(await response.json()) || 0, currency: "NGN", topups_enabled: walletTopupsEnabled(env), withdrawals_enabled: walletWithdrawalsEnabled(env) });
  } catch {
    return walletJson({ error: "An unexpected wallet error occurred." }, 500);
  }
}
