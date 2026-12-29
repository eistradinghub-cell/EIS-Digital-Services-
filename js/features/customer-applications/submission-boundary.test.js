import test from "node:test";
import assert from "node:assert/strict";
import {
    collectGenericServiceFormData,
    submitCustomerApplication
} from "./submission-boundary.js";

test("serializes named enabled fields and excludes submit, button, password and file controls", () => {
    const fields = [
        { name: "first_name", value: " Ada ", type: "text" },
        { name: "agent_first_name", value: "Agent", type: "text" },
        { name: "surname", value: " Lovelace ", type: "text" },
        { name: "email", value: " ada@example.test ", type: "email" },
        { name: "phone", value: " 0800 ", type: "tel" },
        { name: "secret", value: "hidden", type: "password" },
        { name: "attachment", value: "file.pdf", type: "file" },
        { name: "send", value: "Submit", type: "submit" },
        { name: "action", value: "Click", type: "button" },
        { name: "disabled_field", value: "skip", type: "text", disabled: true }
    ];
    const data = collectGenericServiceFormData({
        querySelectorAll: selector => {
            assert.equal(selector, "[name]");
            return fields;
        }
    });
    assert.deepEqual(data, {
        first_name: "Ada",
        agent_first_name: "Agent",
        surname: "Lovelace",
        email: "ada@example.test",
        phone: "0800",
        last_name: "",
    });
});

test("normalizes missing first name from agent_first_name and fills optional contact fields", () => {
    const data = collectGenericServiceFormData({
        querySelectorAll: () => [{ name: "agent_first_name", value: "  Grace ", type: "text" }]
    });
    assert.equal(data.first_name, "Grace");
    assert.equal(data.last_name, "");
    assert.equal(data.email, "");
    assert.equal(data.phone, "");
});

test("routes super-admin submissions to the no-payment RPC with the exact legacy arguments", async () => {
    const calls = [];
    const expected = { data: "application-id", error: null };
    const result = await submitCustomerApplication({
        isSuperAdmin: true,
        serviceId: "service-123",
        paymentReference: null,
        formData: { first_name: "Admin" },
        rpc: async (...args) => { calls.push(args); return expected; }
    });
    assert.deepEqual(calls, [[
        "submit_application_without_payment",
        { p_service_id: "service-123", p_form_data: { first_name: "Admin" } }
    ]]);
    assert.equal(result, expected);
});

test("routes customer submissions to the paid RPC with the exact legacy arguments", async () => {
    const calls = [];
    const expected = { data: "application-id", error: null };
    const result = await submitCustomerApplication({
        isSuperAdmin: false,
        serviceId: "ignored-for-paid-rpc",
        paymentReference: "EIS-abc123",
        formData: { last_name: "Customer" },
        rpc: async (...args) => { calls.push(args); return expected; }
    });
    assert.deepEqual(calls, [[
        "submit_application_with_payment",
        { p_payment_reference: "EIS-abc123", p_form_data: { last_name: "Customer" } }
    ]]);
    assert.equal(result, expected);
});

test("propagates RPC errors without converting or swallowing them", async () => {
    const failure = new Error("database rejected application");
    await assert.rejects(
        submitCustomerApplication({
            isSuperAdmin: false,
            paymentReference: "EIS-ref",
            formData: {},
            rpc: async () => { throw failure; }
        }),
        error => error === failure
    );
});

test("requires the RPC dependency instead of silently skipping submission", () => {
    assert.throws(
        () => submitCustomerApplication({ isSuperAdmin: true, serviceId: "id", formData: {} }),
        /Supabase RPC function is required/
    );
});
