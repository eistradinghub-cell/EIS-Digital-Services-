import test from "node:test";
import assert from "node:assert/strict";
import { classifyPaystackInitializationResponse } from "./initialize-outcome.js";

test("recognizes a valid Paystack checkout response", () => {
  assert.equal(classifyPaystackInitializationResponse({
    httpStatus: 200,
    expectedReference: "EIS-0123456789abcdef0123456789abcdef",
    payload: { status: true, data: { authorization_url: "https://checkout.paystack.com/session", reference: "EIS-0123456789abcdef0123456789abcdef" } }
  }), "initialized");
});

test("treats a structured 4xx validation rejection as definitive", () => {
  assert.equal(classifyPaystackInitializationResponse({
    httpStatus: 400,
    payload: { status: false, message: "Invalid email address" }
  }), "rejected");
});

test("does not fail a payment for a duplicate reference response", () => {
  assert.equal(classifyPaystackInitializationResponse({
    httpStatus: 400,
    payload: { status: false, message: "Duplicate Transaction Reference" }
  }), "uncertain");
});

test("keeps payment recoverable for provider 5xx responses", () => {
  assert.equal(classifyPaystackInitializationResponse({
    httpStatus: 502,
    payload: { status: false, message: "Upstream error" }
  }), "uncertain");
});

test("keeps payment recoverable when provider response is missing or malformed", () => {
  assert.equal(classifyPaystackInitializationResponse({ httpStatus: 0, payload: null }), "uncertain");
  assert.equal(classifyPaystackInitializationResponse({ httpStatus: 200, payload: {} }), "uncertain");
});

test("treats a Paystack reference mismatch as uncertain", () => {
  assert.equal(classifyPaystackInitializationResponse({
    httpStatus: 200,
    expectedReference: "EIS-0123456789abcdef0123456789abcdef",
    payload: { status: true, data: { authorization_url: "https://checkout.paystack.com/session", reference: "EIS-fedcba9876543210fedcba9876543210" } }
  }), "uncertain");
});
