import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { onRequestPost } from "./webhook.js";

const secretKey = "sk_test_webhook_handler";
const reference = "EIS-" + "a".repeat(32);
const userId = "test-user-id";

function signedRequest(payload) {
  const body = JSON.stringify(payload);
  const signature = createHmac("sha512", secretKey).update(body).digest("hex");
  return new Request("https://example.test/api/paystack/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Paystack-Signature": signature },
    body
  });
}

function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

async function invoke({ payload, fetchImpl }) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    const request = signedRequest(payload);
    const result = await onRequestPost({
      request,
      env: {
        PAYSTACK_SECRET_KEY: secretKey,
        SUPABASE_SERVICE_ROLE_KEY: "service-role-test-only",
        CF_PAGES_BRANCH: "main"
      }
    });
    return { status: result.status, body: await result.json() };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function successPayload(overrides = {}) {
  return {
    event: "charge.success",
    data: {
      id: 98765,
      reference,
      status: "success",
      currency: "NGN",
      amount: 5000,
      ...overrides
    }
  };
}

function standardFetch({ paymentStatus = "pending", amount = 50, paidEmail = "customer@example.com", onPatch }) {
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method || "GET", body: init.body });
    if (url.includes("/rest/v1/payments?") && init.method === "PATCH") {
      onPatch?.(JSON.parse(init.body));
      return response([{ reference, status: "successful" }]);
    }
    if (url.includes("/rest/v1/payments?")) {
      return response([{ reference, user_id: userId, amount, status: paymentStatus }]);
    }
    if (url.includes("/transaction/verify/")) {
      return response({
        status: true,
        data: {
          id: 98765,
          reference,
          status: "success",
          currency: "NGN",
          amount: 5000,
          customer: { email: paidEmail }
        }
      });
    }
    if (url.includes("/rest/v1/profiles?")) {
      return response([{ email: "customer@example.com" }]);
    }
    throw new Error("Unexpected webhook fetch: " + url);
  };
  return { fetchImpl, calls };
}

test("processes a verified pending application payment exactly through the pending-only update", async () => {
  let patched = null;
  const mock = standardFetch({ onPatch: body => { patched = body; } });
  const result = await invoke({
    payload: successPayload(),
    fetchImpl: mock.fetchImpl
  });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { received: true, processed: true });
  assert.deepEqual(patched, { status: "successful" });
  assert.equal(mock.calls.filter(call => call.method === "PATCH").length, 1);
  assert.ok(mock.calls.some(call => call.url.includes("status=eq.pending")));
});

test("does not update an already-used payment when a duplicate event arrives", async () => {
  const mock = standardFetch({ paymentStatus: "used" });
  const result = await invoke({
    payload: successPayload(),
    fetchImpl: mock.fetchImpl
  });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { received: true, already_processed: true });
  assert.equal(mock.calls.some(call => call.method === "PATCH"), false);
});

test("rejects a webhook amount that does not match the stored payment", async () => {
  const mock = standardFetch({ amount: 75 });
  const result = await invoke({
    payload: successPayload(),
    fetchImpl: mock.fetchImpl
  });

  assert.equal(result.status, 409);
  assert.match(result.body.error, /amount does not match/i);
  assert.equal(mock.calls.some(call => call.url.includes("/transaction/verify/")), false);
  assert.equal(mock.calls.some(call => call.method === "PATCH"), false);
});

test("rejects a Paystack transaction paid by an email different from the account owner", async () => {
  const mock = standardFetch({ paidEmail: "different@example.com" });
  const result = await invoke({
    payload: successPayload(),
    fetchImpl: mock.fetchImpl
  });

  assert.equal(result.status, 409);
  assert.match(result.body.error, /account owner/i);
  assert.equal(mock.calls.some(call => call.method === "PATCH"), false);
});

test("acknowledges unrelated signed event types without looking up or changing payments", async () => {
  let fetchCount = 0;
  const result = await invoke({
    payload: { event: "charge.failed", data: { reference } },
    fetchImpl: async () => {
      fetchCount++;
      throw new Error("No lookup should occur for unrelated events");
    }
  });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { received: true });
  assert.equal(fetchCount, 0);
});

test("rejects an unsigned webhook before making any backend request", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount++;
    throw new Error("Unsigned request must not reach backend");
  };
  try {
    const request = new Request("https://example.test/api/paystack/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(successPayload())
    });
    const result = await onRequestPost({
      request,
      env: {
        PAYSTACK_SECRET_KEY: secretKey,
        SUPABASE_SERVICE_ROLE_KEY: "service-role-test-only",
        CF_PAGES_BRANCH: "main"
      }
    });

    assert.equal(result.status, 401);
    assert.equal(fetchCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

const topupReference = "EISW-" + "b".repeat(32);

function topupPayload() {
  return {
    event: "charge.success",
    data: {
      id: 45678,
      reference: topupReference,
      status: "success",
      currency: "NGN",
      amount: 2500
    }
  };
}

function topupFetch({ status = "pending" } = {}) {
  const calls = [];
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method || "GET", body: init.body });
    if (url.includes("/rest/v1/wallet_topups?")) {
      return response([{
        reference: topupReference,
        user_id: userId,
        amount: 25,
        status,
        customer_email: "customer@example.com",
        provider_transaction_id: status === "successful" ? "45678" : null
      }]);
    }
    if (url.includes("/transaction/verify/")) {
      return response({
        status: true,
        data: {
          id: 45678,
          reference: topupReference,
          status: "success",
          currency: "NGN",
          amount: 2500,
          customer: { email: "customer@example.com" }
        }
      });
    }
    if (url.includes("/rest/v1/rpc/wallet_mark_topup_paid") && init.method === "POST") {
      return response(true);
    }
    throw new Error("Unexpected wallet top-up webhook fetch: " + url);
  };
  return { fetchImpl, calls };
}

test("routes a verified wallet top-up through the atomic wallet credit RPC", async () => {
  const mock = topupFetch();
  const result = await invoke({
    payload: topupPayload(),
    fetchImpl: mock.fetchImpl
  });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { received: true, wallet_topup_processed: true });
  const rpc = mock.calls.find(call => call.url.includes("/rpc/wallet_mark_topup_paid"));
  assert.ok(rpc);
  assert.equal(rpc.method, "POST");
  assert.deepEqual(JSON.parse(rpc.body), {
    p_reference: topupReference,
    p_amount: 25,
    p_provider_transaction_id: "45678"
  });
});

test("repeated successful wallet top-up delivery delegates idempotency to the locked database RPC", async () => {
  const mock = topupFetch({ status: "successful" });
  const result = await invoke({
    payload: topupPayload(),
    fetchImpl: mock.fetchImpl
  });

  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { received: true, wallet_topup_processed: true });
  assert.equal(mock.calls.filter(call => call.url.includes("/rpc/wallet_mark_topup_paid")).length, 1);
});
