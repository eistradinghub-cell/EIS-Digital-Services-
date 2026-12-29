import { resolveVerificationProviderCredentials } from "./verification-provider-config.ts";
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function env(values: Record<string, string>) { return { get: (name: string) => values[name] }; }
Deno.test("Arewa Smart credentials retain existing API URL default and token key", () => {
 const value=resolveVerificationProviderCredentials("arewasmart",env({AREWASMART_API_TOKEN:"test-only-token"}));
 assert(value.providerId==="arewasmart","Provider ID was not normalized.");
 assert(value.baseUrl==="https://api.arewasmart.com.ng/api/v1","Existing API URL default changed.");
 assert(value.token==="test-only-token","Configured token was not read.");
});
Deno.test("base URL can be overridden without changing token variable", () => {
 const value=resolveVerificationProviderCredentials("arewasmart",env({AREWASMART_API_TOKEN:"test-only-token",AREWASMART_API_BASE_URL:"https://staging.example/api/v1/"}));
 assert(value.baseUrl==="https://staging.example/api/v1","Configured base URL was not normalized.");
});
Deno.test("unknown providers and missing tokens fail closed without exposing secrets", () => {
 let unknown="",missing="";
 try{resolveVerificationProviderCredentials("unknown",env({}));}catch(e){unknown=e instanceof Error?e.message:"";}
 try{resolveVerificationProviderCredentials("arewasmart",env({}));}catch(e){missing=e instanceof Error?e.message:"";}
 assert(unknown==="UNSUPPORTED_VERIFICATION_PROVIDER","Unknown provider did not fail closed.");
 assert(missing==="VERIFICATION_PROVIDER_CREDENTIALS_REQUIRED","Missing token did not fail closed.");
 assert(!unknown.includes("test-only-token")&&!missing.includes("test-only-token"),"Secret leaked into error.");
});
Deno.test("invalid, non-HTTPS and credential-bearing base URLs are rejected", () => {
 for(const baseUrl of ["not-a-url","http://provider.example/api","https://user:pass@provider.example/api"]){
  let message="";
  try{resolveVerificationProviderCredentials("arewasmart",env({AREWASMART_API_TOKEN:"test-only-token",AREWASMART_API_BASE_URL:baseUrl}));}catch(e){message=e instanceof Error?e.message:"";}
  assert(message==="VERIFICATION_PROVIDER_BASE_URL_INVALID","Unsafe base URL was accepted.");
 }
});
