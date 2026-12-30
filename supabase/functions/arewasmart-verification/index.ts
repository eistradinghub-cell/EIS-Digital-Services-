import { resolveVerificationProviderCredentials } from "../_shared/verification-provider-config.ts";
import { executeVerificationWalletRpc } from "../_shared/verification-wallet-rpc.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { AREWASMART_VERIFICATION_SERVICES, type BasicVerificationServiceDefinition } from "../_shared/identity-service-registry.ts";
import { createVerificationProviderDispatcher, type VerificationProviderId } from "../_shared/verification-provider-dispatcher.ts";
import { resolveBasicVerificationProviderRoute } from "../_shared/verification-provider-registry.ts";
import { resolveVerificationServiceModule } from "../_shared/verification-service-modules.ts";
import { classifyArewaStatus } from "../_shared/arewasmart-status.ts";

const providerDispatcher = createVerificationProviderDispatcher();
const ALLOWED_ORIGINS = new Set([
  "https://eis-digital-services1.pages.dev",
  "http://localhost:8788",
  "http://127.0.0.1:8788"
]);
const PRICE_CACHE_TTL_MS = 15 * 60 * 1000;
let priceCache: { expiresAt: number; rows: any[] } | null = null;

const SERVICES: Record<string, BasicVerificationServiceDefinition> = AREWASMART_VERIFICATION_SERVICES;

function json(data: Record<string, unknown>, status = 200, origin = "") {
  const headers = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Vary": "Origin"
  });
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info, idempotency-key");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  }
  return new Response(JSON.stringify(data), { status, headers });
}

async function readJson(response: Response) {
  try { return await response.json(); } catch { return null; }
}

// Arewa Smart documents both the legacy string envelope ("success") and
// the unified boolean envelope (true). Treat either as a successful response,
// except when the provider explicitly says no verification record exists.
function providerErrorText(payload: any): string {
  return [
    payload?.message, payload?.error, payload?.detail,
    payload?.data?.message, payload?.data?.error, payload?.data?.detail
  ].filter((value) => typeof value === "string").join(" ").toLowerCase();
}

function isNoMatchingVerificationRecord(payload: any): boolean {
  return /no matching verification record found for your account/.test(providerErrorText(payload));
}

function providerSucceeded(payload: any) {
  return !isNoMatchingVerificationRecord(payload) &&
    classifyArewaStatus(payload).outcome === "success";
}

function providerFailed(payload: any) {
  return isNoMatchingVerificationRecord(payload) ||
    classifyArewaStatus(payload).outcome === "failed";
}

async function hmacSha256(secret: string, value: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function supabaseRest(path: string, serviceRoleKey: string, method = "GET", body?: unknown) {
  const url = String(Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  const response = await fetch(`${url}/rest/v1/${path}`, {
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

async function rpc(name: string, args: Record<string, unknown>, serviceRoleKey: string) {
  return executeVerificationWalletRpc(name,args,serviceRoleKey,async (operation,operationArgs,key) => {
    const response = await supabaseRest(`rpc/${operation}`, key, "POST", operationArgs);
    const payload = await readJson(response);
    if (!response.ok) throw new Error(String(payload?.message || payload?.details || `RPC_${operation}_FAILED`));
    return payload;
  });
}

async function saveVerificationResult(userId: string, requestId: string, data: unknown, serviceRoleKey: string) {
  const rawUrl = String(Deno.env.get("SUPABASE_URL") || "");
  const url = rawUrl.endsWith("/") ? rawUrl.slice(0, -1) : rawUrl;
  const path = userId + "/" + requestId + "/result.json";
  const bytes = new TextEncoder().encode(JSON.stringify(data ?? {}));
  if (bytes.byteLength > 8 * 1024 * 1024) throw new Error("Verification result is too large to store.");
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(url + "/storage/v1/object/verification-results/" + encoded, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      Authorization: "Bearer " + serviceRoleKey,
      "Content-Type": "application/json",
      "x-upsert": "true"
    },
    body: bytes,
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error("Could not securely save the verification result.");
  const update = await supabaseRest(
    "wallet_verification_requests?id=eq." + encodeURIComponent(requestId),
    serviceRoleKey,
    "PATCH",
    { result_data_path: path, progress_message: "Your verification is complete. Your result is saved securely." }
  );
  if (!update.ok) throw new Error("Could not attach the saved result to your request.");
  return path;
}

async function loadVerificationResult(path: string, serviceRoleKey: string) {
  const rawUrl = String(Deno.env.get("SUPABASE_URL") || "");
  const url = rawUrl.endsWith("/") ? rawUrl.slice(0, -1) : rawUrl;
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(url + "/storage/v1/object/verification-results/" + encoded, {
    headers: { apikey: serviceRoleKey, Authorization: "Bearer " + serviceRoleKey },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) return null;
  try { return await response.json(); } catch { return null; }
}

async function loadVerificationPdf(path: string, serviceRoleKey: string) {
  const rawUrl = String(Deno.env.get("SUPABASE_URL") || "");
  const url = rawUrl.endsWith("/") ? rawUrl.slice(0, -1) : rawUrl;
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(url + "/storage/v1/object/verification-results/" + encoded, {
    headers: { apikey: serviceRoleKey, Authorization: "Bearer " + serviceRoleKey },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) return false;
  const bytes = new Uint8Array(await response.arrayBuffer());
  return bytes.length >= 5 &&
    bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 &&
    bytes[3] === 0x46 && bytes[4] === 0x2d;
}

async function getPrices(token: string, providerId: VerificationProviderId) {
  if (priceCache && priceCache.expiresAt > Date.now()) return priceCache.rows;
  const adapter = providerDispatcher.resolve(providerId, resolveVerificationProviderCredentials(providerId, { get: (name) => Deno.env.get(name) }));
  const { response, payload } = await adapter.requestJson("/prices", { timeoutMs: 12000 });
  if (!response.ok || payload?.status !== "success" || !Array.isArray(payload?.data?.verifications)) {
    throw new Error("PROVIDER_PRICE_LOOKUP_FAILED");
  }
  priceCache = { rows: payload.data.verifications, expiresAt: Date.now() + PRICE_CACHE_TTL_MS };
  return priceCache.rows;
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("Origin") || "";
  if (request.method === "OPTIONS") {
    if (origin && !ALLOWED_ORIGINS.has(origin)) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": origin || "https://eis-digital-services1.pages.dev",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, idempotency-key",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin"
    } });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405, origin);
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ error: "Origin not allowed." }, 403);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const providerCredentials = (() => { try { return resolveVerificationProviderCredentials("arewasmart", { get: (name) => Deno.env.get(name) }); } catch { return null; } })();
  const providerToken = providerCredentials?.token;
  if (!supabaseUrl || !anonKey || !serviceRoleKey || !providerCredentials || !providerToken) {
    return json({ error: "Verification service is not configured." }, 503, origin);
  }

  const authorization = request.headers.get("Authorization") || "";
  const accessToken = authorization.replace(/^Bearer\s+/i, "");
  if (!accessToken || accessToken === authorization) {
    return json({ error: "Please sign in again." }, 401, origin);
  }

  try {
    const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10000)
    });
    const user = await readJson(authResponse);
    if (!authResponse.ok || !user?.id) return json({ error: "Your session is invalid. Please sign in again." }, 401, origin);

    let body: any;
    try { body = await request.json(); }
    catch { return json({ error: "Invalid request body." }, 400, origin); }

    const action = String(body?.action || "verify");
    const idempotencyKey = String(request.headers.get("Idempotency-Key") || body?.idempotency_key || "");
    if (!action.startsWith("admin_") && !/^[A-Za-z0-9._:-]{16,128}$/.test(idempotencyKey)) {
      return json({ error: "A valid request reference is required." }, 400, origin);
    }

    if (action.startsWith("admin_")) {
      const profileResponse = await supabaseRest(
        `profiles?id=eq.${encodeURIComponent(user.id)}&select=role`,
        serviceRoleKey
      );
      const profileRows = await readJson(profileResponse);
      const role = Array.isArray(profileRows) ? String(profileRows[0]?.role || "").toLowerCase() : "";
      if (!profileResponse.ok || !["admin", "super_admin"].includes(role)) {
        return json({ error: "Administrator permission is required." }, 403, origin);
      }

      if (action === "admin_list") {
        const queueResponse = await supabaseRest(
          "wallet_verification_requests?status=in.(processing,unknown)&select=id,user_id,service_id,service_type,charged_amount,status,provider_reference,provider_transaction_ref,provider_cost,wallet_charged,last_provider_status,progress_message,provider_check_attempts,result_data_path,result_storage_path,created_at,updated_at,failure_code&order=created_at.asc&limit=100",
          serviceRoleKey
        );
        const queueRows = await readJson(queueResponse);
        if (!queueResponse.ok || !Array.isArray(queueRows)) {
          return json({ error: "Could not load verification requests." }, 500, origin);
        }
        const userIds = [...new Set(queueRows.map(row => String(row.user_id || "")).filter(Boolean))];
        const serviceIds = [...new Set(queueRows.map(row => String(row.service_id || "")).filter(Boolean))];
        const profileRows = userIds.length
          ? await readJson(await supabaseRest(`profiles?id=in.(${userIds.map(encodeURIComponent).join(",")})&select=id,full_name,email`, serviceRoleKey))
          : [];
        const serviceRows = serviceIds.length
          ? await readJson(await supabaseRest(`services?id=in.(${serviceIds.map(encodeURIComponent).join(",")})&select=id,name`, serviceRoleKey))
          : [];
        const profileMap = new Map((Array.isArray(profileRows) ? profileRows : []).map(row => [String(row.id), row]));
        const serviceMap = new Map((Array.isArray(serviceRows) ? serviceRows : []).map(row => [String(row.id), row]));
        return json({
          success: true,
          requests: queueRows.map(row => {
            const profile = profileMap.get(String(row.user_id)) || {};
            const service = serviceMap.get(String(row.service_id)) || {};
            return {
              id: row.id,
              service_type: row.service_type,
              service_name: service.name || (String(row.service_type || "").toUpperCase() + " Verification"),
              customer_name: profile.full_name || "Customer",
              customer_email: profile.email || "",
              charged_amount: Number(row.charged_amount),
              status: row.status,
              provider_reference: row.provider_reference || "",
              provider_transaction_ref: row.provider_transaction_ref || "",
              provider_cost: row.provider_cost === null ? null : Number(row.provider_cost),
              wallet_charged: row.wallet_charged === true,
              last_provider_status: row.last_provider_status || "",
              progress_message: row.progress_message || "",
              provider_check_attempts: Number(row.provider_check_attempts || 0),
              has_result_json: Boolean(row.result_data_path),
              has_pdf: Boolean(row.result_storage_path),
              created_at: row.created_at,
              updated_at: row.updated_at,
              failure_code: row.failure_code || ""
            };
          })
        }, 200, origin);
      }

      const requestId = String(body?.request_id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
        return json({ error: "A valid verification request is required." }, 400, origin);
      }
      const requestLookup = await supabaseRest(
        `wallet_verification_requests?id=eq.${encodeURIComponent(requestId)}&select=id,user_id,status,service_type,charged_amount,created_at,result_data_path,result_storage_path`,
        serviceRoleKey
      );
      const requestRows = await readJson(requestLookup);
      const targetRequest = Array.isArray(requestRows) ? requestRows[0] : null;
      if (!requestLookup.ok || !targetRequest) return json({ error: "Verification request not found." }, 404, origin);
      if (action === "admin_mark_unknown") {
        const createdAt = Date.parse(String(targetRequest.created_at || ""));
        if (targetRequest.status !== "processing" || !Number.isFinite(createdAt) || Date.now() - createdAt < 5 * 60 * 1000) {
          return json({ error: "Only processing requests older than five minutes can be moved to manual review." }, 409, origin);
        }
        await rpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey);
        return json({ success: true, status: "unknown" }, 200, origin);
      }

      if (targetRequest.status !== "unknown") {
        return json({ error: "Only requests marked unknown can be manually reconciled." }, 409, origin);
      }

      if (action === "admin_refund") {
        await rpc("wallet_refund_verification", {
          p_request_id: requestId,
          p_failure_code: "admin_confirmed_provider_failure"
        }, serviceRoleKey);
        return json({ success: true, status: "failed", refunded: true }, 200, origin);
      }

      if (action === "admin_complete") {
        const providerCost = Number(body?.provider_cost);
        const providerReference = String(body?.provider_reference || "").trim().slice(0, 160);
        const serviceType = String(targetRequest.service_type || "");
        const isSlip = ["nin_slip", "bvn_slip"].includes(serviceType);
        const expectedRoot = String(targetRequest.user_id || "") + "/" + requestId;
        const expectedJsonPath = expectedRoot + "/result.json";
        const expectedPdfPath = expectedRoot + "/result.pdf";
        const resultPathIsValid = String(targetRequest.result_data_path || "") === expectedJsonPath;
        const pdfPathIsValid = String(targetRequest.result_storage_path || "") === expectedPdfPath;
        if (!resultPathIsValid || (isSlip && !pdfPathIsValid)) {
          return json({
            error: isSlip
              ? "This slip cannot be marked complete until its result JSON and PDF are saved to the customer's verification record."
              : "This request cannot be marked complete until its result JSON is saved to the customer's verification record."
          }, 409, origin);
        }
        const savedResult = await loadVerificationResult(expectedJsonPath, serviceRoleKey);
        if (!savedResult || typeof savedResult !== "object") {
          return json({ error: "The saved verification result could not be read. The request remains in manual review." }, 409, origin);
        }
        if (isSlip && !(await loadVerificationPdf(expectedPdfPath, serviceRoleKey))) {
          return json({ error: "The saved PDF is missing or is not a valid PDF. The request remains in manual review." }, 409, origin);
        }
        if (!Number.isFinite(providerCost) || providerCost < 0 || providerCost > Number(targetRequest.charged_amount)) {
          return json({ error: "Enter a valid provider cost that does not exceed the customer charge." }, 400, origin);
        }
        await rpc("wallet_complete_arewasmart_verification", {
          p_request_id: requestId,
          p_provider_reference: providerReference,
          p_provider_cost: providerCost,
          p_safe_result: {
            provider: "Arewa Smart",
            service_type: targetRequest.service_type,
            admin_reconciled: true
          }
        }, serviceRoleKey);
        return json({ success: true, status: "succeeded", refunded: false }, 200, origin);
      }

      return json({ error: "Unsupported administrator action." }, 400, origin);
    }

    if (action === "status") {
      const lookup = await supabaseRest(
        `wallet_verification_requests?user_id=eq.${encodeURIComponent(user.id)}&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&select=id,status,service_type,charged_amount,updated_at,completed_at,failure_code,result_data_path,result_storage_path,result_filename,result_mime_type,progress_message`,
        serviceRoleKey
      );
      if (!lookup.ok) return json({ error: "Could not retrieve verification status." }, 500, origin);
      const rows = await readJson(lookup);
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row) return json({ error: "Verification request not found." }, 404, origin);
      const savedData = row.status === "succeeded" && row.result_data_path
        ? await loadVerificationResult(String(row.result_data_path), serviceRoleKey)
        : null;
      return json({
        success: true,
        request_id: row.id,
        status: row.status,
        service_type: row.service_type,
        charged_amount: Number(row.charged_amount),
        updated_at: row.updated_at,
        completed_at: row.completed_at,
        failure_code: row.failure_code || null,
        progress_message: row.progress_message || null,
        result_data_path: row.result_data_path || null,
        result_storage_path: row.result_storage_path || null,
        result_filename: row.result_filename || null,
        result_mime_type: row.result_mime_type || null,
        data: savedData,
        refunded: row.status === "failed"
      }, 200, origin);
    }

    if (action !== "verify") return json({ error: "Unsupported action." }, 400, origin);
    if (body?.consent !== true) return json({ error: "Please confirm that you are authorised to verify this identity." }, 400, origin);

    const serviceId = String(body?.service_id || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(serviceId)) {
      return json({ error: "Select a valid verification service." }, 400, origin);
    }

    const serviceResponse = await supabaseRest(
      `services?id=eq.${encodeURIComponent(serviceId)}&select=id,name,price`,
      serviceRoleKey
    );
    const serviceRows = await readJson(serviceResponse);
    if (!serviceResponse.ok || !Array.isArray(serviceRows)) {
      return json({ error: "Could not confirm the service price." }, 500, origin);
    }
    const service = serviceRows[0];
    const moduleResolution = service ? resolveVerificationServiceModule(service.id) : null;
    const providerRoute = moduleResolution ? resolveBasicVerificationProviderRoute(service.id) : null;
    const config = providerRoute?.service || null;
    if (!service || !config) return json({ error: "This service is not enabled for Arewa Smart verification." }, 403, origin);
    const retailPrice = Number(service.price);
    if (!Number.isFinite(retailPrice) || retailPrice <= 0) {
      return json({ error: "The EIS service price is not configured." }, 409, origin);
    }

    const identityNumber = String(body?.[config.field] || "").replace(/\s/g, "");
    if (!/^\d{11}$/.test(identityNumber)) {
      return json({ error: `Enter a valid 11-digit ${config.type.toUpperCase()} number.` }, 400, origin);
    }

    // Verify the authenticated Arewa Smart account price before reserving any customer funds.
    let prices: any[];
    try { prices = await getPrices(providerToken, providerRoute!.providerId); }
    catch {
      return json({ error: "Arewa Smart pricing could not be confirmed. No wallet debit was made." }, 503, origin);
    }
    const providerPrice = prices.find(row => String(row?.code) === config.code && row?.is_active === true);
    const expectedProviderCost = Number(providerPrice?.price);
    if (!providerPrice || !Number.isFinite(expectedProviderCost) || expectedProviderCost < 0) {
      return json({ error: "Arewa Smart has not confirmed an active price for this service. No wallet debit was made." }, 409, origin);
    }
    if (expectedProviderCost > retailPrice) {
      return json({ error: "This service is temporarily unavailable because the provider cost is above the EIS customer price. No wallet debit was made." }, 409, origin);
    }

    // HMAC prevents stored request hashes from becoming a lookup oracle for identity numbers.
    const requestHash = await hmacSha256(
      providerToken,
      `${user.id}|${serviceId}|${config.type}|${identityNumber}`
    );

    let reservation: any;
    try {
      reservation = await rpc("wallet_reserve_verification", {
        p_user_id: user.id,
        p_service_id: serviceId,
        p_service_type: config.type,
        p_idempotency_key: idempotencyKey,
        p_request_hash: requestHash,
        p_amount: retailPrice
      }, serviceRoleKey);
    } catch (error) {
      const message = String((error as Error)?.message || "");
      if (message.includes("INSUFFICIENT_WALLET_BALANCE")) {
        return json({ error: "Your EIS wallet balance is insufficient for this service." }, 402, origin);
      }
      if (message.includes("SERVICE_DISABLED")) {
        return json({ error: "Temporarily Unavailable from EIS." }, 403, origin);
      }
      if (message.includes("Idempotency key was reused")) {
        return json({ error: "This request reference was already used for different details. Start a new request." }, 409, origin);
      }
      return json({ error: "Could not reserve your wallet balance. Please try again." }, 500, origin);
    }

    const requestId = String(reservation?.request_id || "");
    if (!requestId) return json({ error: "Wallet reservation could not be confirmed." }, 500, origin);

    if (reservation.existing) {
      if (reservation.status === "failed") {
        return json({
          success: false, refunded: true, status: "failed",
          request_id: requestId, charged_amount: Number(reservation.charged_amount),
          message: "This request previously failed and the wallet charge was reversed. Start a new request if you want to try again."
        }, 200, origin);
      }
      return json({
        success: true,
        pending: reservation.status !== "succeeded",
        verified: reservation.status === "succeeded",
        existing: true,
        status: reservation.status,
        request_id: requestId,
        idempotency_key: String(reservation.idempotency_key || idempotencyKey),
        charged_amount: Number(reservation.charged_amount),
        message: reservation.status === "succeeded"
          ? "This verification was already completed."
          : "This request is already being processed or reconciled. It will not be submitted twice."
      }, reservation.status === "succeeded" ? 200 : 202, origin);
    }

    let providerResponse: Response;
    let providerPayload: any;
    try {
      const providerBody = { [config.field]: identityNumber, ...(config.advanced ? { ref: `EIS-${requestId}` } : {}) };
      const adapter = providerDispatcher.resolve(providerRoute!.providerId, resolveVerificationProviderCredentials(providerRoute!.providerId, { get: (name) => Deno.env.get(name) }));
      const providerResult = await adapter.requestJson(config.endpoint, {
        method: "POST",
        body: providerBody,
        timeoutMs: 18000
      });
      providerResponse = providerResult.response;
      providerPayload = providerResult.payload;
    } catch {
      await rpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
      return json({
        success: true, pending: true, status: "unknown", request_id: requestId,
        charged_amount: Number(reservation.charged_amount),
        message: "The provider response is uncertain. Your request is being reconciled. Do not submit it again."
      }, 202, origin);
    }

    if (!providerResponse.ok || !providerPayload || !providerSucceeded(providerPayload)) {
      // This exact provider message is a definitive negative result even if
      // Arewa responds with HTTP 200. Refund the EIS customer reservation rather
      // than leaving the request charged/unknown with no matching record.
      const definitiveFailure = isNoMatchingVerificationRecord(providerPayload) ||
        (providerFailed(providerPayload) &&
          providerResponse.status < 500 &&
          ![408, 409, 425, 429].includes(providerResponse.status));
      if (!definitiveFailure) {
        await rpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
        return json({
          success: true, pending: true, status: "unknown", request_id: requestId,
          charged_amount: Number(reservation.charged_amount),
          message: "Arewa Smart could not confirm the result. Your request is under review. Do not submit it again."
        }, 202, origin);
      }
      await rpc("wallet_refund_verification", {
        p_request_id: requestId,
        p_failure_code: String(providerPayload?.code || "arewasmart_rejected")
      }, serviceRoleKey);
      return json({
        success: false, refunded: true, status: "failed",
        error: String(providerPayload?.message || "Verification failed. Your EIS wallet charge has been reversed.")
      }, 422, origin);
    }

    if (!providerPayload.data || typeof providerPayload.data !== "object") {
      await rpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
      return json({
        success: true, pending: true, status: "unknown", request_id: requestId,
        charged_amount: Number(reservation.charged_amount),
        message: "The provider response needs reconciliation. Do not submit this request again."
      }, 202, origin);
    }

    // Some current Arewa Smart success envelopes omit the top-level charge.
    // In that case use the same authenticated, account-specific live price
    // checked immediately before reserving the customer's wallet.
    const reportedCharge = providerPayload.charge ?? providerPayload.data?.charge;
    const actualCost = reportedCharge === undefined || reportedCharge === null
      ? expectedProviderCost
      : Number(reportedCharge);
    if (!Number.isFinite(actualCost) || actualCost < 0 || actualCost > retailPrice) {
      await rpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
      return json({
        success: true, pending: true, status: "unknown", request_id: requestId,
        charged_amount: Number(reservation.charged_amount),
        message: "The provider charge differs from the safe EIS price limit. Your request is under review. Do not submit it again."
      }, 202, origin);
    }

    const providerReference = String(
      providerPayload.transaction_ref ||
      providerPayload.data?.transaction_ref ||
      providerPayload.data?.reference ||
      ""
    );
    let resultDataPath = "";
    try {
      resultDataPath = await saveVerificationResult(user.id, requestId, providerPayload.data, serviceRoleKey);
    } catch {
      await rpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
      return json({
        success: true, pending: true, status: "unknown", request_id: requestId,
        charged_amount: Number(reservation.charged_amount),
        message: "The provider completed the verification. EIS is securely saving your result before releasing it. Do not submit again."
      }, 202, origin);
    }
    const safeResult = {
      provider: "Arewa Smart",
      service_name: String(service.name),
      service_type: config.type,
      result_data_path: resultDataPath
    };
    let completed = false;
    try {
      completed = Boolean(await rpc("wallet_complete_arewasmart_verification", {
        p_request_id: requestId,
        p_provider_reference: providerReference,
        p_provider_cost: actualCost,
        p_safe_result: safeResult
      }, serviceRoleKey));
    } catch { completed = false; }

    if (!completed) {
      await rpc("wallet_mark_verification_unknown", { p_request_id: requestId }, serviceRoleKey).catch(() => null);
      return json({
        success: true, pending: true, status: "unknown", request_id: requestId,
        charged_amount: Number(reservation.charged_amount),
        message: "The provider completed the verification, but wallet settlement is being reconciled."
      }, 202, origin);
    }

    // Identity data is returned only to the authenticated requester and is never persisted or logged by EIS.
    return json({
      success: true,
      verified: true,
      status: "succeeded",
      request_id: requestId,
      charged_amount: Number(reservation.charged_amount),
      provider_cost: actualCost,
      result_data_path: resultDataPath,
      data: providerPayload.data
    }, 200, origin);
  } catch (error) {
    // Never log identity data or provider response bodies.
    console.error("Arewa Smart verification handler failed:", error instanceof Error ? error.name : "unexpected_error");
    return json({ error: "An unexpected verification error occurred." }, 500, origin);
  }
});
