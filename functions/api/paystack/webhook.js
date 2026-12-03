function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function verifyPaystackSignature(rawBody, secret, signature) {
  if (!signature || !/^[a-f0-9]{128}$/i.test(signature)) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const expected = toHex(digest).toLowerCase();
  const supplied = signature.toLowerCase();
  if (expected.length !== supplied.length) return false;
  // Compare every character so the first differing byte does not short-circuit.
  let difference = 0;
  for (let i = 0; i < expected.length; i++) {
    difference |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  }
  return difference === 0;
}

export async function onRequestPost({ request, env }) {
  try {
    const paystackKey = env.PAYSTACK_SECRET_KEY;
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
    // Preserve the existing Production application-payment webhook until
    // its environment is explicitly configured. Preview uses the isolated test URL.
    const configuredSupabaseUrl = env.CF_PAGES_BRANCH === "main"
      ? "https://mbihyrbfeatcynspzune.supabase.co"
      : (env.SUPABASE_URL || "");
    const supabaseUrl = String(configuredSupabaseUrl || "").replace(/\/+$/, "");
    if (!paystackKey || !serviceRoleKey || !supabaseUrl) {
      return json({ error: "Webhook configuration is incomplete." }, 500);
    }

    const rawBody = await request.text();
    const signature = request.headers.get("x-paystack-signature");
    if (!(await verifyPaystackSignature(rawBody, paystackKey, signature))) {
      return json({ error: "Invalid webhook signature." }, 401);
    }

    let event;
    try { event = JSON.parse(rawBody); }
    catch { return json({ error: "Invalid event payload." }, 400); }

    const headers = {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json"
    };

    // Handle verified Paystack bank-transfer lifecycle events separately from charges.
    if (["transfer.success", "transfer.failed", "transfer.reversed"].includes(event?.event)) {
      const transferEvent = event.data;
      const reference = transferEvent?.reference;
      if (typeof reference !== "string" || !/^eiswd-[a-f0-9]{32}$/i.test(reference)) {
        return json({ received: true, ignored: true });
      }

      const withdrawalLookup = await fetch(
        `${supabaseUrl}/rest/v1/wallet_withdrawals?reference=eq.${encodeURIComponent(reference)}&select=id,user_id,beneficiary_id,amount,status`,
        { headers }
      );
      if (!withdrawalLookup.ok) return json({ error: "Could not look up wallet withdrawal." }, 502);
      const withdrawal = (await withdrawalLookup.json())[0];
      if (!withdrawal) return json({ error: "Wallet withdrawal reference not found." }, 404);

      const expectedKobo = Math.round(Number(withdrawal.amount) * 100);
      const expectedEventStatus = event.event === "transfer.success" ? "success" :
        event.event === "transfer.reversed" ? "reversed" : "failed";
      if (
        !Number.isSafeInteger(expectedKobo) || expectedKobo <= 0 ||
        Number(transferEvent.amount) !== expectedKobo || transferEvent.currency !== "NGN" ||
        String(transferEvent.status || "").toLowerCase() !== expectedEventStatus
      ) {
        return json({ error: "Transfer amount or status does not match the wallet withdrawal." }, 409);
      }

      const verification = await fetch(
        `https://api.paystack.co/transfer/verify/${encodeURIComponent(reference)}`,
        { headers: { Authorization: `Bearer ${paystackKey}`, "Content-Type": "application/json" } }
      );
      if (!verification.ok) return json({ error: "Could not verify bank transfer with Paystack." }, 502);
      const verified = await verification.json();
      const verifiedTransfer = verified?.data;
      if (
        !verified.status || !verifiedTransfer ||
        verifiedTransfer.reference !== reference ||
        Number(verifiedTransfer.amount) !== expectedKobo ||
        verifiedTransfer.currency !== "NGN" ||
        String(verifiedTransfer.status || "").toLowerCase() !== expectedEventStatus
      ) {
        return json({ error: "Paystack transfer verification did not match." }, 409);
      }

      const beneficiaryLookup = await fetch(
        `${supabaseUrl}/rest/v1/wallet_beneficiaries?id=eq.${encodeURIComponent(withdrawal.beneficiary_id)}&user_id=eq.${encodeURIComponent(withdrawal.user_id)}&select=recipient_code`,
        { headers }
      );
      if (!beneficiaryLookup.ok) return json({ error: "Could not verify withdrawal recipient." }, 502);
      const beneficiary = (await beneficiaryLookup.json())[0];
      const verifiedRecipientCode = String(verifiedTransfer.recipient?.recipient_code || "");
      if (!beneficiary || !verifiedRecipientCode || beneficiary.recipient_code !== verifiedRecipientCode) {
        return json({ error: "Paystack recipient does not match the saved bank beneficiary." }, 409);
      }

      const finalStatus = event.event === "transfer.success" ? "successful" :
        event.event === "transfer.reversed" ? "reversed" : "failed";
      const update = await fetch(`${supabaseUrl}/rest/v1/rpc/wallet_update_withdrawal_status`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          p_reference: reference,
          p_status: finalStatus,
          p_transfer_code: String(verifiedTransfer.transfer_code || ""),
          p_session_id: verifiedTransfer.session?.id == null ? null : String(verifiedTransfer.session.id),
          p_error_message: finalStatus === "successful" ? null : "Paystack reported that the bank transfer did not complete."
        })
      });
      if (!update.ok) return json({ error: "Wallet withdrawal status needs reconciliation." }, 502);
      return json({ received: true, wallet_withdrawal_processed: true, status: finalStatus });
    }

    // Preserve the existing application-payment and wallet top-up charge workflow.
    if (event?.event !== "charge.success") return json({ received: true });

    const tx = event.data;
    const reference = tx?.reference;
    if (
      typeof reference !== "string" ||
      !/^(?:EIS[-_][a-f0-9]{32}|EISW-[a-f0-9]{32})$/i.test(reference) ||
      tx?.status !== "success" ||
      tx?.currency !== "NGN" ||
      !Number.isSafeInteger(Number(tx?.amount)) ||
      Number(tx.amount) <= 0
    ) {
      return json({ error: "Invalid successful transaction details." }, 400);
    }

    // Wallet top-ups are handled separately from existing service payments.
    // This preserves the existing application-payment workflow.
    if (/^EISW-[a-f0-9]{32}$/i.test(reference)) {
      const topupLookup = await fetch(
        `${supabaseUrl}/rest/v1/wallet_topups?reference=eq.${encodeURIComponent(reference)}&select=reference,user_id,amount,status,customer_email,provider_transaction_id`,
        { headers }
      );
      if (!topupLookup.ok) return json({ error: "Could not look up wallet top-up." }, 502);
      const topupRows = await topupLookup.json();
      const topup = topupRows[0];
      if (!topup) return json({ error: "Wallet top-up reference not found." }, 404);

      const expectedKobo = Math.round(Number(topup.amount) * 100);
      if (!Number.isSafeInteger(expectedKobo) || expectedKobo <= 0 || Number(tx.amount) !== expectedKobo) {
        return json({ error: "Wallet top-up amount does not match." }, 409);
      }

      const topupVerification = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        { headers: { Authorization: `Bearer ${paystackKey}`, "Content-Type": "application/json" } }
      );
      if (!topupVerification.ok) return json({ error: "Could not verify wallet payment with Paystack." }, 502);
      const topupVerified = await topupVerification.json();
      const verifiedTopupTx = topupVerified?.data;
      if (
        !topupVerified.status || !verifiedTopupTx ||
        verifiedTopupTx.reference !== reference ||
        verifiedTopupTx.status !== "success" ||
        verifiedTopupTx.currency !== "NGN" ||
        Number(verifiedTopupTx.amount) !== expectedKobo ||
        String(verifiedTopupTx.customer?.email || "").trim().toLowerCase() !==
          String(topup.customer_email || "").trim().toLowerCase() ||
        (tx.id != null && String(verifiedTopupTx.id) !== String(tx.id))
      ) {
        return json({ error: "Paystack wallet transaction verification did not match." }, 409);
      }

      const credit = await fetch(`${supabaseUrl}/rest/v1/rpc/wallet_mark_topup_paid`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          p_reference: reference,
          p_amount: Number(topup.amount),
          p_provider_transaction_id: String(verifiedTopupTx.id || "")
        })
      });
      if (!credit.ok) return json({ error: "Wallet credit requires reconciliation." }, 502);
      return json({ received: true, wallet_topup_processed: true });
    }

    const lookup = await fetch(
      `${supabaseUrl}/rest/v1/payments?reference=eq.${encodeURIComponent(reference)}&select=reference,user_id,amount,status`,
      { headers }
    );
    if (!lookup.ok) return json({ error: "Could not look up payment." }, 502);

    const rows = await lookup.json();
    const payment = rows[0];
    if (!payment) return json({ error: "Payment reference not found." }, 404);

    const expectedKobo = Math.round(Number(payment.amount) * 100);
    if (!Number.isSafeInteger(expectedKobo) || expectedKobo <= 0 || Number(tx.amount) !== expectedKobo) {
      return json({ error: "Paid amount does not match the expected amount." }, 409);
    }

    // Confirm the webhook against Paystack's transaction verification API.
    const verification = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${paystackKey}`, "Content-Type": "application/json" } }
    );
    if (!verification.ok) return json({ error: "Could not verify transaction with Paystack." }, 502);

    const verified = await verification.json();
    const verifiedTx = verified?.data;
    if (
      !verified.status ||
      !verifiedTx ||
      verifiedTx.reference !== reference ||
      verifiedTx.status !== "success" ||
      verifiedTx.currency !== "NGN" ||
      Number(verifiedTx.amount) !== expectedKobo ||
      (tx.id != null && String(verifiedTx.id) !== String(tx.id))
    ) {
      return json({ error: "Paystack transaction verification did not match." }, 409);
    }

    // Confirm the verified transaction was paid by the account that owns this reference.
    if (payment.user_id) {
      const ownerResponse = await fetch(
        `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(payment.user_id)}&select=email`,
        { headers }
      );
      if (!ownerResponse.ok) return json({ error: "Could not confirm payment owner." }, 502);

      const owners = await ownerResponse.json();
      const ownerEmail = String(owners[0]?.email || "").trim().toLowerCase();
      const paidEmail = String(verifiedTx.customer?.email || "").trim().toLowerCase();
      if (!ownerEmail || !paidEmail || ownerEmail !== paidEmail) {
        return json({ error: "Payment customer does not match the account owner." }, 409);
      }
    }

    // Idempotent: never downgrade a consumed payment or overwrite another state.
    if (payment.status === "successful" || payment.status === "used") {
      return json({ received: true, already_processed: true });
    }
    if (payment.status !== "pending") {
      return json({ received: true, ignored: true });
    }

    const update = await fetch(
      `${supabaseUrl}/rest/v1/payments?reference=eq.${encodeURIComponent(reference)}&status=eq.pending`,
      {
        method: "PATCH",
        headers: { ...headers, Prefer: "return=representation" },
        body: JSON.stringify({ status: "successful" })
      }
    );
    if (!update.ok) return json({ error: "Could not update payment." }, 502);

    const changed = await update.json();
    return json({ received: true, processed: changed.length === 1 });
  } catch {
    return json({ error: "Webhook processing failed." }, 500);
  }
}
