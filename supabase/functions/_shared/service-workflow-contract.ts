import {
  VERIFICATION_SERVICE_MODULES,
  resolveVerificationServiceModule,
  type VerificationModuleId
} from "./verification-service-modules.ts";

export type ApplicationServiceModuleId =
  | "identity_modification"
  | "bvn_user_onboarding"
  | "unconfigured";

export interface ApplicationServiceDefinition {
  readonly serviceId: string;
  readonly moduleId: ApplicationServiceModuleId;
  readonly workflow: "customer_application" | "unconfigured";
  readonly formMode: "schema_driven" | "legacy_bvn_user" | "none";
  readonly paymentMode: "paystack_application" | "none";
  readonly orderable: boolean;
}

/**
 * Stable IDs for services that intentionally do not use the identity-provider
 * verification pipeline. These use the existing customer application flow.
 *
 * The three zero-price/empty-schema records are registered as unconfigured,
 * not guessed into a provider route. Revisit only after their form and API
 * contract have been verified.
 */
export const APPLICATION_SERVICE_DEFINITIONS: readonly ApplicationServiceDefinition[] =
  Object.freeze([
    { serviceId: "0ce97c23-6c8e-4745-9928-be2cd61c32c3", moduleId: "identity_modification", workflow: "customer_application", formMode: "schema_driven", paymentMode: "paystack_application", orderable: true },
    { serviceId: "74e05f69-88c6-49cb-b83f-ac1a55a68957", moduleId: "identity_modification", workflow: "customer_application", formMode: "schema_driven", paymentMode: "paystack_application", orderable: true },
    { serviceId: "00993656-6ab2-482e-8998-947cbd54a44d", moduleId: "identity_modification", workflow: "customer_application", formMode: "schema_driven", paymentMode: "paystack_application", orderable: true },
    { serviceId: "4da25e95-2168-40b6-99a1-40fd82099b0b", moduleId: "identity_modification", workflow: "customer_application", formMode: "schema_driven", paymentMode: "paystack_application", orderable: true },
    { serviceId: "4f50c6ba-1730-4067-8d79-affc53f69050", moduleId: "bvn_user_onboarding", workflow: "customer_application", formMode: "legacy_bvn_user", paymentMode: "paystack_application", orderable: true },
    { serviceId: "eb35ee73-f1b4-4530-9a1f-a16e8381a811", moduleId: "bvn_user_onboarding", workflow: "customer_application", formMode: "legacy_bvn_user", paymentMode: "paystack_application", orderable: true },
    { serviceId: "d673ad70-bb53-43ba-ae86-1647d977a30a", moduleId: "unconfigured", workflow: "unconfigured", formMode: "none", paymentMode: "none", orderable: false },
    { serviceId: "a7289cb2-0a57-4488-934b-30a0328b13b0", moduleId: "unconfigured", workflow: "unconfigured", formMode: "none", paymentMode: "none", orderable: false },
    { serviceId: "731eba3b-5d0f-4a4a-98b6-a205378c32fa", moduleId: "unconfigured", workflow: "unconfigured", formMode: "none", paymentMode: "none", orderable: false }
  ].map(definition => Object.freeze(definition)));

const applicationServicesById = new Map(
  APPLICATION_SERVICE_DEFINITIONS.map(definition => [definition.serviceId, definition] as const)
);

export type ResolvedEisServiceWorkflow =
  | {
      readonly workflow: "provider_verification";
      readonly moduleId: VerificationModuleId;
      readonly serviceId: string;
    }
  | {
      readonly workflow: "customer_application";
      readonly moduleId: Exclude<ApplicationServiceModuleId, "unconfigured">;
      readonly serviceId: string;
      readonly formMode: "schema_driven" | "legacy_bvn_user";
      readonly paymentMode: "paystack_application";
      readonly orderable: true;
    }
  | {
      readonly workflow: "unconfigured";
      readonly moduleId: "unconfigured";
      readonly serviceId: string;
      readonly formMode: "none";
      readonly paymentMode: "none";
      readonly orderable: false;
    };

/**
 * Resolves a public.services.id to one explicit workflow. Unknown IDs never
 * fall back to display names or a default provider/application handler.
 */
export function resolveEisServiceWorkflow(serviceId: unknown): ResolvedEisServiceWorkflow | null {
  const id = String(serviceId ?? "").trim();
  if (!id) return null;

  const verification = resolveVerificationServiceModule(id);
  if (verification) {
    return Object.freeze({
      workflow: "provider_verification",
      moduleId: verification.module.moduleId,
      serviceId: id
    });
  }

  const application = applicationServicesById.get(id);
  if (!application) return null;

  if (application.workflow === "unconfigured") {
    return Object.freeze({
      workflow: "unconfigured",
      moduleId: "unconfigured",
      serviceId: id,
      formMode: "none",
      paymentMode: "none",
      orderable: false
    });
  }

  return Object.freeze({
    workflow: "customer_application",
    moduleId: application.moduleId as Exclude<ApplicationServiceModuleId, "unconfigured">,
    serviceId: id,
    formMode: application.formMode as "schema_driven" | "legacy_bvn_user",
    paymentMode: "paystack_application",
    orderable: true
  });
}

export const EIS_SERVICE_WORKFLOW_MODULE_IDS = Object.freeze([
  ...VERIFICATION_SERVICE_MODULES.map(module => module.moduleId),
  "identity_modification",
  "bvn_user_onboarding",
  "unconfigured"
] as const);
