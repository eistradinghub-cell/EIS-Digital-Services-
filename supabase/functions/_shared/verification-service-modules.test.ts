import {
  VERIFICATION_SERVICE_MODULES,
  resolveVerificationServiceModule,
  listVerificationModuleServices
} from "./verification-service-modules.ts";
import { VERIFICATION_SERVICE_CONTRACTS } from "./verification-service-contract.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("every stable service ID belongs to exactly one independent module", () => {
  const allIds = VERIFICATION_SERVICE_MODULES.flatMap(module => [...module.serviceIds]);
  assert(allIds.length === VERIFICATION_SERVICE_CONTRACTS.length, "Module assignment count does not match service contract count.");
  assert(new Set(allIds).size === allIds.length, "A service ID was assigned to more than one module.");
  assert(VERIFICATION_SERVICE_CONTRACTS.every(service => allIds.includes(service.serviceId)), "A service was left without a module.");
});

Deno.test("all six domain modules are registered and expose isolated service lists", () => {
  const ids = VERIFICATION_SERVICE_MODULES.map(module => module.moduleId);
  assert(ids.join(",") === "nin,bvn,ipe,slip,cac,tin", "Module registration order or coverage changed.");
  for (const module of VERIFICATION_SERVICE_MODULES) {
    const services = listVerificationModuleServices(module.moduleId);
    assert(services.length === module.serviceCount, "Module service count mismatch: " + module.moduleId);
    assert(services.every(service => module.serviceIds.includes(service.serviceId)), "Module leaked a service from another domain.");
  }
});

Deno.test("NIN and BVN identities stay isolated from IPE, slips, CAC and TIN", () => {
  const cases = [
    ["865a1e1d-410c-4e6a-92f5-2b6cb2936bf5", "nin"],
    ["31402b31-c780-41d0-8d6e-f7c7c596dcc7", "bvn"],
    ["203fa5cb-e2cb-48c6-ac98-3f54f660d77e", "ipe"],
    ["195fa9f1-3e67-4f8c-875d-26087723e9b3", "slip"],
    ["c014a6f2-3612-40fd-86eb-b0ddf6dfe6c9", "cac"],
    ["aa06c2fd-eb8b-4b4a-81e3-4d8de8c90653", "tin"]
  ] as const;
  for (const [serviceId, expectedModule] of cases) {
    const resolved = resolveVerificationServiceModule(serviceId);
    if (!resolved || resolved.module.moduleId !== expectedModule) {
      throw new Error("Wrong domain module for " + serviceId);
    }
    assert(resolved.service.serviceId === serviceId, "Resolved service ID changed.");
  }
});

Deno.test("unknown IDs do not fall back to a service label", () => {
  assert(resolveVerificationServiceModule("unknown") === null, "Unknown service ID unexpectedly resolved.");
  assert(resolveVerificationServiceModule("") === null, "Empty service ID unexpectedly resolved.");
});
