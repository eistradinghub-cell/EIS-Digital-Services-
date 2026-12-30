import {
  activeProviderPriceCodes,
  providerRowIsActive,
  resolveProviderPrice
} from "./arewasmart-provider-pricing.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("uses verified account-specific V2 prices when /prices omits the V2 codes", () => {
  assert(resolveProviderPrice([], "V606") === 100, "V606 fallback must match the authenticated merchant price.");
  assert(resolveProviderPrice([], "V600") === 80, "V600 fallback must match the authenticated merchant price.");
});

Deno.test("a live active catalog row overrides the account fallback", () => {
  assert(resolveProviderPrice([{ code: "V606", price: 115, is_active: true }], "V606") === 115,
    "The live V606 price must override the fallback.");
  assert(resolveProviderPrice([{ field_code: "V600", price: 85, status: "available" }], "V600") === 85,
    "The live V600 price must override the fallback.");
});

Deno.test("an explicitly inactive or malformed live row never falls back to an old price", () => {
  assert(resolveProviderPrice([{ code: "V606", price: 100, is_active: false }], "V606") === null,
    "Inactive V606 must not be made available by fallback.");
  assert(resolveProviderPrice([{ code: "V600", price: "not-a-price", is_active: true }], "V600") === null,
    "Malformed V600 price must fail closed.");
});

Deno.test("unknown provider codes never receive an invented price", () => {
  assert(resolveProviderPrice([], "UNKNOWN") === null, "Unknown codes must remain unavailable.");
});

Deno.test("active catalog codes include verified V2 fallbacks only when no explicit row exists", () => {
  const codes = activeProviderPriceCodes([
    { code: "610", price: 100, is_active: true },
    { code: "V606", price: 100, is_active: false },
    { code: "600", price: 70, is_active: true }
  ]);
  assert(codes.has("610"), "Live 610 should be active.");
  assert(codes.has("600"), "Live 600 should be active.");
  assert(!codes.has("V606"), "Explicitly inactive V606 must stay unavailable.");
  assert(codes.has("V600"), "Missing V600 should use the verified account fallback.");
});

Deno.test("provider activity parsing supports the catalog's documented active flags", () => {
  assert(providerRowIsActive({ is_active: true }), "is_active=true should be active.");
  assert(providerRowIsActive({ active: "1" }), "active=1 should be active.");
  assert(providerRowIsActive({ status: "available" }), "status=available should be active.");
  assert(!providerRowIsActive({ is_active: false, status: "available" }), "Explicit false must take precedence.");
});
