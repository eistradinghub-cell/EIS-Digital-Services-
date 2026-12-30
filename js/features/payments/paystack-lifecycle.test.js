import test from "node:test";
import assert from "node:assert/strict";
import {
    initializePaystackPayment,
    verifyPaystackPayment,
    findServiceForPayment,
    isPaymentRecoverable,
    resumePaystackCheckout,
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
        requestId: "0123456789abcdef0123456789abcdef",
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
            body: JSON.stringify({ service_id: "service-id", request_id: "0123456789abcdef0123456789abcdef" })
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
        service_id: "a2e1c0f0-7c9d-4c1a-9e10-7c8e2a7f1b22",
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


test("resolves a renamed service by immutable service ID", () => {
    const services = [
        { id: "service-1", name: "Current Parkway BVN Service", form_schema: [{ name: "account_no" }] },
        { id: "service-2", name: "NIN Modification" }
    ];
    const payment = {
        service_id: "service-1",
        service_name: "Old Parkway BVN User"
    };
    assert.equal(findServiceForPayment(services, payment), services[0]);
});

test("uses historical service name only for legacy payments without service ID", () => {
    const services = [
        { id: "service-1", name: "Legacy BVN User" },
        { id: "service-2", name: "Current BVN User" }
    ];
    assert.equal(
        findServiceForPayment(services, { service_id: null, service_name: "Legacy BVN User" }),
        services[0]
    );
});

test("does not fall back to a matching name when a stored service ID is present but unknown", () => {
    const services = [{ id: "service-2", name: "NIN Modification" }];
    assert.equal(
        findServiceForPayment(services, {
            service_id: "missing-service-id",
            service_name: "NIN Modification"
        }),
        null
    );
});

test("accepts legacy verification responses that omit service ID", async () => {
    const reference = "EIS-0123456789abcdef0123456789abcdef";
    const legacy = {
        success: true,
        verified: true,
        reference,
        service_name: "Legacy BVN User",
        amount: 100
    };
    const result = await verifyPaystackPayment({
        endpoint: "/api/paystack/verify",
        accessToken: "token",
        reference,
        fetchImpl: async () => response(legacy)
    });
    assert.equal(result, legacy);
});


test("only pending payments with a valid EIS reference can be recovered", () => {
    const reference = "EIS-0123456789abcdef0123456789abcdef";
    assert.equal(isPaymentRecoverable({ status: "pending", reference }), true);
    assert.equal(isPaymentRecoverable({ status: "PENDING", reference }), true);
    assert.equal(isPaymentRecoverable({ status: "successful", reference }), false);
    assert.equal(isPaymentRecoverable({ status: "used", reference }), false);
    assert.equal(isPaymentRecoverable({ status: "failed", reference }), false);
    assert.equal(isPaymentRecoverable({ status: "pending", reference: "invalid" }), false);
});

test("preserves the deterministic payment reference when the browser loses the initialization response", async () => {
    await assert.rejects(
        initializePaystackPayment({
            endpoint: "/api/paystack/initialize",
            accessToken: "token",
            serviceId: "service-id",
            requestId: "0123456789abcdef0123456789abcdef",
            fetchImpl: async () => { throw new TypeError("Network connection lost"); }
        }),
        error => {
            assert.equal(error.paymentPending, true);
            assert.equal(error.reference, "EIS-0123456789abcdef0123456789abcdef");
            return true;
        }
    );
});

test("preserves the payment reference returned by an ambiguous server response", async () => {
    await assert.rejects(
        initializePaystackPayment({
            endpoint: "/api/paystack/initialize",
            accessToken: "token",
            serviceId: "service-id",
            requestId: "0123456789abcdef0123456789abcdef",
            fetchImpl: async () => response({
                success: false,
                pending: true,
                reference: "EIS-0123456789abcdef0123456789abcdef",
                error: "Check Payment History."
            })
        }),
        error => {
            assert.equal(error.paymentPending, true);
            assert.equal(error.reference, "EIS-0123456789abcdef0123456789abcdef");
            return true;
        }
    );
});

test("preserves HTTP status for safe missing-payment recovery decisions", async () => {
    await assert.rejects(
        verifyPaystackPayment({
            endpoint: "/api/paystack/verify",
            accessToken: "token",
            reference: "EIS-0123456789abcdef0123456789abcdef",
            fetchImpl: async () => ({
                ok: false,
                status: 404,
                json: async () => ({ error: "Payment record not found." })
            })
        }),
        error => {
            assert.equal(error.httpStatus, 404);
            assert.match(error.message, /Payment record not found/);
            return true;
        }
    );
});

test("resumes the saved checkout URL for the same pending payment reference", async () => {
    const reference = "EIS-0123456789abcdef0123456789abcdef";
    const result = await resumePaystackCheckout({
        endpoint: "/api/paystack/resume-checkout",
        accessToken: "token",
        reference,
        fetchImpl: async (url, options) => {
            assert.equal(url, "/api/paystack/resume-checkout");
            assert.equal(options.body, JSON.stringify({ reference }));
            return response({
                success: true,
                checkout_available: true,
                reference,
                authorization_url: "https://checkout.paystack.com/session"
            });
        }
    });
    assert.equal(result.authorization_url, "https://checkout.paystack.com/session");
});

test("reports when no saved checkout URL exists without inventing a new one", async () => {
    const reference = "EIS-0123456789abcdef0123456789abcdef";
    const result = await resumePaystackCheckout({
        endpoint: "/api/paystack/resume-checkout",
        accessToken: "token",
        reference,
        fetchImpl: async () => response({
            success: false,
            checkout_available: false,
            reference,
            error: "The original checkout link is not available."
        })
    });
    assert.equal(result.checkout_available, false);
});

test("rejects checkout URLs outside the official Paystack host", async () => {
    const reference = "EIS-0123456789abcdef0123456789abcdef";
    await assert.rejects(
        resumePaystackCheckout({
            endpoint: "/api/paystack/resume-checkout",
            accessToken: "token",
            reference,
            fetchImpl: async () => response({
                success: true,
                checkout_available: true,
                reference,
                authorization_url: "https://checkout.paystack.com.evil.test/session"
            })
        }),
        /saved checkout address is invalid/
    );
});

test("rejects checkout recovery responses for a different payment reference", async () => {
    await assert.rejects(
        resumePaystackCheckout({
            endpoint: "/api/paystack/resume-checkout",
            accessToken: "token",
            reference: "EIS-0123456789abcdef0123456789abcdef",
            fetchImpl: async () => response({
                success: true,
                checkout_available: true,
                reference: "EIS-fedcba9876543210fedcba9876543210",
                authorization_url: "https://checkout.paystack.com/session"
            })
        }),
        /does not match/
    );
});
