import assert from "node:assert/strict";
import { getIdentityVerificationCatalog } from "../js/features/identity-verification/service-catalog.js";

const expected = {
  nin: [
    "3c351550-a268-4b52-9d35-bfc681cf8cd9",
    "195fa9f1-3e67-4f8c-875d-26087723e9b3",
    "12abf8e3-c7c7-4793-a628-1e5072bb4218",
    "44b772c9-8d98-445b-a04f-1fc2608570db",
    "66b96fa6-b12f-4f83-a996-2ab24c0322e6",
    "203fa5cb-e2cb-48c6-ac98-3f54f660d77e",
    "4af0ea4d-8832-401f-8ce5-892207e4c54f"
  ],
  bvn: [
    "9eab09bd-d4ac-4021-897d-9b32891fba9b",
    "103d8f3f-c7f3-46a4-b6c9-605f230d497f",
    "6af8f90d-b8aa-4129-ba31-b55bcf7b1fa0",
    "fc48016f-acdd-416f-929b-17159355b1f7",
    "f63a3ca3-0bed-4cf9-8fd3-e3486ec91655"
  ],
  cac: ["c014a6f2-3612-40fd-86eb-b0ddf6dfe6c9"],
  tin: [
    "aa06c2fd-eb8b-4b4a-81e3-4d8de8c90653",
    "43c54975-3287-46a6-923b-8bd6813a946b"
  ]
};

const allIds = [];
for (const [type, ids] of Object.entries(expected)) {
  const services = getIdentityVerificationCatalog(type);
  assert.equal(services.length, ids.length, type + " service count changed");
  assert.deepEqual(services.map((service) => service.catalogId), ids, type + " service order/IDs changed");
  for (const service of services) {
    allIds.push(service.catalogId);
    assert.ok(service.name && service.name.trim(), type + " service name missing");
    assert.equal(service.handler, "extended", service.name + " handler changed");
    assert.ok(service.inputField && service.label, service.name + " input definition missing");
    assert.ok(Number.isInteger(service.maxLength) && service.maxLength > 0, service.name + " maxLength invalid");
    assert.doesNotThrow(() => new RegExp(service.pattern), service.name + " pattern invalid");
    assert.ok(Object.isFrozen(service), service.name + " definition must be immutable");
  }
  assert.ok(Object.isFrozen(services), type + " catalogue must be immutable");
}
assert.equal(allIds.length, 15);
assert.equal(new Set(allIds).size, allIds.length, "Duplicate service ID across categories");
assert.deepEqual(getIdentityVerificationCatalog("unknown"), getIdentityVerificationCatalog("nin"));
console.log("Identity verification UI catalog: 15 services across 4 categories passed.");
