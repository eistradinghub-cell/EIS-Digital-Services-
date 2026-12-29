import {
  IDENTITY_PROVIDER_ROUTES, BASIC_VERIFICATION_PROVIDER_ROUTES,
  resolveIdentityProviderRoute, resolveBasicVerificationProviderRoute
} from "./verification-provider-registry.ts";
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }

Deno.test("provider routes are unique and keyed by immutable catalogue IDs", () => {
  const ids = IDENTITY_PROVIDER_ROUTES.map(route => route.catalogId);
  const basicIds = BASIC_VERIFICATION_PROVIDER_ROUTES.map(route => route.catalogId);
  assert(ids.length === 17 && new Set(ids).size === ids.length, "Extended identity route IDs are missing or duplicated.");
  assert(basicIds.length === 4 && new Set(basicIds).size === basicIds.length, "Basic verification route IDs are missing or duplicated.");
  assert([...IDENTITY_PROVIDER_ROUTES, ...BASIC_VERIFICATION_PROVIDER_ROUTES].every(route => route.providerId === "arewasmart"), "Unexpected provider identifier.");
});
Deno.test("changing a catalogue display name cannot change an ID-backed provider route", () => {
  const route = IDENTITY_PROVIDER_ROUTES[0];
  assert(resolveIdentityProviderRoute(route.catalogId, "Admin changed this display label") === route, "Display-name edit changed the provider route.");
});
Deno.test("an unknown supplied service ID never falls back to a matching display name", () => {
  assert(resolveIdentityProviderRoute("00000000-0000-4000-8000-000000000000", "NIN Retrieval") === null, "Unknown service ID fell back to a mutable name.");
});
Deno.test("legacy name aliases work only when the service ID is absent", () => {
  const route = IDENTITY_PROVIDER_ROUTES.find(item => item.service.kind === "nin_retrieval")!;
  assert(resolveIdentityProviderRoute("", "NIN Retrieval")?.catalogId === route.catalogId, "Identity legacy alias was not preserved.");
  const basic = resolveBasicVerificationProviderRoute(null, "BVN Advanced Verification (V2)");
  assert(basic?.service.code === "V600" && basic.catalogId === "", "Legacy basic V2 alias was not preserved.");
});
Deno.test("basic verification routes resolve by ID independently of display names", () => {
  const route = BASIC_VERIFICATION_PROVIDER_ROUTES.find(item => item.service.type === "nin" && !item.service.advanced)!;
  assert(resolveBasicVerificationProviderRoute(route.catalogId, "Renamed NIN service") === route, "Basic route depends on display name.");
});
