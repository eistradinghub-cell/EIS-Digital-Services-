import test from "node:test";
import assert from "node:assert/strict";
import {
    initializePaystackPayment,
    verifyPaystackPayment,
    PAYSTACK_REFERENCE_PATTERN
} from "./paystack-lifecycle.js";

function response(body, ok = true) {
    return { ok, json: async () => body };
}

test("initializes payment with the existing authenticated API contract", async () => {
    const calls = [];
    const expected = {
        success: true,
        authorization_url: "https://checkout.paystack.com/example",
        reference: "EIS-0123456789abcdef0123456789abcdef"
    };
    const result = await initializePaystackPayment({
        endpoint: "/api/paystack/initialize",
        accessToken: "session-token",
        serviceId: "service-id",
        fetchImpl: async (...args) => { calls.push(args); return response(expected); }
    });
    assert.deepEqual(calls, [[
        "/api/paystack/initialize",
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer session-token"
            },
            body: JSON.stringify({ service_id: "service-id" })
        }
    ]]);
    assert.equal(result, expected);
});

test("rejects initialization API errors using the server message", async () => {
    await assert.rejects(
        initializePaystackPayment({
            endpoint: "/api/paystack/initialize",
            accessToken: "token",
            serviceId: "service-id",
            fetchImpl: async () => response({ error: "Service disabled." }, false)
        }),
        /Service disabled/
    );
});

test("rejects non-HTTPS checkout URLs", async () => {
    await assert.rejects(
        initializePaystackPayment({
            endpoint: "/api/paystack/initialize",
            accessToken: "token",
            serviceId: "service-id",
            fetchImpl: async () => response({ success: true, authorization_url: "http://unsafe.test" })
        }),
        /Invalid payment checkout address/
    );
});

test("validates the EIS reference format before calling the verification API", async () => {
    let called = false;
    assert.equal(PAYSTACK_REFERENCE_PATTERN.test("EIS-0123456789abcdef0123456789abcdef"), true);
    await assert.rejects(
        verifyPaystackPayment({
            endpoint: "/api/paystack/verify",
            accessToken: "token",
            reference: "invalid",
            fetchImpl: async () => { called = true; return response({}); }
        }),
        /Invalid payment reference/
    );
    assert.equal(called, false);
});

test("verifies payment with the existing authenticated API contract", async () => {
    const reference = "EIS-0123456789abcdef0123456789abcdef";
    const expected = {
        success: true,
        verified: true,
        reference,
        service_name: "NIN Modification",
        amount: 250
    };
    const calls = [];
    const result = await verifyPaystackPayment({
        endpoint: "/api/paystack/verify",
        accessToken: "session-token",
        reference,
        fetchImpl: async (...args) => { calls.push(args); return response(expected); }
    });
    assert.deepEqual(calls, [[
        "/api/paystack/verify",
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: "Bearer session-token"
            },
            body: JSON.stringify({ reference })
        }
    ]]);
    assert.equal(result, expected);
});

test("rejects unsuccessful or unverified payment responses", async () => {
    await assert.rejects(
        verifyPaystackPayment({
            endpoint: "/api/paystack/verify",
            accessToken: "token",
            reference: "EIS-0123456789abcdef0123456789abcdef",
            fetchImpl: async () => response({ error: "Not confirmed." }, false)
        }),
        /Not confirmed/
    );
    await assert.rejects(
        verifyPaystackPayment({
            endpoint: "/api/paystack/verify",
            accessToken: "token",
            reference: "EIS-0123456789abcdef0123456789abcdef",
            fetchImpl: async () => response({ success: true, verified: false, reference: "EIS-0123456789abcdef0123456789abcdef", service_name: "NIN" })
        }),
        /Payment verification was unsuccessful/
    );
});

test("rejects a response that does not match the requested payment reference", async () => {
    await assert.rejects(
        verifyPaystackPayment({
            endpoint: "/api/paystack/verify",
            accessToken: "token",
            reference: "EIS-0123456789abcdef0123456789abcdef",
            fetchImpl: async () => response({
                success: true,
                verified: true,
                reference: "EIS-fedcba9876543210fedcba9876543210",
                service_name: "NIN"
            })
        }),
        /response is invalid/
    );
});
