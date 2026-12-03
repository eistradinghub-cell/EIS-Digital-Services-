import { walletAuth, walletJson, walletReference, walletRest } from "../../_wallet.js";

export async function onRequestPost({ request, env }) {
  try {
    const auth = await walletAuth(request, env);
    if (auth.error) return auth.error;

    if (env.EIS_WALLET_ENABLED !== "true") {
      return walletJson({ error: "Wallet top-ups are not enabled yet." }, 503);
    }

    const paystackKey = env.PAYSTACK_SECRET_KEY;
    if (!paystackKey || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return walletJson({ error: "Wallet payment configuration is incomplete." }, 500);
    }

    let body;
    try { body = await request.json(); }
    catch { return walletJson({ error: "Invalid request body." }, 400); }

    const amount = Number(body?.amount);
    // Initial policy: whole-naira top-ups between ₦1,000 and ₦500,000.
    // Keep this configurable/reviewable before production rollout.
    if (!Number.isSafeInteger(amount) || amount < 1000 || amount > 500000) {
      return walletJson({ error: "Enter a wallet top-up between ₦1,000 and ₦500,000." }, 400);
    }

    const reference = walletReference();
    const insert = await walletRest(env, "wallet_topups", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({
        user_id: auth.user.id,
        reference,
        amount,
        status: "pending",
        customer_email: auth.user.email
      })
    });
    if (!insert.ok) return walletJson({ error: "Could not create wallet top-up." }, 500);

    const paystack = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${paystackKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: auth.user.email,
        amount: amount * 100,
        currency: "NGN",
        reference,
        callback_url: new URL("/dashboard.html?wallet_topup=1", request.url).toString(),
        metadata: { eis_wallet_topup: true, user_id: auth.user.id }
      })
    });
    const result = await paystack.json();

    if (!paystack.ok || !result.status || !result.data?.authorization_url) {
      await walletRest(env, `wallet_topups?reference=eq.${encodeURIComponent(reference)}&status=eq.pending`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "failed", updated_at: new Date().toISOString() })
      });
      return walletJson({ error: "Paystack could not initialize this wallet top-up." }, 502);
    }

    return walletJson({
      success: true,
      reference,
      amount,
      authorization_url: result.data.authorization_url
    });
  } catch {
    return walletJson({ error: "An unexpected wallet error occurred." }, 500);
  }
}
