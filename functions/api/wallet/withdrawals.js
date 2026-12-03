import {
  walletAuth, walletJson, walletReference, walletRest, walletRpc, walletWithdrawalsEnabled
} from "../_wallet.js";

async function sha256(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeAccountName(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]/g, "");
}

async function updateWithdrawal(env, reference, status, transferCode = null, errorMessage = null) {
  return walletRpc(env, "wallet_update_withdrawal_status", {
    p_reference: reference,
    p_status: status,
    p_transfer_code: transferCode,
    p_session_id: null,
    p_error_message: errorMessage
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await walletAuth(request, env);
  if (auth.error) return auth.error;
  if (!walletWithdrawalsEnabled(env)) return walletJson({ error: "Automated withdrawals are not enabled yet." }, 503);
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return walletJson({ error: "Wallet database credentials are not configured." }, 500);

  let body;
  try { body = await request.json(); } catch { return walletJson({ error: "Invalid request body." }, 400); }

  const amount = Number(body?.amount);
  const bankCode = String(body?.bank_code || "").trim();
  const accountNumber = String(body?.account_number || "").replace(/\D/g, "");
  const submittedAccountName = String(body?.account_name || "").trim();
  const idempotencyKey = String(body?.idempotency_key || "").toLowerCase();
  if (!Number.isSafeInteger(amount) || amount < 50 || amount > 10000000 || !bankCode || !/^\d{10}$/.test(accountNumber) ||
      !submittedAccountName || !/^[a-f0-9-]{36}$/.test(idempotencyKey)) {
    return walletJson({ error: "Check the withdrawal amount and verified bank details." }, 400);
  }

  const canonical = JSON.stringify({
    user_id: auth.user.id, amount, bank_code: bankCode,
    account_number: accountNumber, account_name: submittedAccountName.toLowerCase()
  });
  const requestHash = await sha256(canonical);

  try {
    const existingResponse = await walletRest(env,
      "wallet_withdrawals?user_id=eq." + encodeURIComponent(auth.user.id) +
      "&idempotency_key=eq." + encodeURIComponent(idempotencyKey) +
      "&select=id,reference,amount,status,provider_transfer_code,created_at");
    if (!existingResponse.ok) return walletJson({ error: "Could not check the withdrawal request." }, 500);
    const existing = (await existingResponse.json())[0];
    if (existing) {
      const hashResponse = await walletRest(env,
        "wallet_withdrawals?user_id=eq." + encodeURIComponent(auth.user.id) +
        "&idempotency_key=eq." + encodeURIComponent(idempotencyKey) + "&select=request_hash");
      const hashRows = hashResponse.ok ? await hashResponse.json() : [];
      if (hashRows[0]?.request_hash !== requestHash) {
        return walletJson({ error: "This withdrawal request key has already been used. Start a new request." }, 409);
      }
      return walletJson({ success: true, reference: existing.reference, amount: Number(existing.amount), status: existing.status, already_received: true }, 202);
    }

    // Verify again on the server. Never trust the account name supplied by the browser.
    const resolveUrl = new URL("https://api.paystack.co/bank/resolve");
    resolveUrl.searchParams.set("account_number", accountNumber);
    resolveUrl.searchParams.set("bank_code", bankCode);
    const resolveResponse = await fetch(resolveUrl, {
      headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` }
    });
    const resolved = await resolveResponse.json();
    const accountName = String(resolved?.data?.account_name || "").trim();
    if (!resolveResponse.ok || !resolved.status || !accountName ||
        accountName.toLowerCase() !== submittedAccountName.toLowerCase()) {
      return walletJson({ error: "Bank account verification has changed. Verify the account again before withdrawing." }, 422);
    }

    const profileResponse = await walletRest(env,
      "profiles?id=eq." + encodeURIComponent(auth.user.id) + "&select=full_name");
    if (!profileResponse.ok) return walletJson({ error: "Could not verify the name on your EIS profile." }, 502);
    const profileName = String((await profileResponse.json())[0]?.full_name || "").trim();
    if (!profileName || normalizeAccountName(profileName) !== normalizeAccountName(accountName)) {
      return walletJson({ error: "For security, the bank account name must match the full name on your EIS profile. Update your profile details or contact support." }, 403);
    }

    const bankListResponse = await fetch("https://api.paystack.co/bank?currency=NGN&perPage=200", {
      headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` }
    });
    const bankList = await bankListResponse.json();
    const bank = bankList?.data?.find(item => String(item.code) === bankCode && item.active !== false);
    if (!bankListResponse.ok || !bankList.status || !bank) {
      return walletJson({ error: "The selected bank is not currently supported for transfers." }, 422);
    }

    const recipientResponse = await fetch("https://api.paystack.co/transferrecipient", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        type: "nuban",
        name: accountName,
        account_number: accountNumber,
        bank_code: bankCode,
        currency: "NGN",
        email: auth.user.email
      })
    });
    const recipientResult = await recipientResponse.json();
    const recipientCode = String(recipientResult?.data?.recipient_code || "");
    if (!recipientResponse.ok || !recipientResult.status || !recipientCode) {
      return walletJson({ error: "Paystack could not register this bank account for payouts." }, 502);
    }

    const beneficiaryInsert = await walletRest(env, "wallet_beneficiaries", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({
        user_id: auth.user.id,
        bank_code: bankCode,
        bank_name: String(bank.name),
        account_name: accountName,
        account_number_last4: accountNumber.slice(-4),
        recipient_code: recipientCode,
        is_active: true
      })
    });
    if (!beneficiaryInsert.ok) return walletJson({ error: "Could not save the verified bank recipient." }, 500);
    const beneficiary = (await beneficiaryInsert.json())[0];
    if (!beneficiary?.id) return walletJson({ error: "Could not save the verified bank recipient." }, 500);

    const reference = walletReference().replace(/^EISW-/i, "eiswd-").toLowerCase();
    const reserve = await walletRpc(env, "wallet_request_withdrawal", {
      p_user_id: auth.user.id,
      p_beneficiary_id: beneficiary.id,
      p_amount: amount,
      p_reference: reference,
      p_idempotency_key: idempotencyKey,
      p_request_hash: requestHash
    });
    if (!reserve.ok) {
      const detail = await reserve.text();
      if (/Insufficient wallet balance/i.test(detail)) {
        return walletJson({ error: "Your wallet balance is not enough for this withdrawal." }, 409);
      }
      return walletJson({ error: "Could not safely reserve the withdrawal from your wallet." }, 500);
    }
    const reservedWithdrawal = await reserve.json();
    // Concurrent retries with the same idempotency key must never start a second payout.
    if (reservedWithdrawal?.reference !== reference) {
      return walletJson({
        success: true,
        reference: reservedWithdrawal.reference,
        amount: Number(reservedWithdrawal.amount),
        status: reservedWithdrawal.status,
        already_received: true,
        message: "This withdrawal request is already being processed."
      }, 202);
    }

    let transferResponse;
    let transferResult;
    try {
      transferResponse = await fetch("https://api.paystack.co/transfer", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          source: "balance",
          amount: amount * 100,
          recipient: recipientCode,
          reference,
          reason: "EIS Digital Services wallet withdrawal",
          currency: "NGN"
        })
      });
      transferResult = await transferResponse.json();
    } catch {
      // A network timeout may happen after Paystack has accepted the transfer.
      // Keep the wallet debit reserved until a webhook or reconciliation confirms its final state.
      await updateWithdrawal(env, reference, "unknown", null, "Transfer response was not received; awaiting provider confirmation.");
      return walletJson({ success: true, reference, amount, status: "unknown", message: "Your withdrawal is being checked. Do not submit it again." }, 202);
    }

    if (!transferResponse.ok || !transferResult?.status || !transferResult?.data) {
      const failure = await updateWithdrawal(env, reference, "failed", null, String(transferResult?.message || "Paystack declined the transfer."));
      if (!failure.ok) {
        return walletJson({ success: true, reference, amount, status: "unknown", message: "The transfer could not be confirmed yet. Your wallet balance is being protected while we check it." }, 202);
      }
      return walletJson({ error: String(transferResult?.message || "Paystack could not process this withdrawal. The amount has been returned to your wallet.") }, 502);
    }

    const providerStatus = String(transferResult.data.status || "").toLowerCase();
    const transferCode = String(transferResult.data.transfer_code || "");
    if (providerStatus === "otp") {
      const otpUpdate = await updateWithdrawal(env, reference, "otp_required", transferCode, "Paystack business transfer confirmation is still required.");
      if (!otpUpdate.ok) {
        return walletJson({ success: true, reference, amount, status: "unknown", message: "The payout provider is requesting additional confirmation. Your withdrawal is held safely while its status is checked." }, 202);
      }
      return walletJson({ success: true, reference, amount, status: "otp_required", message: "Your withdrawal is queued, but the payout provider still requires business-level confirmation. Please contact support." }, 202);
    }
    if (["failed", "reversed", "rejected", "blocked", "abandoned"].includes(providerStatus)) {
      const finalStatus = providerStatus === "reversed" ? "reversed" : "failed";
      const finalised = await updateWithdrawal(env, reference, finalStatus, transferCode, "Paystack did not complete the bank transfer.");
      if (!finalised.ok) return walletJson({ success: true, reference, amount, status: "unknown", message: "The transfer is being reconciled. Your wallet balance remains protected." }, 202);
      return walletJson({ error: "The bank transfer was not completed. The amount has been returned to your wallet." }, 502);
    }

    const marked = await updateWithdrawal(env, reference, "pending", transferCode);
    if (!marked.ok) {
      return walletJson({ success: true, reference, amount, status: "unknown", message: "Your transfer has been sent for processing and is awaiting confirmation." }, 202);
    }
    return walletJson({
      success: true,
      reference,
      amount,
      status: "pending",
      message: "Your withdrawal has been sent to the bank for processing."
    }, 202);
  } catch {
    return walletJson({ error: "An unexpected withdrawal error occurred. Please check your transaction history before retrying." }, 500);
  }
}
