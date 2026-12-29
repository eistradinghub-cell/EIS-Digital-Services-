import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyPaystackWebhookSignature } from "./webhook-signature.js";

function hmac(secret, value) {
  return createHmac("sha512", secret).update(value).digest("hex");
}

function modernHeader(secret, body, timestamp, keyId = "whk_test") {
  const signature = hmac(secret, Buffer.concat([
    Buffer.from(String(timestamp) + ".", "utf8"),
    Buffer.from(body)
  ]));
  return "t=" + timestamp + ",v1=" + keyId + ":" + signature;
}

test("accepts the current Paystack-Signature using the full webhook signing secret", async () => {
  const body = Buffer.from('{"event":"charge.success","data":{"amount":12500}}');
  const timestamp = 1800000000;
  const secret = "whsec_test_signing_secret";
  const header = modernHeader(secret, body, timestamp);

  assert.equal(await verifyPaystackWebhookSignature({
    rawBody: body,
    headers: new Headers({ "Paystack-Signature": header }),
    webhookSecret: secret,
    nowSeconds: timestamp
  }), true);
});

test("accepts any valid v1 signature during signing-secret rotation", async () => {
  const body = Buffer.from('{"event":"charge.success"}');
  const timestamp = 1800000000;
  const secret = "whsec_current_secret";
  const valid = modernHeader(secret, body, timestamp).split(",")[1];
  const header = "t=" + timestamp + ",v1=whk_old:" + "a".repeat(128) + "," + valid;

  assert.equal(await verifyPaystackWebhookSignature({
    rawBody: body,
    headers: new Headers({ "Paystack-Signature": header }),
    webhookSecret: secret,
    nowSeconds: timestamp
  }), true);
});

test("rejects a modern signature outside Paystack's 300-second tolerance", async () => {
  const body = Buffer.from('{"event":"charge.success"}');
  const timestamp = 1800000000;
  const secret = "whsec_test_signing_secret";

  assert.equal(await verifyPaystackWebhookSignature({
    rawBody: body,
    headers: new Headers({
      "Paystack-Signature": modernHeader(secret, body, timestamp)
    }),
    webhookSecret: secret,
    nowSeconds: timestamp + 301
  }), false);
});

test("rejects a tampered modern webhook body", async () => {
  const signedBody = Buffer.from('{"event":"charge.success"}');
  const alteredBody = Buffer.from('{"event":"charge.failed"}');
  const timestamp = 1800000000;
  const secret = "whsec_test_signing_secret";

  assert.equal(await verifyPaystackWebhookSignature({
    rawBody: alteredBody,
    headers: new Headers({
      "Paystack-Signature": modernHeader(secret, signedBody, timestamp)
    }),
    webhookSecret: secret,
    nowSeconds: timestamp
  }), false);
});

test("continues to accept legacy X-Paystack-Signature with PAYSTACK_SECRET_KEY", async () => {
  const body = Buffer.from('{"event":"charge.success","note":"café"}');
  const secretKey = "sk_test_legacy_key";
  const signature = hmac(secretKey, body);

  assert.equal(await verifyPaystackWebhookSignature({
    rawBody: body,
    headers: new Headers({ "X-Paystack-Signature": signature }),
    secretKey,
    nowSeconds: 1800000000
  }), true);
});

test("uses the legacy signature when the modern signing secret is not configured", async () => {
  const body = Buffer.from('{"event":"charge.success"}');
  const secretKey = "sk_test_legacy_key";

  assert.equal(await verifyPaystackWebhookSignature({
    rawBody: body,
    headers: new Headers({
      "Paystack-Signature": "t=1800000000,v1=whk_id:" + "a".repeat(128),
      "X-Paystack-Signature": hmac(secretKey, body)
    }),
    secretKey,
    nowSeconds: 1800000000
  }), true);
});

test("rejects missing and malformed signatures", async () => {
  const body = Buffer.from("{}");
  assert.equal(await verifyPaystackWebhookSignature({
    rawBody: body,
    headers: new Headers(),
    secretKey: "sk_test_key"
  }), false);
  assert.equal(await verifyPaystackWebhookSignature({
    rawBody: body,
    headers: new Headers({ "X-Paystack-Signature": "invalid" }),
    secretKey: "sk_test_key"
  }), false);
});
