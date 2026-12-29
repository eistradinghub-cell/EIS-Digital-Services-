import { resolveVerificationProviderCredentials } from "../_shared/verification-provider-config.ts";
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createVerificationProviderDispatcher, type VerificationProviderId } from "../_shared/verification-provider-dispatcher.ts";
import { IDENTITY_PROVIDER_ROUTES } from "../_shared/verification-provider-registry.ts";

const providerDispatcher = createVerificationProviderDispatcher();
const SUPABASE_URL = "https://mbihyrbfeatcynspzune.supabase.co";
const BUCKET = "verification-results";

const CONFIGS: Record<string, { providerId: VerificationProviderId; code: string; endpoint: string; query: string }> = Object.fromEntries(
  IDENTITY_PROVIDER_ROUTES
    .filter(route => route.service.async && route.service.statusEndpoint && route.service.statusQuery)
    .map(route => [route.service.kind, {
      providerId: route.providerId,
      code: route.service.code,
      endpoint: route.service.statusEndpoint!,
      query: route.service.statusQuery!
    }])
);

function json(data: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

async function readJson(response: Response): Promise<any> {
  try { return await response.json(); } catch { return null; }
}

async function rest(path: string, serviceKey: string, method = "GET", body?: unknown) {
  return fetch(SUPABASE_URL + "/rest/v1/" + path, {
    method,
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": "application/json",
      Prefer: "return=representation"
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(12000)
  });
}

async function rpc(name: string, args: Record<string, unknown>, serviceKey: string) {
  const response = await rest("rpc/" + name, serviceKey, "POST", args);
  const payload = await readJson(response);
  if (!response.ok) throw new Error(String(payload?.message || payload?.details || name + " failed"));
  return payload;
}

function providerSuccess(payload: any) {
  const nested = payload?.data && typeof payload.data === "object" && !Array.isArray(payload.data)
    ? payload.data
    : null;
  const statuses = [payload?.status, nested?.status].map(value => String(value ?? "").toLowerCase());
  return statuses.some(status => ["success", "completed", "successful", "approved", "resolved", "true"].includes(status)) ||
    payload?.status === true || nested?.status === true || payload?.success === true;
}

function flattenRows(value: any): any[] {
  if (Array.isArray(value)) return value.flatMap(x => [x, ...flattenRows(x)]);
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([, v]) => Array.isArray(v) ? v.flatMap(x => [x, ...flattenRows(x)]) : []);
  }
  return [];
}

async function providerFetch(path: string, token: string, providerId: VerificationProviderId) {
  const adapter = providerDispatcher.resolve(providerId, resolveVerificationProviderCredentials(providerId, { get: (name) => Deno.env.get(name) }));
  return adapter.requestJson(path, { timeoutMs: 18000 });
}

async function providerPrice(code: string, token: string, providerId: VerificationProviderId): Promise<number> {
  const { response, payload } = await providerFetch("/prices", token, providerId);
  if (!response.ok || !providerSuccess(payload)) throw new Error("Provider price is temporarily unavailable.");
  const row = flattenRows(payload?.data ?? payload).find(item =>
    String(item?.code ?? item?.field_code ?? "") === code &&
    (item?.is_active === true || /available|active/i.test(String(item?.status || "")))
  );
  const price = Number(row?.price);
  if (!row || !Number.isFinite(price) || price < 0) throw new Error("No active provider price was returned.");
  return price;
}

function base64Bytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function uploadObject(path: string, bytes: Uint8Array, mime: string, serviceKey: string) {
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(SUPABASE_URL + "/storage/v1/object/" + BUCKET + "/" + encodedPath, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": mime,
      "x-upsert": "true"
    },
    body: bytes,
    signal: AbortSignal.timeout(25000)
  });
  if (!response.ok) {
    const payload = await readJson(response);
    throw new Error(String(payload?.message || payload?.error || "Could not securely save the verification result."));
  }
}

async function saveProviderResult(row: any, data: any, token: string, serviceKey: string) {
  const root = String(row.user_id) + "/" + String(row.request_id);
  const isIpe = String(row.service_type) === "nin_ipe";
  const jsonPath = root + "/result.json";
  const safeData = data && typeof data === "object" ? { ...data } : { result: data ?? null };
  const nestedData = safeData.data && typeof safeData.data === "object" ? { ...safeData.data } : null;
  const encodedPdf = [
    safeData.pdf_base64,
    nestedData?.pdf_base64
  ].find(value => typeof value === "string" && value.startsWith("JVBER")) || "";
  delete safeData.pdf_base64;
  if (nestedData) {
    delete nestedData.pdf_base64;
    safeData.data = nestedData;
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify(safeData));
  if (jsonBytes.byteLength > 8 * 1024 * 1024) throw new Error("Provider result is too large to store safely.");
  await uploadObject(jsonPath, jsonBytes, "application/json", serviceKey);

  let pdfPath: string | null = null;
  let providerPdfPath: string | null = null;
  let filename = "EIS-verification-result.pdf";
  const savePdf = async (bytes: Uint8Array) => {
    if (bytes.length < 5 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46 || bytes[4] !== 0x2d) {
      throw new Error("Provider document is not a valid PDF.");
    }
    if (bytes.byteLength > 14 * 1024 * 1024) throw new Error("Provider PDF exceeds the allowed file size.");
    const target = isIpe ? root + "/provider-original.pdf" : root + "/result.pdf";
    await uploadObject(target, bytes, "application/pdf", serviceKey);
    if (isIpe) providerPdfPath = target;
    else pdfPath = target;
  };
  if (encodedPdf) {
    await savePdf(base64Bytes(encodedPdf));
    filename = String(data?.filename || filename).replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 120);
  } else {
    const remote = String(data?.file_url || data?.nin_slip_url || data?.pdf_url || data?.document_url || data?.download_url || "").trim();
    if (remote) {
      const url = new URL(remote);
      const allowedHosts = new Set([
        "api.arewasmart.com.ng",
        "arewasmart.com.ng",
        "storage.arewasmart.com",
        "staff.arewasmart.com",
        "staff.arewasmart.com.ng"
      ]);
      if (url.protocol !== "https:" || url.username || url.password || url.port ||
          !allowedHosts.has(url.hostname.toLowerCase())) {
        throw new Error("Provider returned an unsupported document host.");
      }
      const response = await fetch(url, {
        headers: { Authorization: "Bearer " + token, Accept: "application/pdf" },
        redirect: "error",
        signal: AbortSignal.timeout(20000)
      });
      if (!response.ok) throw new Error("Provider document is not available yet.");
      await savePdf(new Uint8Array(await response.arrayBuffer()));
    }
  }

  const patch: Record<string, unknown> = {
    result_data_path: jsonPath,
    last_provider_status: "completed",
    last_provider_check_at: new Date().toISOString(),
    next_provider_check_at: null,
    updated_at: new Date().toISOString(),
    progress_message: isIpe
      ? "Your IPE Clearance result is verified. EIS will prepare your EIS clearance PDF."
      : pdfPath ? "Arewa Smart has completed your request. Your PDF result is ready to view and download." : "Arewa Smart has completed your request. Your information result is ready to view."
  };
  if (pdfPath) {
    patch.result_storage_path = pdfPath;
    patch.result_filename = filename;
    patch.result_mime_type = "application/pdf";
  }
  if (providerPdfPath) patch.provider_pdf_storage_path = providerPdfPath;
  const update = await rest(
    "wallet_verification_requests?id=eq." + encodeURIComponent(String(row.request_id)),
    serviceKey,
    "PATCH",
    patch
  );
  if (!update.ok) throw new Error("Could not attach the saved result to the verification request.");
  return { jsonPath, pdfPath, providerPdfPath, filename };
}

async function updatePending(row: any, message: string, providerStatus: string, serviceKey: string) {
  const attempts = Math.max(1, Number(row.provider_check_attempts) || 1);
  const delay = Math.min(60, 15 * (2 ** Math.min(attempts, 2)));
  const patch = {
    last_provider_status: providerStatus.slice(0, 80),
    progress_message: message.slice(0, 300),
    last_provider_check_at: new Date().toISOString(),
    next_provider_check_at: new Date(Date.now() + delay * 1000).toISOString(),
    updated_at: new Date().toISOString()
  };
  const response = await rest(
    "wallet_verification_requests?id=eq." + encodeURIComponent(String(row.request_id)),
    serviceKey,
    "PATCH",
    patch
  );
  if (!response.ok) throw new Error("Could not update the next provider check time.");
}

async function processRequest(row: any, token: string, serviceKey: string) {
  const config = CONFIGS[String(row.service_type)];
  if (!config) {
    await updatePending(row, "This request is waiting for an EIS team review. Your request and wallet record are safe.", "manual_review", serviceKey);
    return "manual";
  }

  const query = config.query + "=" + encodeURIComponent(String(row.provider_reference));
  let checked: any;
  try {
    checked = await providerFetch(config.endpoint + "?" + query, token, config.providerId);
  } catch {
    await updatePending(row, "Arewa Smart is temporarily unreachable. EIS will automatically check again; do not resubmit.", "provider_unreachable", serviceKey);
    return "pending";
  }

  const payload = checked.payload;
  // Some Arewa status endpoints wrap the result in data; NIN IPE may return
  // its status fields at the top level. Preserve either response shape.
  const data = payload?.data && typeof payload.data === "object" ? payload.data : payload;
  // Preserve the full provider envelope as well as nested result fields. Different
  // Arewa services return status/comment at the top level and documents under data.
  const resultEnvelope = payload?.data && typeof payload.data === "object"
    ? { ...payload, ...payload.data, data: payload.data }
    : payload;
  const state = String(data?.status ?? payload?.status ?? payload?.success ?? "").toLowerCase();

  if (checked.response.ok && payload && ["pending", "processing", "queued", "in_progress", "initiated", "submitted", "awaiting"].includes(state)) {
    await updatePending(
      row,
      String(data.comment || data.response || payload.message || "Arewa Smart is still processing your request. EIS will check again automatically."),
      state,
      serviceKey
    );
    return "pending";
  }


  if (!checked.response.ok || !payload || !providerSuccess(payload)) {
    if (["failed", "rejected", "error", "cancelled", "declined"].includes(state) || payload?.success === false || payload?.status === false) {
      await rpc("wallet_refund_verification", {
        p_request_id: row.request_id,
        p_failure_code: "arewasmart_async_" + state.replace(/[^a-z0-9_-]/g, "").slice(0, 40)
      }, serviceKey);
      return "failed";
    }
    await updatePending(row, "Arewa Smart has not confirmed a final result yet. EIS will check again automatically.", state || "unconfirmed", serviceKey);
    return "pending";
  }

  if (["failed", "rejected", "error", "cancelled", "declined"].includes(state)) {
    await rpc("wallet_refund_verification", {
      p_request_id: row.request_id,
      p_failure_code: "arewasmart_async_" + state
    }, serviceKey);
    return "failed";
  }

  if (!["completed", "success", "successful", "approved", "resolved", "true"].includes(state)) {
    await updatePending(row, "The provider returned a non-final status. EIS will continue checking; do not submit again.", state || "non_final", serviceKey);
    return "pending";
  }

  const serviceResponse = await rest(
    "services?id=eq." + encodeURIComponent(String(row.service_id)) + "&select=name",
    serviceKey
  );
  const serviceRows = await readJson(serviceResponse);
  const serviceName = Array.isArray(serviceRows) ? String(serviceRows[0]?.name || "") : "";
  let cost: number;
  try {
    cost = await providerPrice(config.code, token, config.providerId);
  } catch {
    await updatePending(row, "Arewa Smart has completed the request. EIS is reconciling the provider charge before releasing the result.", "completed_reconciling", serviceKey);
    return "pending";
  }

  let stored: { jsonPath: string; pdfPath: string | null; filename: string };
  try {
    stored = await saveProviderResult(row, resultEnvelope, token, serviceKey);
  } catch {
    await updatePending(row, "Arewa Smart has completed the request. EIS is securely saving your result before marking it ready.", "completed_saving_result", serviceKey);
    return "pending";
  }
  if(config.code==="005"&&!stored.pdfPath) {
    await updatePending(row, "Arewa Smart has completed the personalisation record. EIS is waiting for the original provider PDF before releasing the result.", "completed_waiting_provider_pdf", serviceKey);
    return "pending";
  }

  await rpc("wallet_complete_arewasmart_verification", {
    p_request_id: row.request_id,
    p_provider_reference: String(resultEnvelope.reference || resultEnvelope.trx_ref || resultEnvelope.transaction_ref || row.provider_reference),
    p_provider_cost: cost,
    p_safe_result: {
      provider: "Arewa Smart",
      service_name: serviceName,
      status: "completed",
      result_saved: true,
      has_pdf: Boolean(stored.pdfPath || stored.providerPdfPath)
    }
  }, serviceKey);
  if (String(row.service_type) === "nin_ipe") {
    await rest(
      "wallet_verification_requests?id=eq." + encodeURIComponent(String(row.request_id)),
      serviceKey,
      "PATCH",
      { progress_message: "Your IPE Clearance is completed. EIS will prepare your EIS clearance PDF." }
    );
  }
  return "completed";
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const providerCredentials = (() => { try { return resolveVerificationProviderCredentials("arewasmart", { get: (name) => Deno.env.get(name) }); } catch { return null; } })();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!providerCredentials || !serviceKey) return json({ error: "Verification poller is not configured." }, 503);
  const token = providerCredentials.token;

  try {
    const supplied = request.headers.get("x-eis-poller-token") || "";
    const expected = await rpc("get_eis_verification_poller_secret", {}, serviceKey);
    if (!supplied || typeof expected !== "string" || supplied !== expected) {
      return json({ error: "Unauthorized." }, 401);
    }

    const body = await request.json().catch(() => ({}));
    if (body?.action === "health") {
      const [pricesCheck, slipsCheck] = await Promise.all([
        providerFetch("/prices", token, "arewasmart"),
        providerFetch("/slips", token, "arewasmart")
      ]);
      if (!pricesCheck.response.ok || !pricesCheck.payload || !providerSuccess(pricesCheck.payload)) {
        return json({ success: false, provider: "Arewa Smart", prices_endpoint: "unavailable", provider_http_status: pricesCheck.response.status }, 502);
      }
      const priceRows = flattenRows(pricesCheck.payload?.data ?? pricesCheck.payload);
      const activeCodes = new Set(priceRows.filter(item =>
        item?.is_active === true || /available|active/i.test(String(item?.status || ""))
      ).map(item => String(item?.code ?? item?.field_code ?? "")).filter(Boolean));
      const requiredCodes = ["605","801","800","45","002","005","S701","S702","S703","S704","S705","S706","S707","S708","610","V606","600","V600"];
      const serviceAvailability = Object.fromEntries(requiredCodes.map(code => [code, activeCodes.has(code)]));
      const trackedPrices = priceRows
        .filter(item => ["605","45","002","005","610","V606","600","V600","801","800"].includes(String(item?.code ?? item?.field_code ?? "")))
        .map(item => ({
          code: String(item.code ?? item.field_code),
          name: String(item.name ?? item.service ?? ""),
          price: Number(item.price),
          currency: String(item.currency ?? "NGN"),
          active: Boolean(item.is_active === true || /available|active/i.test(String(item.status || "")))
        }));
      const slipsOk = slipsCheck.response.ok && Boolean(slipsCheck.payload) && providerSuccess(slipsCheck.payload);
      const slipRows = slipsOk ? flattenRows(slipsCheck.payload?.data ?? slipsCheck.payload) : [];
      const slipCatalog = slipRows
        .filter(item => /^S70[1-8]$/i.test(String(item?.field_code ?? item?.code ?? "")))
        .map(item => ({
          code: String(item.field_code ?? item.code),
          name: String(item.name ?? item.slip_name ?? item.service ?? ""),
          price: Number(item.price),
          currency: String(item.currency ?? "NGN"),
          active: Boolean(item.is_active === true || /available|active/i.test(String(item.status || "")))
        }));
      for (const item of slipCatalog) serviceAvailability[item.code] = item.active;
      return json({
        success: true,
        provider: "Arewa Smart",
        prices_endpoint: "reachable",
        slips_endpoint: slipsOk ? "reachable" : "unavailable",
        active_price_count: activeCodes.size,
        service_availability: serviceAvailability,
        tracked_service_prices: trackedPrices,
        slip_catalog: slipCatalog
      });
    }

    const claimed = await rpc("wallet_claim_verification_poll_batch", { p_limit: 5 }, serviceKey);
    const rows = Array.isArray(claimed) ? claimed : [];
    const totals = { checked: rows.length, completed: 0, pending: 0, failed: 0, manual_review: 0 };

    const results = await Promise.all(rows.map(async row => {
      try {
        const result = await processRequest(row, token, serviceKey);
        if (result === "completed") totals.completed++;
        else if (result === "failed") totals.failed++;
        else if (result === "manual") totals.manual_review++;
        else totals.pending++;
      } catch (error) {
        const attempts = Math.max(1, Number(row.provider_check_attempts) || 1);
        const delay = Math.min(60, 30 * (2 ** Math.min(Math.max(attempts - 1, 0), 1)));
        await rest(
          "wallet_verification_requests?id=eq." + encodeURIComponent(String(row.request_id)),
          serviceKey,
          "PATCH",
          {
            progress_message: "EIS encountered a temporary status-check issue. Your request is safe and will be checked again.",
            next_provider_check_at: new Date(Date.now() + delay * 1000).toISOString()
          }
        ).catch(() => null);
        totals.pending++;
        console.error("Verification poll failed:", error instanceof Error ? error.name : "unexpected_error");
      }
    }));

    return json({ success: true, ...totals });
  } catch (error) {
    console.error("Verification poller failed:", error instanceof Error ? error.name : "unexpected_error");
    return json({ error: "The verification poller could not complete this cycle." }, 500);
  }
});
