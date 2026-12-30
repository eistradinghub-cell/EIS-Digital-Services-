import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const migration = read("supabase/migrations/20261230093022_link_duplicate_verification_request_status.sql");
const extended = read("supabase/functions/arewasmart-identity-services/index.ts");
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

console.log("Duplicate verification recovery reference checks passed.");
