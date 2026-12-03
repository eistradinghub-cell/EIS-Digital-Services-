import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const BASE_URL = "https://api.arewasmart.com.ng/api/v1";
const ALLOWED_ORIGINS = new Set([
  "https://eis-digital-services1.pages.dev",
  "http://localhost:8788",
  "http://127.0.0.1:8788"
]);

const PRICE_CACHE_TTL_MS = 15 * 60 * 1000;
let priceCache: { expiresAt: number; rows: any[] } | null = null;

function responseJson(body: Record<string, unknown>, status = 200, origin = "") {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  });
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, idempotency-key");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function readJson(response: Response) {
  try { return await response.json(); } catch { return null; }
}

async function getProviderPrices(token: string) {
  if (priceCache && priceCache.expiresAt > Date.now()) return priceCache.rows;
  const response = await fetch(`${BASE_URL}/prices`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(12000)
  });
  const payload = await readJson(response);
  if (!response.ok || payload?.status !== "success" || !Array.isArray(payload?.data?.verifications)) {
    throw new Error("PROVIDER_PRICE_LOOKUP_FAILED");
  }
  priceCache = { rows: payload.data.verifications, expiresAt: Date.now() + PRICE_CACHE_TTL_MS };
  return priceCache.rows;
}

async function supabaseRequest(path: string, serviceRoleKey: string, method = "GET", body?: unknown) {
  const response = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  return response;
}

async function callRpc(name: string, body: Record<string, unknown>, serviceRoleKey: string) {
  const response = await supabaseRequest(`rpc/${name}`, serviceRoleKey, "POST", body);
  const payload = await readJson(response);
  if (!response.ok) throw new Error(String(payload?.message || payload?.details || `RPC_${name}_FAILED`));
  return payload;
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin") || "";
  if (request.method === "OPTIONS") {
    if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, idempotency-key",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin"
    } });
  }
  if (request.method !== "POST") return responseJson({ error: "Method not allowed." }, 405, origin);
  if (origin && !ALLOWED_ORIGINS.has(origin)) return responseJson({ error: "Origin not allowed." }, 403);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const providerToken = Deno.env.get("AREWASMART_API_TOKEN");
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !providerToken) {
    return responseJson({ error: "Verification service is not configured." }, 503, origin);
  }

  const authHeader = request.headers.get("Authorization") || "";
  const accessToken = authHeader.replace(/^Bearer\s+/i, "");
  if (!accessToken || accessToken === authHeader) {
    return responseJson({ error: "Please sign in again." }, 401, origin);
  }

  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` }
  });
  const user = await readJson(userResponse);
  if (!userResponse.ok || !user?.id) return responseJson({ error: "Your session is invalid. Please sign in again." }, 401, origin);

  let body: any;
  try { body = await request.json(); } catch { return responseJson({ error: "Invalid request body." }, 400, origin); }
  if (body?.consent !== true) return responseJson({ error: "Your consent is required before verification." }, 400, origin);

  const nin = String(body?.nin || "").replace(/\s/g, "");
  const serviceId = String(body?.service_id || "");
  const idempotencyKey = String(request.headers.get("Idempotency-Key") || "");
  if (!/^\d{11}$/.test(nin)) return responseJson({ error: "Enter a valid 11-digit NIN." }, 400, origin);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(serviceId)) {
    return responseJson({ error: "Select a valid NIN verification service." }, 400, origin);
  }
  if (!/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
    return responseJson({ error: "A valid request reference is required." }, 400, origin);
  }

  try {
    const serviceResponse = await supabaseRequest(
      `services?id=eq.${encodeURIComponent(serviceId)}&select=id,name,price`,
      serviceRoleKey
    );
    const serviceRows = await readJson(serviceResponse);
    if (!serviceResponse.ok || !Array.isArray(serviceRows)) return responseJson({ error: "Could not verify the service price." }, 500, origin);
    const service = serviceRows[0];
    const serviceName = String(service?.name || "");
    const basic = serviceName === "NIN Basic Verification";
    const advanced = serviceName === "NIN Advanced Verification";
    if (!service || (!basic && !advanced)) return responseJson({ error: "This service is not enabled for Arewa Smart verification." }, 403, origin);

    // The Admin catalogue is the authoritative switch and EIS retail price.
    // This server-side check ensures disabling a service in Admin blocks new
    // requests even if an old customer page is still open in another tab.
    const providerCode = basic ? "610" : "V606";
    const catalogResponse = await supabaseRequest(
      `arewasmart_service_catalog?provider_endpoint=eq.${encodeURIComponent(basic ? "/nin/verify" : "/nin/v2")}&provider_field_code=eq.${encodeURIComponent(providerCode)}&select=id,service_name,provider_cost,retail_price,is_active,provider_status`,
      serviceRoleKey
    );
    const catalogRows = await readJson(catalogResponse);
    if (!catalogResponse.ok || !Array.isArray(catalogRows)) {
      return responseJson({ error: "Could not verify service availability. No wallet debit was made." }, 503, origin);
    }
    const catalogItem = catalogRows[0];
    if (!catalogItem || catalogItem.is_active !== true || catalogItem.provider_status !== "ready") {
      return responseJson({ error: "This service is currently unavailable. No wallet debit was made." }, 403, origin);
    }

    const retailPrice = Number(catalogItem.retail_price);
    if (!Number.isFinite(retailPrice) || retailPrice <= 0) return responseJson({ error: "The EIS retail price is invalid." }, 409, origin);

    const prices = await getProviderPrices(providerToken);
    const providerPriceRow = prices.find((row: any) => String(row.code) === providerCode && row.is_active === true);
    if (!providerPriceRow) {
      return responseJson({ error: "Arewa Smart has not confirmed an active price for this service. No wallet debit was made." }, 409, origin);
    }
    const expectedProviderCost = Number(providerPriceRow.price);
    if (!Number.isFinite(expectedProviderCost) || expectedProviderCost < 0) {
      return responseJson({ error: "The provider returned an invalid price. No wallet debit was made." }, 503, origin);
    }
    if (expectedProviderCost > retailPrice) {
      return responseJson({ error: "This service is temporarily unavailable because the provider cost is above the EIS customer price. No wallet debit was made." }, 409, origin);
    }

    const requestHash = await sha256(JSON.stringify({ serviceId, nin }));
    let reservation: any;
    try {
      reservation = await callRpc("wallet_reserve_verification", {
        p_user_id: user.id,
        p_service_id: serviceId,
        p_service_type: "nin",
        p_idempotency_key: idempotencyKey,
        p_request_hash: requestHash,
        p_amount: retailPrice
      }, serviceRoleKey);
    } catch (error) {
      const message = String((error as Error)?.message || "");
      if (message.includes("INSUFFICIENT_WALLET_BALANCE")) {
        return responseJson({ error: "Your EIS wallet balance is insufficient for this service." }, 402, origin);
      }
      if (message.includes("Idempotency key was reused")) {
        return responseJson({ error: "This request reference was already used for different details." }, 409, origin);
      }
      return responseJson({ error: "Could not reserve wallet balance. Please try again." }, 500, origin);
    }

    const requestId = String(reservation?.request_id || "");
    if (!requestId) return responseJson({ error: "Wallet reservation could not be confirmed." }, 500, origin);
    if (reservation.existing) {
      if (reservation.status === "failed") {
        return responseJson({
          success: false,
          pending: false,
          verified: false,
          refunded: true,
          request_id: requestId,
          status: "failed",
          charged_amount: reservation.charged_amount,
          message: "This request previously failed and its wallet charge was reversed. Submit a new request reference if you want to try again."
        }, 200, origin);
      }
      return responseJson({
        success: true,
        pending: reservation.status !== "succeeded",
        verified: reservation.status === "succeeded",
        request_id: requestId,
        status: reservation.status,
        charged_amount: reservation.charged_amount,
        message: "This request has already been received. Check its existing status; it will not be sent to the provider twice."
      }, reservation.status === "succeeded" ? 200 : 202, origin);
    }

    const endpoint = basic ? "/nin/verify" : "/nin/v2";
    const providerBody = advanced ? { nin, ref: `EIS-${requestId}` } : { nin };
    let providerResponse: Response;
    let providerPayload: any;
    try {
      providerResponse = await fetch(`${BASE_URL}${endpoint}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${providerToken}`,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify(providerBody),
        signal: AbortSignal.timeout(18000)
      });
      providerPayload = await readJson(providerResponse);
    } catch {
      await callRpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
      return responseJson({ success: true, pending: true, request_id: requestId, message: "The provider response is uncertain. Your request is being reconciled; do not submit it again." }, 202, origin);
    }

    if (!providerResponse.ok || !providerPayload || !["success", true].includes(providerPayload.status)) {
      const definitiveRejection = Boolean(providerPayload) &&
        ["error", "failed", false].includes(providerPayload.status) &&
        providerResponse.status >= 400 && providerResponse.status < 500;
      if (!definitiveRejection) {
        await callRpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
        return responseJson({
          success: true,
          pending: true,
          request_id: requestId,
          message: "The provider response could not be confirmed. Your request is under review; do not submit it again."
        }, 202, origin);
      }
      await callRpc("wallet_refund_verification", {
        p_request_id: requestId,
        p_failure_code: String(providerPayload?.code || "arewasmart_rejected")
      }, serviceRoleKey);
      return responseJson({ error: String(providerPayload?.message || "Verification failed. Your EIS wallet charge has been reversed.") }, 422, origin);
    }

    // Do not substitute the price-list quote for a missing transaction charge:
    // the actual provider debit must be present before we settle EIS accounting.
    if (providerPayload.charge === undefined || providerPayload.charge === null) {
      await callRpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
      return responseJson({
        success: true,
        pending: true,
        request_id: requestId,
        message: "The provider did not return a confirmed transaction charge. Your request is under review."
      }, 202, origin);
    }
    const actualCost = Number(providerPayload.charge);
    if (!Number.isFinite(actualCost) || actualCost < 0) {
      await callRpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
      return responseJson({ success: true, pending: true, request_id: requestId, message: "The provider result needs price reconciliation. Do not submit another request." }, 202, origin);
    }

    // Never settle a customer request at a loss if the provider's actual
    // charge differs from the preflight /prices quote. Keep it under review.
    if (actualCost > retailPrice) {
      await callRpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
      return responseJson({
        success: true,
        pending: true,
        request_id: requestId,
        message: "The provider charged more than the displayed EIS price. This request is under review; do not submit it again."
      }, 202, origin);
    }

    const providerReference = String(providerPayload.transaction_ref || providerPayload.data?.reference || "");
    const safeResult = { provider: "Arewa Smart", service: basic ? "NIN Basic" : "NIN Advanced" };
    const completed = await callRpc("wallet_complete_arewasmart_verification", {
      p_request_id: requestId,
      p_provider_reference: providerReference,
      p_provider_cost: actualCost,
      p_safe_result: safeResult
    }, serviceRoleKey).catch(() => false);

    if (!completed) {
      await callRpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
      return responseJson({ success: true, pending: true, request_id: requestId, message: "The provider completed the verification, but wallet settlement is being reconciled." }, 202, origin);
    }

    // Raw identity data is returned only to the authenticated customer and is never persisted or logged by EIS.
    return responseJson({
      success: true,
      verified: true,
      request_id: requestId,
      charged_amount: retailPrice,
      provider_cost: actualCost,
      data: providerPayload.data || {}
    }, 200, origin);
  } catch (error) {
    console.error("Arewa Smart verification failed:", String((error as Error)?.message || "unexpected_error"));
    return responseJson({ error: "An unexpected verification error occurred." }, 500, origin);
  }
});
