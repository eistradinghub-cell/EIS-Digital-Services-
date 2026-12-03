import { walletJson, walletRest, walletWithdrawalsEnabled } from "../wallet/_wallet.js";

export async function onRequestPost({ request, env }) {
  try {
    if (!walletWithdrawalsEnabled(env)) return walletJson({ error: "Withdrawal approval is not enabled." }, 400);
    let body;
    try { body = await request.json(); } catch { return walletJson({ error: "Invalid approval request." }, 400); }

    const reference = String(body?.reference || "");
    const amount = Number(body?.amount);
    const currency = String(body?.currency || "").toUpperCase();
    const source = String(body?.source || "").toLowerCase();
    const requestRecipient = typeof body?.recipient === "string"
      ? body.recipient
      : String(body?.recipient?.recipient_code || "");

    if (!/^EISWD-[a-f0-9]{32}$/i.test(reference) ||
        !Number.isSafeInteger(amount) || amount <= 0 ||
        currency !== "NGN" || source !== "balance") {
      return walletJson({ error: "Transfer request is not an EIS wallet withdrawal." }, 400);
    }

    const lookup = await walletRest(env,
      "wallet_withdrawals?reference=eq." + encodeURIComponent(reference) +
      "&select=id,user_id,beneficiary_id,amount,status");
    if (!lookup.ok) return walletJson({ error: "Could not verify the withdrawal request." }, 400);
    const withdrawal = (await lookup.json())[0];
    if (!withdrawal || !["processing", "pending"].includes(String(withdrawal.status))) {
      return walletJson({ error: "Withdrawal reference is not authorised." }, 400);
    }

    const expectedKobo = Math.round(Number(withdrawal.amount) * 100);
    if (amount !== expectedKobo) return walletJson({ error: "Transfer amount does not match." }, 400);

    const beneficiaryLookup = await walletRest(env,
      "wallet_beneficiaries?id=eq." + encodeURIComponent(withdrawal.beneficiary_id) +
      "&user_id=eq." + encodeURIComponent(withdrawal.user_id) + "&select=recipient_code");
    if (!beneficiaryLookup.ok) return walletJson({ error: "Could not verify the bank beneficiary." }, 400);
    const beneficiary = (await beneficiaryLookup.json())[0];
    if (!beneficiary?.recipient_code || (requestRecipient && requestRecipient !== beneficiary.recipient_code)) {
      return walletJson({ error: "Transfer recipient does not match the approved bank account." }, 400);
    }

    // Confirm the transfer exists on Paystack and matches our reserved wallet request.
    const verification = await fetch(
      "https://api.paystack.co/transfer/verify/" + encodeURIComponent(reference),
      { headers: { Authorization: "Bearer " + env.PAYSTACK_SECRET_KEY } }
    );
    if (!verification.ok) return walletJson({ error: "Paystack could not verify this transfer." }, 400);
    const result = await verification.json();
    const transfer = result?.data;
    const verifiedRecipient = String(transfer?.recipient?.recipient_code || "");
    if (!result.status || !transfer || transfer.reference !== reference ||
        Number(transfer.amount) !== expectedKobo || String(transfer.currency).toUpperCase() !== "NGN" ||
        verifiedRecipient !== beneficiary.recipient_code ||
        !["received", "pending"].includes(String(transfer.status || "").toLowerCase())) {
      return walletJson({ error: "Transfer details failed EIS security checks." }, 400);
    }

    return walletJson({ approved: true });
  } catch {
    return walletJson({ error: "Could not validate this transfer request." }, 400);
  }
}
