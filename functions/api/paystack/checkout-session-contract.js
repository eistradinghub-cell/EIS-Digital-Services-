export function isTrustedPaystackCheckoutUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname === "checkout.paystack.com" &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}
