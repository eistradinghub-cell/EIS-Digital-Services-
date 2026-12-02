import { handleStackApiVerification } from "../_stackapi-verification.js";

export function onRequestPost(context) {
  return handleStackApiVerification(context, "nin");
}
