import { createArewaSmartAdapter } from "./arewasmart-adapter.ts";

export type VerificationProviderId = "arewasmart";

export interface ProviderRequestOptions { method?: string; body?: unknown; timeoutMs?: number; }
export interface ProviderResponse { response: Response; payload: any; }
/** Provider-neutral transport contract; implementations may wrap any upstream API. */
export interface VerificationProviderAdapter {
  requestJson(path: string, request?: ProviderRequestOptions): Promise<ProviderResponse>;
  requestSlip(path: string, body: unknown, timeoutMs?: number): Promise<ProviderResponse>;
}

export interface VerificationProviderCredentials {
  baseUrl: string;
  token: string;
}

export type VerificationProviderAdapterFactory = (
  credentials: VerificationProviderCredentials
) => VerificationProviderAdapter;

export const PROVIDER_ADAPTER_FACTORIES: Readonly<Record<string, VerificationProviderAdapterFactory>> = Object.freeze({
  arewasmart: ({ baseUrl, token }) => createArewaSmartAdapter({ baseUrl, token })
});

/**
 * Resolves transport adapters by immutable provider ID.
 * It deliberately does not infer a provider from a service label or silently
 * fall back when a provider key is unknown.
 */
export function createVerificationProviderDispatcher(
  factories: Readonly<Record<string, VerificationProviderAdapterFactory>> = PROVIDER_ADAPTER_FACTORIES
) {
  return Object.freeze({
    resolve(providerId: unknown, credentials: VerificationProviderCredentials): VerificationProviderAdapter {
      const id = String(providerId ?? "").trim().toLowerCase();
      if (!id) throw new Error("VERIFICATION_PROVIDER_ID_REQUIRED");
      const factory = factories[id];
      if (typeof factory !== "function") throw new Error("UNSUPPORTED_VERIFICATION_PROVIDER");
      if (!credentials?.baseUrl?.trim() || !credentials?.token?.trim()) {
        throw new Error("VERIFICATION_PROVIDER_CREDENTIALS_REQUIRED");
      }
      return factory(credentials);
    }
  });
}
