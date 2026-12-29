import {
  VERIFICATION_SERVICE_CONTRACTS,
  resolveVerificationServiceContract,
  resolveLegacyBasicVerificationAlias
} from "./verification-service-contract.ts";
import {
  AREWASMART_IDENTITY_SERVICES,
  AREWASMART_VERIFICATION_SERVICES
} from "./identity-service-registry.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("unified service contract indexes all unique stable IDs exactly once", () => {
  const extendedIds = Object.values(AREWASMART_IDENTITY_SERVICES).map(service => service.catalogId);
  const basicIds = Object.values(AREWASMART_VERIFICATION_SERVICES)
    .flatMap(service => service.catalogId ? [service.catalogId] : []);
  const expected = new Set<string>([...extendedIds, ...basicIds]);
  const actual = VERIFICATION_SERVICE_CONTRACTS.map(service => service.serviceId);
  assert(actual.length === expected.size, "Unified contract count does not match the unique legacy service IDs.");
  assert(new Set(actual).size === actual.length, "Unified contract contains duplicate service IDs.");
  assert(actual.every(id => expected.has(id)), "Unified contract contains an unknown service ID.");
});

Deno.test("customer-facing duplicate BVN IDs keep the extended handler as canonical owner", () => {
  const bvnBasic = resolveVerificationServiceContract("31402b31-c780-41d0-8d6e-f7c7c596dcc7");
  const bvnAdvanced = resolveVerificationServiceContract("42e4d905-ceef-4558-89ee-b52219f014a5");
  assert(bvnBasic?.handler === "extended" && bvnBasic.serviceType === "bvn_basic", "BVN Basic canonical handler changed.");
  assert(bvnAdvanced?.handler === "extended" && bvnAdvanced.serviceType === "bvn_advanced", "BVN Advanced canonical handler changed.");
});

Deno.test("NIN Basic and Advanced retain their basic handler contracts", () => {
  const ninBasic = resolveVerificationServiceContract("865a1e1d-410c-4e6a-92f5-2b6cb2936bf5");
  const ninAdvanced = resolveVerificationServiceContract("5cb70873-9106-4f31-8c43-b8ae59bd7730");
  assert(ninBasic?.handler === "basic" && ninBasic.providerCode === "610", "NIN Basic contract changed.");
  assert(ninAdvanced?.handler === "basic" && ninAdvanced.providerCode === "V606", "NIN Advanced contract changed.");
});

Deno.test("async services expose status lookups and slip services are document contracts", () => {
  const asyncServices = VERIFICATION_SERVICE_CONTRACTS.filter(service => service.completion === "asynchronous");
  assert(asyncServices.length === 3, "Expected three asynchronous verification services.");
  assert(asyncServices.every(service => service.statusEndpoint && service.statusQuery), "An async service is missing its status lookup.");
  const documents = VERIFICATION_SERVICE_CONTRACTS.filter(service => service.resultKind === "document");
  assert(documents.length === 8, "Expected eight slip/document services.");
  assert(documents.every(service => service.endpoint === "/slips/download"), "A document service has an unexpected endpoint.");
});

Deno.test("unknown IDs never fall back to mutable labels", () => {
  assert(resolveVerificationServiceContract("unknown") === null, "Unknown ID unexpectedly resolved.");
  assert(resolveVerificationServiceContract("") === null, "Empty ID unexpectedly resolved.");
});

Deno.test("legacy name-only V2 alias remains isolated from the ID index", () => {
  const alias = resolveLegacyBasicVerificationAlias("BVN Advanced Verification (V2)");
  assert(alias?.serviceId === "" && alias.handler === "basic" && alias.providerCode === "V600", "Legacy V2 alias changed.");
  assert(resolveLegacyBasicVerificationAlias("BVN Advanced Verification") === null, "ID-backed label was exposed as a name-only alias.");
});
