import test from "node:test";
import assert from "node:assert/strict";
import { isTrustedPaystackCheckoutUrl } from "./checkout-session-contract.js";

test("accepts only the official HTTPS Paystack checkout host", () => {
  assert.equal(isTrustedPaystackCheckoutUrl("https://checkout.paystack.com/session"), true);
});
test("rejects non-HTTPS and lookalike checkout hosts", () => {
  assert.equal(isTrustedPaystackCheckoutUrl("http://checkout.paystack.com/session"), false);
  assert.equal(isTrustedPaystackCheckoutUrl("https://checkout.paystack.com.evil.test/session"), false);
  assert.equal(isTrustedPaystackCheckoutUrl("https://evil.test/?next=checkout.paystack.com"), false);
  assert.equal(isTrustedPaystackCheckoutUrl("javascript:alert(1)"), false);
  assert.equal(isTrustedPaystackCheckoutUrl("https://user:pass@checkout.paystack.com/session"), false);
});
