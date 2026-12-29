const SIGNATURE_TOLERANCE_SECONDS = 300;

function bytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new TextEncoder().encode(String(value ?? ""));
}

function toHex(value) {
  return [...new Uint8Array(value)]
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeHexEqual(expected, supplied) {
  if (!/^[a-f0-9]{128}$/i.test(supplied || "")) return false;
  const left = expected.toLowerCase();
  const right = supplied.toLowerCase();
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

async function hmacSha512(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  return toHex(await crypto.subtle.sign("HMAC", key, bytes(message)));
}

async function verifyLegacySignature(rawBody, secretKey, signature) {
  if (!secretKey || !signature) return false;
  const expected = await hmacSha512(secretKey, rawBody);
  return constantTimeHexEqual(expected, signature);
}

async function verifyModernSignature(rawBody, signingSecret, header, nowSeconds) {
  if (!signingSecret || !header) return false;

  let timestamp = null;
  const signatures = [];
  for (const part of header.split(",")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();

    if (key === "t") {
      if (timestamp !== null || !/^\\d+$/.test(value)) return false;
      timestamp = Number(value);
    } else if (key === "v1") {
      const split = value.indexOf(":");
      if (split >= 0) signatures.push(value.slice(split + 1));
    }
  }

  if (
    !Number.isSafeInteger(timestamp) ||
    signatures.length === 0 ||
    Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS
  ) {
    return false;
  }

  const prefix = new TextEncoder().encode(String(timestamp) + ".");
  const body = bytes(rawBody);
  const message = new Uint8Array(prefix.length + body.length);
  message.set(prefix, 0);
  message.set(body, prefix.length);

  const expected = await hmacSha512(signingSecret, message);
  return signatures.some(signature => constantTimeHexEqual(expected, signature));
}

/**
 * Verify Paystack's current timestamped signing-secret header, while retaining
 * the documented legacy X-Paystack-Signature path during migration.
 *
 * rawBody must be the exact request bytes, not parsed/re-serialized JSON.
 */
export async function verifyPaystackWebhookSignature({
  rawBody,
  headers,
  secretKey,
  webhookSecret,
  nowSeconds = Math.floor(Date.now() / 1000)
}) {
  const modernHeader = headers?.get?.("paystack-signature");
  if (
    webhookSecret &&
    await verifyModernSignature(rawBody, webhookSecret, modernHeader, nowSeconds)
  ) {
    return true;
  }

  // Paystack continues to send the legacy signature while the integration
  // secret key remains active. This keeps existing production delivery working.
  const legacyHeader = headers?.get?.("x-paystack-signature");
  return verifyLegacySignature(rawBody, secretKey, legacyHeader);
}
