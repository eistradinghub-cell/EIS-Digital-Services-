import {
  AREWASMART_IDENTITY_SERVICES,
  AREWASMART_VERIFICATION_SERVICES
} from "./identity-service-registry.ts";

Deno.test("extended identity service definitions have valid provider contracts", () => {
  const entries = Object.entries(AREWASMART_IDENTITY_SERVICES);
  if (entries.length !== 17) throw new Error("Expected 17 extended identity service definitions.");

  for (const [name, config] of entries) {
    if (!name.trim()) throw new Error("A service name is empty.");
    if (!config.code.trim()) throw new Error(name + " has no provider code.");
    if (!config.endpoint.startsWith("/")) throw new Error(name + " endpoint must be a relative API path.");
    if (!config.input.trim() || !config.providerInput.trim()) throw new Error(name + " has incomplete input mapping.");
    if (config.async && !config.statusEndpoint) throw new Error(name + " is asynchronous but has no status endpoint.");
    if (config.slip && config.endpoint !== "/slips/download") throw new Error(name + " slip service has an unexpected endpoint.");
  }
});

Deno.test("NIN and BVN slip codes are unique and map to the slip download endpoint", () => {
  const slips = Object.entries(AREWASMART_IDENTITY_SERVICES).filter(([, config]) => config.slip);
  const codes = slips.map(([, config]) => config.code);
  if (slips.length !== 8) throw new Error("Expected 8 NIN/BVN slip definitions.");
  if (new Set(codes).size !== codes.length) throw new Error("Duplicate slip provider code found.");
  for (const [name, config] of slips) {
    if (!/^S70[1-8]$/.test(config.code)) throw new Error(name + " has an unrecognised slip code.");
    if (config.endpoint !== "/slips/download") throw new Error(name + " must use the slip download endpoint.");
  }
});

Deno.test("asynchronous services retain their status endpoints", () => {
  const asyncServices = Object.entries(AREWASMART_IDENTITY_SERVICES).filter(([, config]) => config.async);
  const names = asyncServices.map(([name]) => name).sort().join("|");
  if (names !== "BVN Retrieval|NIN IPE Clearance|NIN Personalisation") {
    throw new Error("The asynchronous service set changed unexpectedly: " + names);
  }
});

Deno.test("basic verification codes and routes remain stable", () => {
  const expected = {
    "NIN Basic Verification": ["610", "/nin/verify", "nin"],
    "NIN Advanced Verification": ["V606", "/nin/v2", "nin"],
    "BVN Basic Verification": ["600", "/bvn/verify", "bvn"],
    "BVN Advanced Verification": ["V600", "/bvn/v2", "bvn"],
    "BVN Advanced Verification (V2)": ["V600", "/bvn/v2", "bvn"]
  };
  for (const [name, [code, endpoint, type]] of Object.entries(expected)) {
    const config = AREWASMART_VERIFICATION_SERVICES[name as keyof typeof AREWASMART_VERIFICATION_SERVICES];
    if (!config || config.code !== code || config.endpoint !== endpoint || config.type !== type) {
      throw new Error(name + " provider mapping changed unexpectedly.");
    }
  }
});
