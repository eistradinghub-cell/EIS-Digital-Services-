import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const migration = read("supabase/migrations/20261230093022_link_duplicate_verification_request_status.sql");
const repeatRecovery = read("supabase/migrations/20261230151240_allow_repeat_after_confirmed_success.sql");
const extended = read("supabase/functions/arewasmart-identity-services/index.ts");
const edge = extended;
const legacy = read("supabase/functions/arewasmart-verification/index.ts");
const statusHelper = read("supabase/functions/_shared/arewasmart-status.ts");
const page = read("verification.html");

assert.equal((migration.match(/'idempotency_key',v_request\.idempotency_key/g) || []).length, 3,
  "All reservation return paths must expose the original idempotency key.");
assert.match(extended, /idempotency_key:String\(reservation\.idempotency_key\|\|idem\)/,
  "Extended verification must return the original reservation key.");
assert.match(legacy, /idempotency_key: String\(reservation\.idempotency_key \|\| idempotencyKey\)/,
  "Legacy verification must return the original reservation key.");
assert.match(page, /function adoptExistingRequestKey\(result\)/,
  "The verification page must adopt the original request key.");
assert.match(page, /adoptExistingRequestKey\(result\);/,
  "Pending or duplicate responses must switch polling to the original request key.");
assert.match(page, /invoke\("status", \{\}, activeIdempotencyKey\)/,
  "Status polling must use the adopted original request key.");
assert.match(page, /function isTerminalVerificationRequest\(result\)/,
  "A previous request must be classified before reusing its idempotency key.");
assert.match(page, /status === "succeeded"/,
  "A confirmed successful request must allow a fresh request key for the same identity.");
assert.match(page, /status === "failed"/,
  "A definitively failed request must allow a fresh request key.");
assert.match(page, /if \(isTerminalVerificationRequest\(previous\)\)/,
  "The browser must rotate its key after any terminal request.");
assert.doesNotMatch(page, /This slip request needs EIS review/,
  "Manual reconciliation copy must not incorrectly label NIN Retrieval as a slip.");
assert.match(edge, /previous NIN Retrieval request received an uncertain provider response/,
  "An unresolved NIN Retrieval duplicate must explain why it is held.");
assert.match(migration, /status in \('processing','unknown'\)/,
  "Only unresolved requests should block a new paid submission.");

assert.match(extended, /rpc\("wallet_reserve_verification"/,
  "The extended Arewa Smart handler must use the shared duplicate-safe wallet reservation.");
assert.match(legacy, /rpc\("wallet_reserve_verification"/,
  "The legacy Arewa Smart handler must use the same duplicate-safe wallet reservation.");
assert.match(repeatRecovery, /candidate\.status in \('processing','unknown'\)/,
  "Active processing and uncertain requests must continue to block duplicate paid submissions.");
assert.match(repeatRecovery, /not exists \([\s\S]*wallet_verification_request_events[\s\S]*evidence\.old_status='succeeded'[\s\S]*evidence\.new_status='unknown'/,
  "Historical requests with an audited prior success must no longer block a fresh request.");
assert.match(repeatRecovery, /evidence\.request_id=candidate\.id/,
  "The historical-success exception must be scoped to the exact unresolved request.");


assert.match(extended, /nestedOutcome===\"failed\"\) return false/ ,
  "A nested explicit provider failure must override a top-level API success envelope.");
assert.match(extended, /p\?\.status===\"success\" \|\| p\?\.status===true \|\| p\?\.success===true/,
  "An accepted asynchronous provider envelope must remain accepted while its nested job status is pending.");
assert.match(extended, /function failed\(p:any\) \{ return classifyArewaStatus\(p\)\.outcome==="failed"/,
  "All Arewa identity endpoints must classify nested and top-level provider failures consistently.");
assert.match(legacy, /classifyArewaStatus\(payload\)\.outcome === "success"/,
  "Legacy NIN/BVN verification must use the same normalized provider success contract.");
assert.match(legacy, /classifyArewaStatus\(payload\)\.outcome === "failed"/,
  "Legacy NIN/BVN verification must use the same normalized provider failure contract.");
assert.match(statusHelper, /nested\?\.status \?\? payload\?\.status/,
  "Provider status normalization must prefer a nested operation status over an envelope status.");
assert.match(extended, /config\.kind==="nin_retrieval"[\s\S]*?resultData\.pdf_base64=generateEisNinSlipPdf\(resultData\)/,
  "NIN Phone Retrieval must create an EIS information PDF because Arewa's documented phone response is JSON identity data.");
assert.match(extended, /config\.kind==="nin_retrieval"[\s\S]*?nin_phone_response_unconfirmed/,
  "Uncertain NIN phone lookup responses must be labelled accurately, not as slip failures.");
assert.match(extended, /request_id:requestId,service_type:config\.kind,endpoint:config\.endpoint/,
  "Provider diagnostics must identify the affected EIS request and route without logging identity values.");


assert.match(extended, /definitiveProviderFailure=Boolean/ ,
  "A definitive explicit Arewa failure must refund consistently across NIN, BVN, retrieval and slip services.");
assert.match(extended, /normalizedSubmissionStatus\.outcome==="pending"/,
  "Synchronous services must not settle an accepted-but-pending provider response as a completed verification.");
assert.match(legacy, /const definitiveFailure = isNoMatchingVerificationRecord/ ,
  "Legacy NIN/BVN verification must identify definitive provider failures.");
assert.match(legacy, /providerResponse\.status < 500/ ,
  "Legacy NIN/BVN verification must refund definitive failures without treating transient 5xx responses as failures.");

console.log("Duplicate verification recovery and repeat-identity checks passed.");
