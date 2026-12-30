import { classifyPaystackInitializationResponse } from "./initialize-outcome.js";
import { isTrustedPaystackCheckoutUrl } from "./checkout-session-contract.js";

const SUPABASE_URL = "https://mbihyrbfeatcynspzune.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_alh5WL2JbOK6yW_5z5Fq4A_kJQHWt1-";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

async function findExistingPayment({ reference, userId, service, amount, serviceRoleKey }) {
  const headers = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` };
  const paymentResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/payments?reference=eq.${encodeURIComponent(reference)}&user_id=eq.${encodeURIComponent(userId)}&select=reference,service_id,amount,status`,
    { headers }
  );
  if (!paymentResponse.ok) return { error: true };
  const payments = await paymentResponse.json();
  const payment = payments[0];
  if (!payment) return { found: false };
  if (String(payment.service_id || "") !== String(service.id) || Number(payment.amount) !== amount) {
    return { conflict: true };
  }
  if (payment.status !== "pending") return { found: true, status: payment.status };

  const sessionResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/payment_checkout_sessions?reference=eq.${encodeURIComponent(reference)}&user_id=eq.${encodeURIComponent(userId)}&select=authorization_url`,
    { headers }
  );
  if (!sessionResponse.ok) return { error: true };
  const sessions = await sessionResponse.json();
  const authorizationUrl = sessions[0]?.authorization_url;
  return {
    found: true,
    status: payment.status,
    authorizationUrl: isTrustedPaystackCheckoutUrl(authorizationUrl) ? authorizationUrl : null
  };
}

export async function onRequestPost({ request, env }) {
  let paymentReference = null;
  try {
    const token = request.headers.get("Authorization")?.replace(/^Bearer\\s+/i, "");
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
    paymentReference = `EIS-${requestId.toLowerCase()}`;

    // Repeated requests for the same browser request ID return the stored
    // checkout URL. They never create a second payment or another reference.
    const existing = await findExistingPayment({
      reference: paymentReference, userId: user.id, service, amount, serviceRoleKey
    });
    if (existing.error) return json({ error: "Could not check the existing payment request." }, 502);
    if (existing.conflict) return json({ error: "This payment request does not match the selected service and amount." }, 409);
    if (existing.found) {
      if (existing.authorizationUrl) {
        return json({
          success: true,
          authorization_url: existing.authorizationUrl,
          reference: paymentReference,
          amount,
          service_name: service.name,
          resumed: true
        });
      }
      if (existing.status === "successful") {
        return json({ success: false, pending: true, paid: true, reference: paymentReference, error: "Payment is already confirmed. Check Payment History to continue." }, 202);
      }
      if (existing.status === "used") return json({ error: "This payment has already been used." }, 409);
      if (existing.status === "failed") return json({ error: "This payment was unsuccessful. Start a new payment only after checking its status." }, 409);
      return json({
        success: false,
        pending: true,
        reference: paymentReference,
        checkout_available: false,
        error: "This payment request already exists, but its checkout link has not been saved yet. Check payment status before trying another payment."
      }, 202);
    }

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
      // A parallel request may have inserted this same deterministic reference.
      const raced = await findExistingPayment({
        reference: paymentReference, userId: user.id, service, amount, serviceRoleKey
      });
      if (raced.authorizationUrl) {
        return json({ success: true, authorization_url: raced.authorizationUrl, reference: paymentReference, amount, service_name: service.name, resumed: true });
      }
      if (raced.found) {
        return json({ success: false, pending: true, reference: paymentReference, error: "This payment request is being prepared. Check Payment History shortly." }, 202);
      }
      paymentReference = null;
      return json({ error: "Could not create payment record." }, 500);
    }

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

    const authorizationUrl = result.data.authorization_url;
    if (!isTrustedPaystackCheckoutUrl(authorizationUrl)) {
      return json({ success: false, pending: true, reference: paymentReference, error: "The checkout address could not be validated. Check Payment History before trying again." }, 202);
    }

    // Persist the hosted session before returning it to the browser. The
    // customer can then resume the exact checkout from Payment History.
    const sessionSave = await fetch(
      `${SUPABASE_URL}/rest/v1/payment_checkout_sessions?on_conflict=reference`,
      {
        method: "POST",
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          "Content-Type": "application/json",
          Prefer: "resolution=merge-duplicates,return=minimal"
        },
        body: JSON.stringify({
          reference: paymentReference,
          user_id: user.id,
          authorization_url: authorizationUrl,
          updated_at: new Date().toISOString()
        })
      }
    );

    return json({
      success: true,
      authorization_url: authorizationUrl,
      reference: paymentReference,
      amount,
      service_name: service.name,
      recovery_available: sessionSave.ok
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
