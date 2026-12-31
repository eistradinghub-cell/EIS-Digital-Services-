import { createArewaSmartAdapter } from "./arewasmart-adapter.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("Arewa adapter sends authenticated JSON requests to relative provider endpoints", async () => {
  let capturedUrl = "";
  let capturedInit: RequestInit | undefined;
  const adapter = createArewaSmartAdapter({
    baseUrl: "https://provider.example/api/v1/",
    token: "test-token",
    fetcher: (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ status: "success", data: { ok: true } }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }) as typeof fetch
  });

  const result = await adapter.requestJson("/nin/verify", { method: "POST", body: { nin: "00000000000" } });
  assert(capturedUrl === "https://provider.example/api/v1/nin/verify", "Adapter changed the configured provider URL.");
  assert((capturedInit?.headers as Record<string, string>).Authorization === "Bearer test-token", "Adapter omitted provider authentication.");
  assert(capturedInit?.method === "POST", "Adapter changed the HTTP method.");
  assert(capturedInit?.body === JSON.stringify({ nin: "00000000000" }), "Adapter changed the JSON request body.");
  assert(result.response.ok && result.payload?.status === "success", "Adapter did not parse the provider JSON response.");
});

Deno.test("Arewa adapter preserves binary PDF fallback and provider response headers", async () => {
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
  let requestBody: any = null;
  const adapter = createArewaSmartAdapter({
    baseUrl: "https://provider.example/api/v1",
    token: "test-token",
    fetcher: (async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = JSON.parse(String(init?.body || "{}"));
      return new Response(pdf, { status: 200, headers: { "X-Charge": "50", "X-Transaction-Ref": "provider-ref" } });
    }) as typeof fetch
  });

  const result = await adapter.requestSlip("/slips/download", { field_code: "S703", reference: "provider-verification-ref", nin: "00000000000" });
  assert(requestBody.format === "base64", "Slip request did not request the base64 response format.");
  assert(requestBody.field_code === "S703" && requestBody.reference === "provider-verification-ref", "Slip request did not preserve the official field code and verification reference.");
  assert(result.payload?.status === "success", "Binary PDF was not normalized as a successful slip response.");
  assert(result.payload?.charge === 50, "Provider charge header was not preserved.");
  assert(result.payload?.transaction_ref === "provider-ref", "Provider transaction reference was not preserved.");
  const decoded = atob(result.payload.pdf_base64);
  assert(decoded.charCodeAt(0) === 0x25 && decoded.charCodeAt(1) === 0x50, "Binary PDF content was changed.");
});

Deno.test("Arewa adapter rejects absolute and traversal provider paths", async () => {
  const adapter = createArewaSmartAdapter({ baseUrl: "https://provider.example/api/v1", token: "test-token" });
  let rejected = false;
  try { await adapter.requestJson("https://attacker.example/steal"); } catch { rejected = true; }
  assert(rejected, "Adapter accepted an absolute URL.");
  rejected = false;
  try { await adapter.requestJson("/../admin"); } catch { rejected = true; }
  assert(rejected, "Adapter accepted a traversal path.");
});
