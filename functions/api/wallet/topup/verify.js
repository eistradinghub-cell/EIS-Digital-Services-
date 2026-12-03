import { walletAuth, walletJson, walletRest, walletRpc, walletTopupsEnabled } from "../../_wallet.js";

export async function onRequestPost({ request, env }) {
  try {
    const auth = await walletAuth(request, env);
    if (auth.error) return auth.error;
    if (!walletTopupsEnabled(env)) {
      return walletJson({ error: "Wallet top-ups are not enabled yet." }, 503);
    }
    const paystackKey = env.PAYSTACK_SECRET_KEY;
    if (!paystackKey || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return walletJson({ error: "Wallet payment configuration is incomplete." }, 500);
    }

    let body;
    try { body = await request.json(); }
    catch { return walletJson({ error: "Invalid request body." }, 400); }
    const reference = body?.reference;
    if (typeof reference !== "string" || !/^EISW-[a-f0-9]{32}$/i.test(reference)) {
      return walletJson({ error: "Invalid wallet top-up reference." }, 400);
    }

    const lookup = await walletRest(env,
      `wallet_topups?reference=eq.${encodeURIComponent(reference)}&user_id=eq.${encodeURIComponent(auth.user.id)}&select=reference,amount,status,customer_email,provider_transaction_id`);
    if (!lookup.ok) return walletJson({ error: "Could not retrieve wallet top-up." }, 500);
    const rows = await lookup.json();
    const topup = rows[0];
    if (!topup) return walletJson({ error: "Wallet top-up not found." }, 404);
    if (topup.status === "successful") {
      return walletJson({ success: true, verified: true, reference, amount: Number(topup.amount) });
    }
    if (topup.status !== "pending") return walletJson({ error: "This wallet top-up is not pending." }, 409);

    const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${paystackKey}`, "Content-Type": "application/json" }
    });
    const result = await response.json();
    const tx = result?.data;
    const expectedKobo = Math.round(Number(topup.amount) * 100);
    if (!response.ok || !result.status || !tx) {
      return walletJson({ error: "Could not verify wallet payment with Paystack." }, 502);
    }
    if (tx.reference === reference && ["failed", "abandoned"].includes(String(tx.status).toLowerCase())) {
      await walletRest(env, `wallet_topups?reference=eq.${encodeURIComponent(reference)}&user_id=eq.${encodeURIComponent(auth.user.id)}&status=eq.pending`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "failed", updated_at: new Date().toISOString() })
      });
      return walletJson({ error: "The wallet payment was not successful." }, 400);
    }
    if (
      tx.reference !== reference || tx.status !== "success" || tx.currency !== "NGN" ||
      Number(tx.amount) !== expectedKobo ||
      String(tx.customer?.email || "").trim().toLowerCase() !== String(topup.customer_email || "").trim().toLowerCase()
    ) {
      return walletJson({ error: "Wallet payment details could not be confirmed." }, 409);
    }

    const credited = await walletRpc(env, "wallet_mark_topup_paid", {
      p_reference: reference,
      p_amount: Number(topup.amount),
      p_provider_transaction_id: String(tx.id || "")
    });
    if (!credited.ok) return walletJson({ error: "Payment verified but wallet credit needs reconciliation." }, 502);

    return walletJson({ success: true, verified: true, reference, amount: Number(topup.amount) });
  } catch {
    return walletJson({ error: "An unexpected wallet error occurred." }, 500);
  }
}
