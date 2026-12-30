import {
  AREWASMART_IDENTITY_SERVICES,
  AREWASMART_SLIP_PREREQUISITES,
  AREWASMART_VERIFICATION_SERVICES,
  type IdentityServiceDefinition
} from "./identity-service-registry.ts";

Deno.test("extended identity service definitions have valid provider contracts", () => {
  const entries = Object.entries(AREWASMART_IDENTITY_SERVICES) as [string, IdentityServiceDefinition][];
  if (entries.length !== 17) throw new Error("Expected 17 extended identity service definitions.");
  const catalogueIds = entries.map(([, config]) => config.catalogId);
  if (catalogueIds.some((id) => !id)) throw new Error("Every extended service must have a stable catalogue ID.");
  if (new Set(catalogueIds).size !== catalogueIds.length) throw new Error("Duplicate catalogue ID in extended identity registry.");

  for (const [name, config] of entries) {
    if (!name.trim()) throw new Error("A service name is empty.");
    if (!config.code.trim()) throw new Error(name + " has no provider code.");
    if (!config.endpoint.startsWith("/")) throw new Error(name + " endpoint must be a relative API path.");
    if (!config.input.trim() || !config.providerInput.trim()) throw new Error(name + " has incomplete input mapping.");
    if (config.async && !config.statusEndpoint) throw new Error(name + " is asynchronous but has no status endpoint.");
    if (config.async && !config.statusQuery?.trim()) throw new Error(name + " is asynchronous but has no status query parameter.");
    if (config.slip && config.endpoint !== "/slips/download") throw new Error(name + " slip service has an unexpected endpoint.");
  }
});

Deno.test("NIN and BVN slip codes are unique and map to the slip download endpoint", () => {
  const slips = (Object.entries(AREWASMART_IDENTITY_SERVICES) as [string, IdentityServiceDefinition][]).filter(([, config]) => config.slip);
  const codes = slips.map(([, config]) => config.code);
  if (slips.length !== 8) throw new Error("Expected 8 NIN/BVN slip definitions.");
  if (new Set(codes).size !== codes.length) throw new Error("Duplicate slip provider code found.");
  for (const [name, config] of slips) {
    if (!/^S70[1-8]$/.test(config.code)) throw new Error(name + " has an unrecognised slip code.");
    if (config.endpoint !== "/slips/download") throw new Error(name + " must use the slip download endpoint.");
  }
});

Deno.test("asynchronous services retain their status endpoints", () => {
  const asyncServices = (Object.entries(AREWASMART_IDENTITY_SERVICES) as [string, IdentityServiceDefinition][]).filter(([, config]) => config.async);
  const names = asyncServices.map(([name]) => name).sort().join("|");
  if (names !== "BVN Retrieval|NIN IPE Clearance|NIN Personalisation") {
    throw new Error("The asynchronous service set changed unexpectedly: " + names);
  }
});

Deno.test("basic verification codes and routes remain stable", () => {
  const expected = {
    "NIN Basic Verification": ["865a1e1d-410c-4e6a-92f5-2b6cb2936bf5", "610", "/nin/verify", "nin"],
    "NIN Advanced Verification": ["5cb70873-9106-4f31-8c43-b8ae59bd7730", "V606", "/nin/v2", "nin"],
    "BVN Basic Verification": ["31402b31-c780-41d0-8d6e-f7c7c596dcc7", "600", "/bvn/verify", "bvn"],
    "BVN Advanced Verification": ["42e4d905-ceef-4558-89ee-b52219f014a5", "V600", "/bvn/v2", "bvn"],
    "BVN Advanced Verification (V2)": [null, "V600", "/bvn/v2", "bvn"]
  };
  for (const [name, [catalogId, code, endpoint, type]] of Object.entries(expected)) {
    const config = AREWASMART_VERIFICATION_SERVICES[name as keyof typeof AREWASMART_VERIFICATION_SERVICES];
    if (!config || config.catalogId !== catalogId || config.code !== code || config.endpoint !== endpoint || config.type !== type) {
      throw new Error(name + " provider mapping changed unexpectedly.");
    }
  }
});

import { getIdentityVerificationCatalog } from "../../../js/features/identity-verification/service-catalog.js";

Deno.test("every customer-facing identity service resolves to a provider contract by stable ID", () => {
  const registryById = new Map<string, IdentityServiceDefinition>();
  for (const config of Object.values(AREWASMART_IDENTITY_SERVICES)) {
    if (config.catalogId) registryById.set(config.catalogId, config);
  }

  const categories = ["nin", "bvn", "cac", "tin"] as const;
  const seen = new Set<string>();
  let checked = 0;

  for (const category of categories) {
    for (const service of getIdentityVerificationCatalog(category)) {
      if (seen.has(service.catalogId)) {
        throw new Error("Customer catalogue contains a duplicate service ID: " + service.catalogId);
      }
      seen.add(service.catalogId);

      const providerContract = registryById.get(service.catalogId);
      if (!providerContract) {
        throw new Error(category + " service is missing its provider contract: " + service.name + " (" + service.catalogId + ")");
      }
      checked += 1;
    }
  }

  if (checked !== 15) {
    throw new Error("Expected 15 customer-facing identity services to resolve, received " + checked + ".");
  }
});

Deno.test("customer identity form fields match their server-side provider input contracts", () => {
  const registryEntries = Object.entries(AREWASMART_IDENTITY_SERVICES) as [string, IdentityServiceDefinition][];
  const registryById = new Map(registryEntries.map(([name, config]) => [config.catalogId, { name, config }]));

  for (const category of ["nin", "bvn", "cac", "tin"] as const) {
    for (const service of getIdentityVerificationCatalog(category)) {
      const match = registryById.get(service.catalogId);
      if (!match) throw new Error("Missing provider mapping for " + service.name);
      if (match.config.input !== service.inputField) {
        throw new Error(
          service.name + " form field (" + service.inputField +
          ") does not match server input (" + match.config.input + ")."
        );
      }
      if (!match.config.providerInput.trim() || !match.config.endpoint.startsWith("/")) {
        throw new Error(service.name + " has an incomplete provider request contract.");
      }
    }
  }
});


Deno.test("async poller contracts preserve each provider status lookup parameter", () => {
  const expected: Record<string, [string, string, string]> = {
    bvn_retrieval: ["45", "/bvn/phone-search", "reference"],
    nin_ipe: ["002", "/nin/ipe", "tracking_id"],
    nin_personalisation: ["005", "/nin/personalisation", "tracking_id"]
  };
  const actual = (Object.values(AREWASMART_IDENTITY_SERVICES) as IdentityServiceDefinition[])
    .filter((config) => config.async)
    .map((config) => [config.kind, config.code, config.statusEndpoint, config.statusQuery] as const);
  if (actual.length !== 3) throw new Error("Expected exactly three asynchronous provider status contracts.");
  for (const [kind, [code, endpoint, query]] of Object.entries(expected)) {
    const match = actual.find(([actualKind]) => actualKind === kind);
    if (!match || match[1] !== code || match[2] !== endpoint || match[3] !== query) {
      throw new Error(kind + " status lookup contract changed unexpectedly.");
    }
  }
});

Deno.test("NIN and BVN slip prerequisites use the canonical V2 routes", () => {
  const nin = AREWASMART_SLIP_PREREQUISITES.nin;
  const bvn = AREWASMART_SLIP_PREREQUISITES.bvn;
  if (nin.code !== "V606" || nin.endpoint !== "/nin/v2" || nin.input !== "nin") {
    throw new Error("NIN slip prerequisite must use the NIN V2 contract.");
  }
  if (bvn.code !== "V600" || bvn.endpoint !== "/bvn/v2" || bvn.input !== "bvn") {
    throw new Error("BVN slip prerequisite must use the BVN V2 contract.");
  }
});
