export interface VerificationProviderEnvironment { get(name: string): string | undefined; }
export interface VerificationProviderRuntimeConfig { baseUrlEnv: string; tokenEnv: string; defaultBaseUrl: string; }
export interface ResolvedVerificationProviderCredentials { providerId: string; baseUrl: string; token: string; }
export const VERIFICATION_PROVIDER_CONFIGS: Readonly<Record<string, VerificationProviderRuntimeConfig>> = Object.freeze({
  arewasmart: Object.freeze({
    baseUrlEnv: "AREWASMART_API_BASE_URL",
    tokenEnv: "AREWASMART_API_TOKEN",
    defaultBaseUrl: "https://api.arewasmart.com.ng/api/v1"
  })
});
export function resolveVerificationProviderCredentials(providerId: unknown, environment: VerificationProviderEnvironment): ResolvedVerificationProviderCredentials {
  const id = String(providerId ?? "").trim().toLowerCase();
  if (!id) throw new Error("VERIFICATION_PROVIDER_ID_REQUIRED");
  const config = VERIFICATION_PROVIDER_CONFIGS[id];
  if (!config) throw new Error("UNSUPPORTED_VERIFICATION_PROVIDER");
  const token = String(environment.get(config.tokenEnv) ?? "").trim();
  const configuredBaseUrl = String(environment.get(config.baseUrlEnv) ?? "").trim();
  const baseUrl = (configuredBaseUrl || config.defaultBaseUrl).replace(/\\/+$/, "");
  if (!token) throw new Error("VERIFICATION_PROVIDER_CREDENTIALS_REQUIRED");
  let parsed: URL;
  try { parsed = new URL(baseUrl); } catch { throw new Error("VERIFICATION_PROVIDER_BASE_URL_INVALID"); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error("VERIFICATION_PROVIDER_BASE_URL_INVALID");
  }
  return Object.freeze({ providerId: id, baseUrl, token });
}
