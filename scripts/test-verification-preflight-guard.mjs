import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../verification.html", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/arewasmart-identity-services/index.ts", import.meta.url), "utf8");

const submitStart = page.indexOf('$("verification-form").addEventListener("submit"');
assert.notEqual(submitStart, -1, "Verification form submit handler is missing.");
const preflightCall = page.indexOf('invoke("preflight"', submitStart);
const submitCall = page.indexOf('invoke(isExtended ? "submit" : "verify"', submitStart);
assert.ok(preflightCall > submitStart, "Extended verification must run preflight.");
assert.ok(submitCall > preflightCall, "Paid submit must happen only after preflight.");
const readinessGuard = page.indexOf("if (readiness.ready !== true)", preflightCall);
assert.ok(readinessGuard > preflightCall && readinessGuard < submitCall, "A failed preflight must stop the paid submit.");

const actionStart = edge.indexOf('if(action==="preflight")');
const catalogStart = edge.indexOf('if(action==="catalog")', actionStart);
assert.notEqual(actionStart, -1, "Server-side preflight action is missing.");
assert.ok(catalogStart > actionStart, "Preflight must be handled before catalogue/submit flow.");
const preflight = edge.slice(actionStart, catalogStart);
for (const check of [
  'service.is_enabled!==true',
  "resolveVerificationServiceModule(service.id)",
  "resolveIdentityProviderRoute(service.id)",
  "getProviderPrice(config,token,providerRoute.providerId)",
  "wallet_debit:false",
  "provider_submission:false"
]) {
  assert.ok(preflight.includes(check), "Preflight is missing required safety check: " + check);
}
assert.ok(!preflight.includes("wallet_reserve_verification"), "Preflight must never reserve wallet funds.");
assert.ok(!preflight.includes("providerFetch("), "Preflight must not submit a provider verification.");
assert.ok(!preflight.includes("providerSlipFetch("), "Preflight must not request a paid slip.");
console.log("Verification preflight boundary: before-payment UI gate and no-charge server checks passed.");
