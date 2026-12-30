import { walletAuth, walletJson, walletRest, walletRpc, walletTopupsEnabled } from "../../_wallet.js";
import { classifyVerifiedWalletTopup } from "./reconciliation-contract.js";

const MAX_RECONCILIATION_BATCH = 10;
const MIN_PENDING_AGE_MS = 5 * 60 * 1000;

export async function onRequestPost({ request, env }) {
  try {
    const auth = await walletAuth(request, env);
    if (auth.error) return auth.error;
    if (!walletTopupsEnabled(env)) {
      return walletJson({ error: "Wallet top-ups are not enabled yet." }, 503);
    }

    const cutoff = new Date(Date.now() - MIN_PENDING_AGE_MS).toISOString();
    const lookup = await walletRest(env,
      "wallet_topups?user_id=eq." + encodeURIComponent(auth.user.id) +
      "&status=eq.pending&created_at=lt." + encodeURIComponent(cutoff) +
      "&select=reference,amount,customer_email&order=created_at.asc&limit=" + MAX_RECONCILIATION_BATCH);
    if (!lookup.ok) return walletJson({ error: "Could not retrieve pending wallet top-ups." }, 502);

    const pending = await lookup.json();
    const summary = { checked: 0, confirmed: 0, closed_unpaid: 0, still_pending: 0, needs_review: 0 };

    for (const topup of pending) {
      summary.checked += 1;
      let response;
      try {
        response = await fetch("https://api.paystack.co/transaction/verify/" + encodeURIComponent(topup.reference), {
          headers: { Authorization: "Bearer " + env.PAYSTACK_SECRET_KEY, "Content-Type": "application/json" }
        });
      } catch {
        summary.still_pending += 1;
        continue;
      }
      if (!response.ok) {
        summary.still_pending += 1;
        continue;
      }

      let result;
      try { result = await response.json(); } catch {
        summary.still_pending += 1;
        continue;
      }
      if (!result?.status || !result?.data) {
        summary.still_pending += 1;
        continue;
      }

      const outcome = classifyVerifiedWalletTopup({
        transaction: result.data,
        reference: topup.reference,
        amount: topup.amount,
        customerEmail: topup.customer_email
      });

      if (outcome === "paid") {
        const credit = await walletRpc(env, "wallet_mark_topup_paid", {
          p_reference: topup.reference,
          p_amount: Number(topup.amount),
          p_provider_transaction_id: String(result.data.id || "")
        });
        if (credit.ok) summary.confirmed += 1;
        else summary.needs_review += 1;
        continue;
      }

      if (outcome === "unpaid") {
        const closed = await walletRest(env,
          "wallet_topups?reference=eq." + encodeURIComponent(topup.reference) +
          "&user_id=eq." + encodeURIComponent(auth.user.id) + "&status=eq.pending",
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Prefer: "return=representation" },
            body: JSON.stringify({ status: "failed", updated_at: new Date().toISOString() })
          });
        if (!closed.ok) {
          summary.needs_review += 1;
          continue;
        }
        const changed = await closed.json();
        if (changed.length === 1) summary.closed_unpaid += 1;
        else summary.still_pending += 1;
        continue;
      }

      if (outcome === "pending") summary.still_pending += 1;
      else summary.needs_review += 1;
    }

    return walletJson({ success: true, ...summary });
  } catch {
    return walletJson({ error: "Wallet top-up reconciliation could not be completed." }, 500);
  }
}
