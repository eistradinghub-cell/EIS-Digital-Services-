export interface ArewaSmartRequestOptions {
  method?: string;
  body?: unknown;
  timeoutMs?: number;
}

export interface ArewaSmartAdapterOptions {
  baseUrl: string;
  token: string;
  fetcher?: typeof fetch;
}

export interface ArewaSmartResponse {
  response: Response;
  payload: any;
}

function assertRelativePath(path: string) {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("..") || /^[a-z]+:/i.test(path)) {
    throw new Error("Provider endpoint must be a relative API path.");
  }
}

async function readJson(response: Response): Promise<any> {
  try { return await response.json(); } catch { return null; }
}

/**
 * Transport-only adapter for Arewa Smart.
 * Service routing, wallet operations, pricing policy and persistence remain
 * in their existing service handlers and are deliberately not handled here.
 */
export function createArewaSmartAdapter(options: ArewaSmartAdapterOptions) {
  const baseUrl = options.baseUrl.replace(/\\/+$/, "");
  const fetcher = options.fetcher || fetch;

  async function requestJson(path: string, request: ArewaSmartRequestOptions = {}): Promise<ArewaSmartResponse> {
    assertRelativePath(path);
    const response = await fetcher(baseUrl + path, {
      method: request.method || "GET",
      headers: {
        Authorization: "Bearer " + options.token,
        Accept: "application/json",
        ...(request.body === undefined ? {} : { "Content-Type": "application/json" })
      },
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      signal: AbortSignal.timeout(request.timeoutMs ?? 18000)
    });
    return { response, payload: await readJson(response) };
  }

  async function requestSlip(path: string, body: unknown, timeoutMs = 25000): Promise<ArewaSmartResponse> {
    assertRelativePath(path);
    const requestBody = {
      ...((body && typeof body === "object" && !Array.isArray(body)) ? body as Record<string, unknown> : {}),
      format: "base64"
    };
    const response = await fetcher(baseUrl + path, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + options.token,
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(timeoutMs)
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const isPdf = bytes.length >= 5 &&
      bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 &&
      bytes[3] === 0x46 && bytes[4] === 0x2d;

    if (isPdf) {
      let binary = "";
      const chunkSize = 0x8000;
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
      }
      const charge = response.headers.get("X-Charge");
      return {
        response,
        payload: {
          status: "success",
          code: 200,
          message: "Slip generated successfully.",
          charge: charge === null ? undefined : Number(charge),
          transaction_ref: response.headers.get("X-Transaction-Ref") || "",
          pdf_base64: btoa(binary)
        }
      };
    }

    let payload: any = null;
    try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch {}
    return { response, payload };
  }

  return Object.freeze({ requestJson, requestSlip });
}
