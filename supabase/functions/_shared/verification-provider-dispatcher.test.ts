import {
  createVerificationProviderDispatcher,
  type VerificationProviderAdapterFactory
} from "./verification-provider-dispatcher.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("dispatcher resolves the configured provider by immutable provider ID", () => {
  let receivedBaseUrl = "";
  let receivedToken = "";
  const fakeAdapter = {
    requestJson: async () => ({ response: new Response(null, { status: 200 }), payload: { status: "success" } }),
    requestSlip: async () => ({ response: new Response(null, { status: 200 }), payload: { status: "success" } })
  };
  const factories: Record<string, VerificationProviderAdapterFactory> = {
    arewasmart: credentials => { receivedBaseUrl = credentials.baseUrl; receivedToken = credentials.token; return fakeAdapter; }
  };
  const adapter = createVerificationProviderDispatcher(factories).resolve("arewasmart", {
    baseUrl: "https://provider.example/api/v1",
    token: "private-test-token"
  });
  assert(adapter === fakeAdapter, "Dispatcher did not return the configured adapter.");
  assert(receivedBaseUrl === "https://provider.example/api/v1", "Base URL was not passed to the provider factory.");
  assert(receivedToken === "private-test-token", "Provider token was not passed to the provider factory.");
});

Deno.test("unknown provider IDs are rejected without falling back to Arewa Smart", () => {
  const dispatcher = createVerificationProviderDispatcher({
    arewasmart: () => ({
      requestJson: async () => ({ response: new Response(null), payload: null }),
      requestSlip: async () => ({ response: new Response(null), payload: null })
    })
  });
  let rejected = false;
  try {
    dispatcher.resolve("not-configured-provider", {
      baseUrl: "https://provider.example",
      token: "test-token"
    });
  } catch (error) {
    rejected = error instanceof Error && error.message === "UNSUPPORTED_VERIFICATION_PROVIDER";
  }
  assert(rejected, "Unknown provider ID was not rejected explicitly.");
});

Deno.test("missing provider IDs and credentials fail closed", () => {
  const dispatcher = createVerificationProviderDispatcher();
  let missingId = false;
  let missingCredentials = false;
  try { dispatcher.resolve("", { baseUrl: "https://provider.example", token: "test" }); }
  catch (error) { missingId = error instanceof Error && error.message === "VERIFICATION_PROVIDER_ID_REQUIRED"; }
  try { dispatcher.resolve("arewasmart", { baseUrl: "", token: "" }); }
  catch (error) { missingCredentials = error instanceof Error && error.message === "VERIFICATION_PROVIDER_CREDENTIALS_REQUIRED"; }
  assert(missingId, "Missing provider ID did not fail closed.");
  assert(missingCredentials, "Missing provider credentials did not fail closed.");
});

Deno.test("the production Arewa Smart adapter is registered without performing a network request", () => {
  const adapter = createVerificationProviderDispatcher().resolve("arewasmart", {
    baseUrl: "https://api.arewasmart.com.ng/api/v1",
    token: "test-only-token"
  });
  assert(typeof adapter.requestJson === "function", "Arewa Smart JSON transport is missing.");
  assert(typeof adapter.requestSlip === "function", "Arewa Smart slip/PDF transport is missing.");
});
