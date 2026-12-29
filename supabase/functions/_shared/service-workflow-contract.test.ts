import {
  APPLICATION_SERVICE_DEFINITIONS,
  EIS_SERVICE_WORKFLOW_MODULE_IDS,
  resolveEisServiceWorkflow
} from "./service-workflow-contract.ts";
import { VERIFICATION_SERVICE_CONTRACTS } from "./verification-service-contract.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("the production service inventory has 28 unique, explicitly classified IDs", () => {
  const ids = [
    ...VERIFICATION_SERVICE_CONTRACTS.map(service => service.serviceId),
    ...APPLICATION_SERVICE_DEFINITIONS.map(service => service.serviceId)
  ];
  assert(ids.length === 28, "Expected the audited 28-service inventory; got " + ids.length + ".");
  assert(new Set(ids).size === ids.length, "A service ID appears in more than one workflow.");
  assert(ids.every(id => resolveEisServiceWorkflow(id) !== null), "An audited service ID has no workflow.");
});

Deno.test("modification services remain in the independent customer application workflow", () => {
  const ids = [
    "0ce97c23-6c8e-4745-9928-be2cd61c32c3",
    "74e05f69-88c6-49cb-b83f-ac1a55a68957",
    "00993656-6ab2-482e-8998-947cbd54a44d",
    "4da25e95-2168-40b6-99a1-40fd82099b0b"
  ];
  for (const id of ids) {
    const resolved = resolveEisServiceWorkflow(id);
    assert(resolved?.workflow === "customer_application", "Modification service was routed into a provider workflow: " + id);
    assert(resolved.moduleId === "identity_modification", "Modification service module changed: " + id);
    assert(resolved.formMode === "schema_driven", "Modification form must remain schema-driven: " + id);
  }
});

Deno.test("Kegow and Parkway remain isolated in the legacy BVN user application workflow", () => {
  const ids = [
    "4f50c6ba-1730-4067-8d79-affc53f69050",
    "eb35ee73-f1b4-4530-9a1f-a16e8381a811"
  ];
  for (const id of ids) {
    const resolved = resolveEisServiceWorkflow(id);
    assert(resolved?.workflow === "customer_application", "BVN user service lost its application workflow: " + id);
    assert(resolved.moduleId === "bvn_user_onboarding", "BVN user service leaked into another module: " + id);
    assert(resolved.formMode === "legacy_bvn_user", "BVN user service form mode changed: " + id);
  }
});

Deno.test("unconfigured zero-price records cannot be mistaken for orderable provider services", () => {
  const ids = [
    "d673ad70-bb53-43ba-ae86-1647d977a30a",
    "a7289cb2-0a57-4488-934b-30a0328b13b0",
    "731eba3b-5d0f-4a4a-98b6-a205378c32fa"
  ];
  for (const id of ids) {
    const resolved = resolveEisServiceWorkflow(id);
    assert(resolved?.workflow === "unconfigured", "Placeholder service unexpectedly received an active workflow: " + id);
    assert(resolved.orderable === false, "Unconfigured service must not be orderable: " + id);
  }
});

Deno.test("all service workflow modules are explicit and unknown IDs never use a fallback", () => {
  assert(
    EIS_SERVICE_WORKFLOW_MODULE_IDS.join(",") === "nin,bvn,ipe,slip,cac,tin,identity_modification,bvn_user_onboarding,unconfigured",
    "Service workflow module inventory changed unexpectedly."
  );
  assert(resolveEisServiceWorkflow("unknown") === null, "Unknown ID unexpectedly resolved.");
  assert(resolveEisServiceWorkflow("BVN Name Mod.") === null, "A display name unexpectedly resolved without a stable ID.");
  assert(resolveEisServiceWorkflow("") === null, "Empty ID unexpectedly resolved.");
});
