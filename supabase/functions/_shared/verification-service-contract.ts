import {
  AREWASMART_IDENTITY_SERVICES,
  AREWASMART_VERIFICATION_SERVICES,
  type IdentityServiceDefinition,
  type BasicVerificationServiceDefinition
} from "./identity-service-registry.ts";
import {
  IDENTITY_PROVIDER_ROUTES,
  BASIC_VERIFICATION_PROVIDER_ROUTES
} from "./verification-provider-registry.ts";

export type VerificationHandler = "extended" | "basic";
export type VerificationCompletion = "synchronous" | "asynchronous";
export type VerificationResultKind = "identity" | "document";

export interface VerificationServiceContract {
  /** Immutable public.services.id. Never resolve an ID-backed request by name. */
  serviceId: string;
  providerId: string;
  handler: VerificationHandler;
  serviceType: string;
  providerCode: string;
  endpoint: string;
  inputField: string;
  providerInputField: string;
  completion: VerificationCompletion;
  resultKind: VerificationResultKind;
  statusEndpoint?: string;
  statusQuery?: string;
  priceGroup?: string;
}

function fromExtended(
  service: IdentityServiceDefinition,
  providerId: string
): VerificationServiceContract {
  return Object.freeze({
    serviceId: service.catalogId,
    providerId,
    handler: "extended",
    serviceType: service.kind,
    providerCode: service.code,
    endpoint: service.endpoint,
    inputField: service.input,
    providerInputField: service.providerInput,
    completion: service.async ? "asynchronous" : "synchronous",
    resultKind: service.slip ? "document" : "identity",
    ...(service.statusEndpoint ? { statusEndpoint: service.statusEndpoint } : {}),
    ...(service.statusQuery ? { statusQuery: service.statusQuery } : {}),
    ...(service.priceGroup ? { priceGroup: service.priceGroup } : {})
  });
}

function fromBasic(
  service: BasicVerificationServiceDefinition,
  providerId: string
): VerificationServiceContract {
  if (!service.catalogId) {
    throw new Error("A legacy alias cannot be registered as an ID-backed service.");
  }
  return Object.freeze({
    serviceId: service.catalogId,
    providerId,
    handler: "basic",
    serviceType: service.type,
    providerCode: service.code,
    endpoint: service.endpoint,
    inputField: service.field,
    providerInputField: service.field,
    completion: "synchronous",
    resultKind: "identity"
  });
}

/**
 * Stable ID-first contract for all currently configured verification services.
 *
 * The two BVN Basic/Advanced IDs intentionally exist in both historical
 * registries. The customer-facing catalogue routes those IDs through the
 * extended handler, so that handler wins in this unified contract. The basic
 * handler remains available through its existing endpoint for compatibility;
 * this module does not change either deployed handler.
 */
const byId = new Map<string, VerificationServiceContract>();

for (const route of IDENTITY_PROVIDER_ROUTES) {
  byId.set(route.catalogId, fromExtended(route.service, route.providerId));
}

for (const route of BASIC_VERIFICATION_PROVIDER_ROUTES) {
  if (!byId.has(route.catalogId)) {
    byId.set(route.catalogId, fromBasic(route.service, route.providerId));
  }
}

export const VERIFICATION_SERVICE_CONTRACTS: readonly VerificationServiceContract[] =
  Object.freeze([...byId.values()]);

const contractsById: ReadonlyMap<string, VerificationServiceContract> = byId;

export function resolveVerificationServiceContract(
  serviceId: unknown
): VerificationServiceContract | null {
  const id = String(serviceId ?? "").trim();
  return id ? contractsById.get(id) ?? null : null;
}

/** Name-only compatibility is deliberately separate from ID-based routing. */
export function resolveLegacyBasicVerificationAlias(name: unknown): VerificationServiceContract | null {
  const key = String(name ?? "").trim();
  if (!key) return null;
  const entry = Object.entries(AREWASMART_VERIFICATION_SERVICES).find(
    ([label, service]) => label === key && service.catalogId === null
  );
  if (!entry) return null;
  const service = entry[1];
  return Object.freeze({
    serviceId: "",
    providerId: "arewasmart",
    handler: "basic",
    serviceType: service.type,
    providerCode: service.code,
    endpoint: service.endpoint,
    inputField: service.field,
    providerInputField: service.field,
    completion: "synchronous",
    resultKind: "identity"
  });
}

/** Compile-time guard: the legacy registries remain the source of truth. */
export type _IdentityRegistryContractSource = typeof AREWASMART_IDENTITY_SERVICES;
