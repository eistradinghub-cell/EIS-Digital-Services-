import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const migration = read("supabase/migrations/20261230093022_link_duplicate_verification_request_status.sql");
const repeatRecovery = read("supabase/migrations/20261230151240_allow_repeat_after_confirmed_success.sql");
const unlimitedRepeat = read("supabase/migrations/20261230153105_allow_repeat_verification_requests.sql");
const extended = read("supabase/functions/arewasmart-identity-services/index.ts");
const edge = extended;
const legacy = read("supabase/functions/arewasmart-verification/index.ts");
const statusHelper = read("supabase/functions/_shared/arewasmart-status.ts");
const identityRegistry = read("supabase/functions/_shared/identity-service-registry.ts");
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
assert.match(page, /activeIdempotencyKey = crypto\.randomUUID\(\);/,
  "Every deliberate submission must receive a fresh idempotency key, including after an unresolved response.");
assert.match(page, /requests\[fingerprint\] = activeIdempotencyKey;/,
  "The latest deliberate request key must be persisted for status recovery.");
assert.doesNotMatch(page, /The previous request status could not be confirmed/,
  "An earlier uncertain request must not permanently block a new deliberate submission.");
assert.doesNotMatch(page, /This slip request needs EIS review/,
  "Manual reconciliation copy must not incorrectly label NIN Retrieval as a slip.");
assert.match(edge, /previous NIN Retrieval request received an uncertain provider response/,
  "An unresolved NIN Retrieval duplicate must explain why it is held.");
assert.match(migration, /status in \('processing','unknown'\)/,
  "Only unresolved requests should block a new paid submission.");

assert.match(identityRegistry, /"NIN Retrieval": \{[^\n]*code:"V105", endpoint:"\/nin\/phone\/v2", input:"phone_number", providerInput:"number", priceGroup:"verifications"/,
assert.match(extended, /const returnedNin=String\(d\.nin\|\|d\.NIN\|\|"\)\.replace\(\/\\D\/g,""\)/,
  "NIN Retrieval must validate the returned NIN digits before marking the lookup successful.");
assert.match(extended, /const phoneMismatch=Boolean\(returnedPhone\)[\s\S]*normalizePhone\(returnedPhone\)!==normalizePhone\(value\)/,
  "A returned phone number that differs from the submitted phone must never be released as a successful result.");
assert.match(extended, /verification_confirmed:config\.kind==="nin_retrieval" \? true : Boolean\(verificationPayload\)/,
  "A confirmed NIN phone V2 lookup must be recorded as verified, not false because it has no separate prerequisite call.");


  "NIN Retrieval must use the active documented V2 phone endpoint and its live V105 price code.");
assert.match(page, /This does not necessarily mean the number has no NIN record[\s\S]*If the provider has asked you to wait 24 hours/,
  "NIN phone lookup failures must not falsely claim the identity record is absent.");

assert.match(extended, /rpc\("wallet_reserve_verification"/,
  "The extended Arewa Smart handler must use the shared duplicate-safe wallet reservation.");
assert.match(legacy, /rpc\("wallet_reserve_verification"/,
  "The legacy Arewa Smart handler must use the same duplicate-safe wallet reservation.");
assert.match(repeatRecovery, /candidate\.status in \('processing','unknown'\)/,
  "The prior migration documents the old unresolved-request lock.");
assert.match(unlimitedRepeat, /Only the exact idempotency key above is deduplicated/,
  "The new reservation contract must preserve exact idempotency-key safety.");
assert.doesNotMatch(unlimitedRepeat, /duplicate_blocked|candidate\.status in \('processing','unknown'\)/,
  "No previous request with the same NIN/BVN fingerprint may block a fresh explicit submission.");
assert.match(unlimitedRepeat, /where user_id=p_user_id and idempotency_key=p_idempotency_key/,
  "The same HTTP request key must still return its original reservation and avoid double debit.");
assert.match(unlimitedRepeat, /from public\.wallet_accounts where user_id=p_user_id for update/,
  "Concurrent customer submissions must remain serialized by the wallet row lock.");
assert.match(page, /it will be charged separately, and the earlier request may still complete/,
  "The UI must explain the cost and uncertainty when a customer chooses to submit again.");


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


assert.match(page, /detail\?\.refunded === true\) return detail/,
  "The verification UI must preserve structured refunded provider failures instead of displaying raw HTTP errors.");
assert.match(page, /function verificationFailureMessage\(result\)/,
  "Definitive verification failures must use customer-safe, service-aware guidance.");
assert.match(page, /No NIN record was found for the phone number entered[\s\S]*wait 24 hours before trying again/,
  "NIN phone lookup misses must explain the linked-phone requirement, refund, and provider retry window.");
assert.match(page, /message\(verificationFailureMessage\(result\), "error"\)/,
  "Both immediate and polled failed requests must show the safe failure guidance.");

assert.match(extended, /definitiveProviderFailure=Boolean/ ,
  "A definitive explicit Arewa failure must refund consistently across NIN, BVN, retrieval and slip services.");
assert.match(extended, /normalizedSubmissionStatus\.outcome==="pending"/,
  "Synchronous services must not settle an accepted-but-pending provider response as a completed verification.");
assert.match(legacy, /const definitiveFailure = isNoMatchingVerificationRecord/ ,
  "Legacy NIN/BVN verification must identify definitive provider failures.");
assert.match(legacy, /providerResponse\.status < 500/ ,
  "Legacy NIN/BVN verification must refund definitive failures without treating transient 5xx responses as failures.");

console.log("Duplicate verification recovery and repeat-identity checks passed.");
