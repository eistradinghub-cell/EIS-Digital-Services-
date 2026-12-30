import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const migration = read("supabase/migrations/20261230093022_link_duplicate_verification_request_status.sql");
const repeatRecovery = read("supabase/migrations/20261230132000_allow_repeat_after_confirmed_success.sql");
const extended = read("supabase/functions/arewasmart-identity-services/index.ts");
const edge = extended;
const legacy = read("supabase/functions/arewasmart-verification/index.ts");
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

console.log("Duplicate verification recovery and repeat-identity checks passed.");
