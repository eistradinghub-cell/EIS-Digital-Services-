import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const migration = read("supabase/migrations/20261230093022_link_duplicate_verification_request_status.sql");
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

console.log("Duplicate verification recovery and repeat-identity checks passed.");
