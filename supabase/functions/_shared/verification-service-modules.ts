import {
  VERIFICATION_SERVICE_CONTRACTS,
  resolveVerificationServiceContract,
  type VerificationServiceContract
} from "./verification-service-contract.ts";

export type VerificationModuleId = "nin" | "bvn" | "ipe" | "slip" | "cac" | "tin";

export interface VerificationServiceModule {
  readonly moduleId: VerificationModuleId;
  readonly serviceIds: readonly string[];
  readonly serviceTypes: readonly string[];
  readonly serviceCount: number;
}

function classifyService(service: VerificationServiceContract): VerificationModuleId {
  const type = service.serviceType.toLowerCase();
  if (type === "nin_ipe") return "ipe";
  if (type.endsWith("_slip")) return "slip";
  if (type === "cac") return "cac";
  if (type === "tin" || type === "tin_corporate") return "tin";
  if (type === "bvn" || type.startsWith("bvn_")) return "bvn";
  if (type === "nin" || type.startsWith("nin_")) return "nin";
  throw new Error("VERIFICATION_SERVICE_MODULE_UNASSIGNED:" + service.serviceType);
}

const moduleOrder: readonly VerificationModuleId[] = Object.freeze([
  "nin", "bvn", "ipe", "slip", "cac", "tin"
]);

const grouped = new Map<VerificationModuleId, VerificationServiceContract[]>();
for (const moduleId of moduleOrder) grouped.set(moduleId, []);

for (const service of VERIFICATION_SERVICE_CONTRACTS) {
  const moduleId = classifyService(service);
  const bucket = grouped.get(moduleId);
  if (!bucket) throw new Error("VERIFICATION_MODULE_NOT_REGISTERED:" + moduleId);
  bucket.push(service);
}

export const VERIFICATION_SERVICE_MODULES: readonly VerificationServiceModule[] =
  Object.freeze(moduleOrder.map(moduleId => {
    const services = grouped.get(moduleId) ?? [];
    return Object.freeze({
      moduleId,
      serviceIds: Object.freeze(services.map(service => service.serviceId)),
      serviceTypes: Object.freeze([...new Set(services.map(service => service.serviceType))]),
      serviceCount: services.length
    });
  }));

const modulesById = new Map<VerificationModuleId, VerificationServiceModule>(
  VERIFICATION_SERVICE_MODULES.map(module => [module.moduleId, module] as const)
);

export interface ResolvedVerificationModule {
  readonly module: VerificationServiceModule;
  readonly service: VerificationServiceContract;
}

/**
 * Resolves an immutable database service ID to its isolated domain module.
 * Unknown IDs are rejected; labels and provider names are never used as fallback.
 */
export function resolveVerificationServiceModule(
  serviceId: unknown
): ResolvedVerificationModule | null {
  const service = resolveVerificationServiceContract(serviceId);
  if (!service) return null;
  const moduleId = classifyService(service);
  const module = modulesById.get(moduleId);
  return module ? Object.freeze({ module, service }) : null;
}

export function listVerificationModuleServices(
  moduleId: VerificationModuleId
): readonly VerificationServiceContract[] {
  const module = modulesById.get(moduleId);
  if (!module) return Object.freeze([]);
  const ids = new Set(module.serviceIds);
  return Object.freeze(VERIFICATION_SERVICE_CONTRACTS.filter(service => ids.has(service.serviceId)));
}
