import {
  AREWASMART_IDENTITY_SERVICES,
  AREWASMART_VERIFICATION_SERVICES,
  type IdentityServiceDefinition,
  type BasicVerificationServiceDefinition
} from "./identity-service-registry.ts";

export type VerificationProviderId = "arewasmart";
export interface IdentityProviderRoute { providerId: VerificationProviderId; catalogId: string; service: IdentityServiceDefinition; }
export interface BasicVerificationProviderRoute { providerId: VerificationProviderId; catalogId: string; service: BasicVerificationServiceDefinition; }

export const IDENTITY_PROVIDER_ROUTES: readonly IdentityProviderRoute[] = Object.freeze(
  Object.values(AREWASMART_IDENTITY_SERVICES).map(service => Object.freeze({ providerId: "arewasmart" as const, catalogId: service.catalogId, service }))
);
export const BASIC_VERIFICATION_PROVIDER_ROUTES: readonly BasicVerificationProviderRoute[] = Object.freeze(
  Object.values(AREWASMART_VERIFICATION_SERVICES)
    .filter((service): service is BasicVerificationServiceDefinition & { catalogId: string } => Boolean(service.catalogId))
    .map(service => Object.freeze({ providerId: "arewasmart" as const, catalogId: service.catalogId, service }))
);
const identityRoutesById = new Map(IDENTITY_PROVIDER_ROUTES.map(route => [route.catalogId, route]));
const basicRoutesById = new Map(BASIC_VERIFICATION_PROVIDER_ROUTES.map(route => [route.catalogId, route]));
// Legacy aliases are considered only when the record has no service ID.
const legacyIdentityAliases = new Map(Object.entries(AREWASMART_IDENTITY_SERVICES).map(([name, service]) => [
  name, IDENTITY_PROVIDER_ROUTES.find(route => route.catalogId === service.catalogId)!
]));
const legacyBasicAliases = new Map(Object.entries(AREWASMART_VERIFICATION_SERVICES).map(([name, service]) => [
  name, service.catalogId ? basicRoutesById.get(service.catalogId)! :
    Object.freeze({ providerId: "arewasmart" as const, catalogId: "", service })
]));

export function resolveIdentityProviderRoute(serviceId: unknown, legacyName?: unknown): IdentityProviderRoute | null {
  const id = String(serviceId ?? "").trim();
  if (id) return identityRoutesById.get(id) ?? null;
  return legacyIdentityAliases.get(String(legacyName ?? "").trim()) ?? null;
}
export function resolveBasicVerificationProviderRoute(serviceId: unknown, legacyName?: unknown): BasicVerificationProviderRoute | null {
  const id = String(serviceId ?? "").trim();
  if (id) return basicRoutesById.get(id) ?? null;
  return legacyBasicAliases.get(String(legacyName ?? "").trim()) ?? null;
}
