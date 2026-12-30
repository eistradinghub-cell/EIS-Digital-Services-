import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "./verify.js";

const reference = "EIS-" + "a".repeat(32);
const user = { id: "customer-user-id", email: "customer@example.com" };
const serviceRoleKey = "service-role-test-only";
const paystackKey = "sk_test_only";

function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

async function invoke({ paymentStatuses = ["pending"], patchRows = [{ status: "successful" }] } = {}) {
  const calls = [];
  const originalFetch = globalThis.fetch;
  let paymentReadCount = 0;

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method || "GET";
    calls.push({ url, method, body: init.body });

    if (url.endsWith("/auth/v1/user")) return response(user);

    if (url.includes("/rest/v1/payments?") && method === "PATCH") {
      return response(patchRows);
    }

    if (url.includes("/rest/v1/payments?")) {
      const status = paymentStatuses[Math.min(paymentReadCount, paymentStatuses.length - 1)];
      paymentReadCount++;
      return response(status ? [{
        reference,
        user_id: user.id,
        service_id: "service-123",
        service_name: "Test service",
        amount: 50,
        status
      }] : []);
    }

    if (url.includes("/transaction/verify/")) {
      return response({
        status: true,
        data: {
          id: 123456,
          reference,
          status: "success",
          currency: "NGN",
          amount: 5000,
          customer: { email: user.email }
        }
      });
    }

    throw new Error("Unexpected fetch: " + url);
  };

  try {
    const request = new Request("https://example.test/api/paystack/verify", {
      method: "POST",
      headers: {
        Authorization: "Bearer customer-session-token",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ reference })
    });
    const result = await onRequestPost({
      request,
      env: {
        SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
        PAYSTACK_SECRET_KEY: paystackKey
      }
    });
    return { status: result.status, body: await result.json(), calls };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("returns verified payment after the pending-only update succeeds", async () => {
  const result = await invoke();

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    success: true,
    verified: true,
    reference,
    service_id: "service-123",
    service_name: "Test service",
    amount: 50
  });
  assert.equal(result.calls.filter(call => call.method === "PATCH").length, 1);
  assert.equal(result.calls.filter(call => call.url.includes("/rest/v1/payments?") && call.method !== "PATCH").length, 1);
});

test("treats a webhook-winning concurrent confirmation as successful", async () => {
  const result = await invoke({
    paymentStatuses: ["pending", "successful"],
    patchRows: []
  });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    success: true,
    verified: true,
    reference,
    service_id: "service-123",
    service_name: "Test service",
    amount: 50
  });
  assert.equal(result.calls.filter(call => call.method === "PATCH").length, 1);
  assert.equal(result.calls.filter(call => call.url.includes("/rest/v1/payments?") && call.method !== "PATCH").length, 2);
});

test("does not restore a payment that another request has already consumed", async () => {
  const result = await invoke({
    paymentStatuses: ["pending", "used"],
    patchRows: []
  });

  assert.equal(result.status, 409);
  assert.deepEqual(result.body, { error: "This payment has already been used." });
});

test("does not claim success when the pending update loses a race to a failed state", async () => {
  const result = await invoke({
    paymentStatuses: ["pending", "failed"],
    patchRows: []
  });

  assert.equal(result.status, 400);
  assert.deepEqual(result.body, { error: "This payment was unsuccessful." });
});

test("keeps the retryable conflict when the payment remains pending", async () => {
  const result = await invoke({
    paymentStatuses: ["pending", "pending"],
    patchRows: []
  });

  assert.equal(result.status, 409);
  assert.deepEqual(result.body, {
    error: "Payment status changed. Please verify again."
  });
});
