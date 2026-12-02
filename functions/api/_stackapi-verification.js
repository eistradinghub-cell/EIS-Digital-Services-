import { walletAuth, walletJson, walletRest, walletRpc } from "./_wallet.js";

function sha256Hex(value) {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))
    .then(buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, "0")).join(""));
}

async function readJson(response) {
  try { return await response.json(); }
  catch { return null; }
}

async function callRpc(env, name, body) {
  const response = await walletRpc(env, name, body);
  const payload = await readJson(response);
  if (!response.ok) {
    const message = typeof payload?.message === "string" ? payload.message : "";
    throw new Error(message || `RPC_${name}_FAILED`);
  }
  return payload;
}

export async function handleStackApiVerification({ request, env }, serviceType) {
  try {
    const auth = await walletAuth(request);
    if (auth.error) return auth.error;

    if (env.EIS_WALLET_ENABLED !== "true" || env.STACKAPI_ENABLED !== "true") {
      return walletJson({ error: "Wallet verification is not enabled yet." }, 503);
    }
    const secretKey = env.STACKAPI_SECRET_KEY;
    const publicKey = env.STACKAPI_PUBLIC_KEY;
    if (!secretKey || !publicKey || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return walletJson({ error: "Verification provider configuration is incomplete." }, 503);
    }

    let body;
    try { body = await request.json(); }
    catch { return walletJson({ error: "Invalid request body." }, 400); }

    if (body?.consent !== true) {
      return walletJson({ error: "Customer consent is required before identity verification." }, 400);
    }

    const field = serviceType === "nin" ? "nin" : "bvn";
    const identityNumber = String(body?.[field] || "").replace(/\s/g, "");

    const serviceId = String(body?.service_id || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(serviceId)) {
      return walletJson({ error: "Select a valid verification service." }, 400);
    }

    const idempotencyKey = String(request.headers.get("Idempotency-Key") || body?.idempotency_key || "");
    if (!/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
      return walletJson({ error: "A valid idempotency key is required." }, 400);
    }

    const serviceResponse = await walletRest(env,
      `services?id=eq.${encodeURIComponent(serviceId)}&select=id,name,price`);
    if (!serviceResponse.ok) return walletJson({ error: "Could not load service price." }, 500);
    const services = await serviceResponse.json();
    const service = services[0];
    if (!service || !Number.isFinite(Number(service.price)) || Number(service.price) <= 0) {
      return walletJson({ error: "Service or price is unavailable." }, 400);
    }

    const serviceName = String(service.name || "");
    const level = /\badvanced\b/i.test(serviceName) ? "advanced" : "basic";
    const isVirtualNin = serviceType === "nin" && level === "advanced"
      && /^[A-Za-z0-9]{16}$/.test(identityNumber);
    if (!(/^\d{11}$/.test(identityNumber) || isVirtualNin)) {
      return walletJson({
        error: "Enter a valid 11-digit " + serviceType.toUpperCase() + " or an eligible 16-character vNIN."
      }, 400);
    }

    const firstName = String(body?.first_name || "").trim();
    const lastName = String(body?.last_name || "").trim();
    const dateOfBirth = String(body?.date_of_birth || "").trim();
    if (firstName.length > 100 || lastName.length > 100
      || (dateOfBirth && !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth))) {
      return walletJson({ error: "Check the optional name and date-of-birth fields." }, 400);
    }

    const correctType = new RegExp("\\b" + serviceType.toUpperCase() + "\\b", "i").test(serviceName);
    const unsupported = /(modification|modify|premium|face[ -]?match|ipe|clearance|phone|v2)/i.test(serviceName);
    const configuredLevel = /\b(?:basic|advanced)\b/i.test(serviceName);
    if (!correctType || unsupported || !configuredLevel || !/verif|check|lookup/i.test(serviceName)) {
      return walletJson({ error: "This service is not configured for StackAPI basic or advanced verification." }, 400);
    }

    const amount = Number(service.price);
    const requestHash = await sha256Hex(JSON.stringify({
      serviceType, level, identityNumber, serviceId,
      firstName: firstName.toLowerCase(),
      lastName: lastName.toLowerCase(),
      dateOfBirth
    }));
    let reservation;
    try {
      reservation = await callRpc(env, "wallet_reserve_verification", {
        p_user_id: auth.user.id,
        p_service_id: serviceId,
        p_service_type: serviceType,
        p_idempotency_key: idempotencyKey,
        p_request_hash: requestHash,
        p_amount: amount
      });
    } catch (error) {
      if (/INSUFFICIENT_WALLET_BALANCE/.test(error.message)) {
        return walletJson({ error: "Your EIS wallet balance is insufficient for this service." }, 402);
      }
      if (/Idempotency key was reused/.test(error.message)) {
        return walletJson({ error: "This request key was already used for different details." }, 409);
      }
      return walletJson({ error: "Could not reserve wallet balance. Please try again." }, 500);
    }

    const requestId = reservation?.request_id;
    if (!requestId) return walletJson({ error: "Wallet reservation could not be confirmed." }, 500);

    if (reservation.status === "succeeded") {
      return walletJson({
        success: true,
        verified: true,
        request_id: requestId,
        amount: Number(reservation.charged_amount),
        result: reservation.safe_result || {}
      });
    }
    if (reservation.status === "failed") {
      return walletJson({ error: "This verification request failed. Start a new request to try again." }, 409);
    }
    if (reservation.existing && reservation.status === "processing") {
      const lastUpdated = Date.parse(reservation.updated_at || "");
      if (!Number.isFinite(lastUpdated) || Date.now() - lastUpdated < 45000) {
        return walletJson({ success: true, pending: true, request_id: requestId, message: "Your verification is processing. Please wait before checking again." }, 202);
      }
      // Reuse the same provider idempotency key when replaying a stale reservation.
    }

    const providerEndpoint = serviceType === "nin"
      ? "/v1/identity/verify-nin"
      : "/v1/identity/verify-bvn";
    let providerResponse;
    let providerPayload;
    try {
      providerResponse = await fetch(`https://api.stackapi.app${providerEndpoint}`, {
        method: "POST",
        headers: {
          "X-API-Key": secretKey,
          "X-Public-Key": publicKey,
          "Content-Type": "application/json",
          "Idempotency-Key": `eis-${requestId}`
        },
        body: JSON.stringify({
          [field]: identityNumber,
          level,
          ...(firstName ? { first_name: firstName } : {}),
          ...(lastName ? { last_name: lastName } : {}),
          ...(dateOfBirth ? { date_of_birth: dateOfBirth } : {})
        }),
        signal: AbortSignal.timeout(18000)
      });
      providerPayload = await readJson(providerResponse);
    } catch {
      await callRpc(env, "wallet_mark_verification_unknown", { p_request_id: requestId }).catch(() => null);
      return walletJson({
        success: true,
        pending: true,
        request_id: requestId,
        message: "The provider response is taking longer than expected. Your request is being reconciled; please do not create another request."
      }, 202);
    }

    if (!providerResponse || !providerPayload) {
      await callRpc(env, "wallet_mark_verification_unknown", { p_request_id: requestId }).catch(() => null);
      return walletJson({ success: true, pending: true, request_id: requestId, message: "The result is being reconciled. Please do not retry with a new request." }, 202);
    }

    if (!providerResponse.ok || providerPayload.success !== true) {
      const status = providerResponse.status;
      if (status >= 500 || status === 408 || status === 429) {
        await callRpc(env, "wallet_mark_verification_unknown", { p_request_id: requestId }).catch(() => null);
        return walletJson({ success: true, pending: true, request_id: requestId, message: "The provider is temporarily unavailable. Your request is being reconciled." }, 202);
      }
      await callRpc(env, "wallet_refund_verification", {
        p_request_id: requestId,
        p_failure_code: String(providerPayload.code || "provider_refused")
      });
      return walletJson({
        error: providerPayload.message || "The verification could not be completed. The wallet charge has been reversed."
      }, status === 402 ? 503 : 422);
    }

    const data = providerPayload.data;
    if (!data || (typeof data === "object" && (data.found === false || data.record_found === false || data.exists === false))) {
      await callRpc(env, "wallet_refund_verification", {
        p_request_id: requestId,
        p_failure_code: "no_record_found"
      });
      return walletJson({ error: "No matching record was found. The wallet charge has been reversed." }, 404);
    }

    const providerReference = String(providerPayload.request_id || providerResponse.headers.get("x-request-id") || "");
    const safeResult = {
      success: true,
      service_type: serviceType,
      level,
      provider_reference: providerReference || null
    };
    const completed = await callRpc(env, "wallet_complete_verification", {
      p_request_id: requestId,
      p_provider_reference: providerReference,
      p_safe_result: safeResult
    }).catch(() => false);

    if (!completed) {
      await callRpc(env, "wallet_mark_verification_unknown", { p_request_id: requestId }).catch(() => null);
      return walletJson({ success: true, pending: true, request_id: requestId, message: "The provider completed the check; wallet reconciliation is pending." }, 202);
    }

    // Provider identity data is returned only to the authenticated requester and is not stored by EIS.
    return walletJson({
      success: true,
      verified: true,
      request_id: requestId,
      amount,
      data
    });
  } catch {
    return walletJson({ error: "An unexpected verification error occurred." }, 500);
  }
}
