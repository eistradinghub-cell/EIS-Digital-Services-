import { isTrustedPaystackCheckoutUrl } from "./checkout-session-contract.js";

const SUPABASE_URL = "https://mbihyrbfeatcynspzune.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_alh5WL2JbOK6yW_5z5Fq4A_kJQHWt1-";
const REFERENCE_PATTERN = /^EIS[-_][a-f0-9]{32}$/i;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

export async function onRequestPost({ request, env }) {
  try {
    const token = request.headers.get("Authorization")?.replace(/^Bearer\\s+/i, "");
    if (!token) return json({ error: "Authentication required." }, 401);
    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!serviceRoleKey) return json({ error: "Server payment configuration is incomplete." }, 500);

    const authResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` }
    });
    if (!authResponse.ok) return json({ error: "Please sign in again." }, 401);
    const user = await authResponse.json();

    let body;
    try { body = await request.json(); }
    catch { return json({ error: "Invalid request body." }, 400); }
    const reference = body?.reference;
    if (typeof reference !== "string" || !REFERENCE_PATTERN.test(reference)) {
      return json({ error: "Invalid payment reference." }, 400);
    }

    const headers = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` };
    const paymentResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/payments?reference=eq.${encodeURIComponent(reference)}&user_id=eq.${encodeURIComponent(user.id)}&select=reference,status`,
      { headers }
    );
    if (!paymentResponse.ok) return json({ error: "Could not retrieve payment." }, 502);
    const payments = await paymentResponse.json();
    const payment = payments[0];
    if (!payment) return json({ error: "Payment record not found." }, 404);

    if (payment.status === "successful") return json({ success: true, paid: true, reference });
    if (payment.status === "used") return json({ success: true, used: true, reference });
    if (payment.status === "failed") return json({ success: false, failed: true, reference }, 409);
    if (payment.status !== "pending") return json({ error: "Payment cannot be resumed." }, 409);

    const sessionResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/payment_checkout_sessions?reference=eq.${encodeURIComponent(reference)}&user_id=eq.${encodeURIComponent(user.id)}&select=authorization_url`,
      { headers }
    );
    if (!sessionResponse.ok) return json({ error: "Could not retrieve checkout session." }, 502);
    const sessions = await sessionResponse.json();
    const authorizationUrl = sessions[0]?.authorization_url;
    if (!isTrustedPaystackCheckoutUrl(authorizationUrl)) {
      return json({
        success: false,
        checkout_available: false,
        reference,
        error: "The original checkout link is not available. Check payment status before attempting another payment."
      }, 200);
    }

    return json({ success: true, checkout_available: true, reference, authorization_url: authorizationUrl });
  } catch {
    return json({ error: "An unexpected server error occurred." }, 500);
  }
}
