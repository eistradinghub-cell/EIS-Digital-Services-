import { walletAuth, walletJson, walletWithdrawalsEnabled } from "../_wallet.js";

export async function onRequestGet({ request, env }) {
  try {
    const auth = await walletAuth(request, env);
    if (auth.error) return auth.error;
    if (!walletWithdrawalsEnabled(env)) return walletJson({ error: "Automated withdrawals are not enabled yet." }, 503);
    const response = await fetch("https://api.paystack.co/bank?currency=NGN&perPage=200", {
      headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` }
    });
    const result = await response.json();
    if (!response.ok || !result.status || !Array.isArray(result.data)) {
      return walletJson({ error: "Could not load the supported banks." }, 502);
    }
    return walletJson({
      success: true,
      banks: result.data.filter(bank => bank.active !== false).map(bank => ({
        name: String(bank.name || ""),
        code: String(bank.code || ""),
        slug: String(bank.slug || "")
      })).filter(bank => bank.name && bank.code)
    });
  } catch {
    return walletJson({ error: "Bank list is temporarily unavailable." }, 500);
  }
}
