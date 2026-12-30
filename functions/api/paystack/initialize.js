import { classifyPaystackInitializationResponse } from "./initialize-outcome.js";

const SUPABASE_URL = "https://mbihyrbfeatcynspzune.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_alh5WL2JbOK6yW_5z5Fq4A_kJQHWt1-";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

export async function onRequestPost({ request, env }) {
  let paymentReference = null;
  try {
    const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Authentication required." }, 401);

    const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
    const paystackKey = env.PAYSTACK_SECRET_KEY;
    if (!serviceRoleKey || !paystackKey) {
      return json({ error: "Server payment configuration is incomplete." }, 500);
    }

    const authResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` }
    });
    if (!authResponse.ok) return json({ error: "Please sign in again." }, 401);

    const user = await authResponse.json();
    let body;
    try { body = await request.json(); }
    catch { return json({ error: "Invalid request body." }, 400); }
    const serviceId = body?.service_id;
    const requestId = body?.request_id;
    if (!serviceId) return json({ error: "Service is required." }, 400);
    if (typeof requestId !== "string" || !/^[a-f0-9]{32}$/i.test(requestId)) {
      return json({ error: "Invalid payment request ID." }, 400);
    }

    const serviceResponse = await fetch(
      `${SUPABASE_URL}/rest/v1/services?id=eq.${encodeURIComponent(serviceId)}&select=id,name,price,is_enabled`,
      { headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` } }
    );
    if (!serviceResponse.ok) return json({ error: "Could not retrieve service details." }, 500);

    const services = await serviceResponse.json();
    const service = services[0];
    if (!service) return json({ error: "Invalid service or price." }, 400);
    if (service.is_enabled === false) return json({ error: "Temporarily Unavailable from EIS" }, 403);
    if (!Number.isFinite(Number(service.price)) || Number(service.price) <= 0) {
      return json({ error: "Invalid service or price." }, 400);
    }

    const amount = Number(service.price);
    // The browser supplies a one-time random request ID so it can recover
    // this exact payment reference even if the HTTP response is lost.
    paymentReference = `EIS-${requestId.toLowerCase()}`;
    const paymentInsert = await fetch(`${SUPABASE_URL}/rest/v1/payments`, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      },
      body: JSON.stringify({
        reference: paymentReference,
        user_id: user.id,
        service_id: service.id,
        service_name: service.name,
        amount,
        status: "pending"
      })
    });
    if (!paymentInsert.ok) {
      paymentReference = null;
      return json({ error: "Could not create payment record." }, 500);
    }

    // If the request times out or the response is lost, the provider may
    // already have created the checkout session. Never mark that payment
    // failed unless Paystack returns a definitive structured 4xx rejection.
    const paystackResponse = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${paystackKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        email: user.email,
        amount: Math.round(amount * 100),
        currency: "NGN",
        reference: paymentReference,
        callback_url: "https://eis-digital-services1.pages.dev/dashboard.html"
      })
    });

    let result = null;
    try { result = await paystackResponse.json(); } catch { /* ambiguous provider response */ }
    const outcome = classifyPaystackInitializationResponse({
      httpStatus: paystackResponse.status,
      payload: result,
      expectedReference: paymentReference
    });

    if (outcome !== "initialized") {
      if (outcome === "rejected") {
        const failedUpdate = await fetch(
          `${SUPABASE_URL}/rest/v1/payments?reference=eq.${encodeURIComponent(paymentReference)}&user_id=eq.${encodeURIComponent(user.id)}&status=eq.pending`,
          {
            method: "PATCH",
            headers: {
              apikey: serviceRoleKey,
              Authorization: `Bearer ${serviceRoleKey}`,
              "Content-Type": "application/json"
            },
            body: JSON.stringify({ status: "failed" })
          }
        );
        if (failedUpdate.ok) {
          return json({ error: "Paystack rejected the payment details. Please review them before trying again." }, 502);
        }
      }

      return json({
        success: false,
        pending: true,
        reference: paymentReference,
        error: "We could not confirm whether checkout was created. Check Payment History before trying another payment."
      }, 202);
    }

    return json({
      success: true,
      authorization_url: result.data.authorization_url,
      reference: paymentReference,
      amount,
      service_name: service.name
    });
  } catch {
    if (paymentReference) {
      return json({
        success: false,
        pending: true,
        reference: paymentReference,
        error: "We could not confirm whether checkout was created. Check Payment History before trying another payment."
      }, 202);
    }
    return json({ error: "An unexpected server error occurred." }, 500);
  }
}
