export function classifyPaystackInitializationResponse({ httpStatus, payload, expectedReference }) {
  if (
    httpStatus >= 200 && httpStatus < 300 &&
    payload?.status === true &&
    typeof payload?.data?.authorization_url === "string" &&
    payload.data.authorization_url.startsWith("https://") &&
    typeof expectedReference === "string" &&
    payload.data.reference === expectedReference
  ) return "initialized";

  const message = String(payload?.message || "").trim().toLowerCase();
  const duplicateReference =
    /duplicate.{0,30}reference|reference.{0,30}(already used|already exists)/i.test(message);

  // Only a structured client-side rejection proves that Paystack did not
  // create a checkout session. Duplicate references and server/network
  // failures are ambiguous and must remain recoverable.
  if (
    httpStatus >= 400 && httpStatus < 500 &&
    payload?.status === false &&
    !duplicateReference
  ) return "rejected";

  return "uncertain";
}
