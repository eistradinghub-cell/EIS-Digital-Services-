import test from "node:test";
import assert from "node:assert/strict";
import { classifyVerifiedWalletTopup } from "./reconciliation-contract.js";

const base = {
  reference: "EISW-1234567890abcdef1234567890abcdef",
  amount: 1500,
  customerEmail: "customer@example.com"
};
const transaction = (status, overrides = {}) => ({
  reference: base.reference,
  amount: 150000,
  currency: "NGN",
  status,
  customer: { email: base.customerEmail },
  ...overrides
});

test("confirms only exact successful Paystack transactions", () => {
  assert.equal(classifyVerifiedWalletTopup({ ...base, transaction: transaction("success") }), "paid");
});

test("closes only exact Paystack failed or abandoned transactions", () => {
  for (const status of ["failed", "abandoned"]) {
    assert.equal(classifyVerifiedWalletTopup({ ...base, transaction: transaction(status) }), "unpaid");
  }
});

test("keeps ongoing or pending transfers pending", () => {
  for (const status of ["ongoing", "pending", "processing"]) {
    assert.equal(classifyVerifiedWalletTopup({ ...base, transaction: transaction(status) }), "pending");
  }
});

test("sends mismatched references, amounts, currencies, and emails to review", () => {
  const cases = [
    transaction("success", { reference: "EISW-other" }),
    transaction("success", { amount: 1 }),
    transaction("success", { currency: "USD" }),
    transaction("success", { customer: { email: "other@example.com" } })
  ];
  for (const tx of cases) {
    assert.equal(classifyVerifiedWalletTopup({ ...base, transaction: tx }), "review");
  }
});

test("does not treat missing transaction data as unpaid", () => {
  assert.equal(classifyVerifiedWalletTopup({ ...base, transaction: null }), "review");
});
