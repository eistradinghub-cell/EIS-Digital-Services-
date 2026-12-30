/**
 * Paystack payment lifecycle HTTP boundary.
 *
 * Owns the authenticated initialize/verify request contracts and response
 * validation. Dashboard UI, local draft persistence, and application
 * submission remain outside this module.
 */

export const PAYSTACK_REFERENCE_PATTERN = /^EIS[-_][a-f0-9]{32}$/i;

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

export async function resumePaystackCheckout({
    fetchImpl = fetch,
    endpoint,
    accessToken,
    reference
}) {
    if (typeof reference !== "string" || !PAYSTACK_REFERENCE_PATTERN.test(reference)) {
        throw new Error("Invalid payment reference.");
    }
    if (typeof fetchImpl !== "function" || !endpoint || !accessToken) {
        throw new TypeError("Checkout recovery requires fetch, endpoint, and access token.");
    }

    const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({ reference })
    });
    let result;
    try { result = await response.json(); }
    catch { throw new Error("The checkout recovery service returned an unreadable response."); }

    if (!response.ok || (!result.success && result.checkout_available !== false)) {
        const error = new Error(result.error || "Unable to resume checkout.");
        error.httpStatus = response.status;
        throw error;
    }
    if (result.reference !== reference) {
        throw new Error("Checkout recovery response does not match the payment reference.");
    }
    if (result.paid === true || result.used === true) return result;
    if (result.checkout_available === false) return result;
    if (!isTrustedPaystackCheckoutUrl(result.authorization_url)) {
        throw new Error("The saved checkout address is invalid.");
    }
    return result;
}

/**
 * Only pending EIS payment records can be recovered from payment history.
 * The server remains responsible for ownership and Paystack verification.
 */
export function isPaymentRecoverable(payment) {
    return String(payment?.status ?? "").trim().toLowerCase() === "pending" &&
        typeof payment?.reference === "string" &&
        PAYSTACK_REFERENCE_PATTERN.test(payment.reference);
}

/**
 * Resolve the service that owns a verified payment.
 * A stored service ID is authoritative; only legacy payments without an ID
 * may fall back to the historical service name.
 */
export function findServiceForPayment(services, payment) {
    if (!Array.isArray(services) || !payment) return null;

    const serviceId = payment.service_id;
    if (typeof serviceId === "string" && serviceId.trim()) {
        return services.find(service => String(service?.id ?? "") === serviceId) || null;
    }

    const serviceName = String(payment.service_name ?? "").trim();
    if (!serviceName) return null;
    return services.find(service =>
        String(service?.name ?? "").trim() === serviceName
    ) || null;
}

export async function initializePaystackPayment({
    fetchImpl = fetch,
    endpoint,
    accessToken,
    serviceId,
    requestId = crypto.randomUUID().replace(/-/g, "")
}) {
    if (typeof fetchImpl !== "function") {
        throw new TypeError("A fetch implementation is required.");
    }
    if (!endpoint || !accessToken || !serviceId) {
        throw new TypeError("Payment initialization requires endpoint, access token, and service ID.");
    }

    if (typeof requestId !== "string" || !/^[a-f0-9]{32}$/i.test(requestId)) {
        throw new TypeError("Payment initialization requires a valid request ID.");
    }
    const reference = `EIS-${requestId.toLowerCase()}`;
    let response;
    try {
        response = await fetchImpl(endpoint, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${accessToken}`
            },
            body: JSON.stringify({ service_id: serviceId, request_id: requestId })
        });
    } catch {
        const error = new Error("We could not confirm whether checkout was created. Check Payment History before trying another payment.");
        error.paymentPending = true;
        error.reference = reference;
        throw error;
    }

    let result;
    try { result = await response.json(); }
    catch { throw new Error("The payment service returned an unreadable response. Check Payment History before trying again."); }
    if (!response.ok || !result.success) {
        const error = new Error(result.error || "Unable to initialize payment.");
        error.paymentPending = result.pending === true;
        error.reference = typeof result.reference === "string" ? result.reference : null;
        throw error;
    }
    if (
        result.reference !== reference ||
        typeof result.authorization_url !== "string" ||
        !result.authorization_url.startsWith("https://")
    ) {
        throw new Error("Invalid payment checkout address.");
    }
    return result;
}

export async function verifyPaystackPayment({
    fetchImpl = fetch,
    endpoint,
    accessToken,
    reference
}) {
    if (typeof reference !== "string" || !PAYSTACK_REFERENCE_PATTERN.test(reference)) {
        throw new Error("Invalid payment reference.");
    }
    if (typeof fetchImpl !== "function") {
        throw new TypeError("A fetch implementation is required.");
    }
    if (!endpoint || !accessToken) {
        throw new TypeError("Payment verification requires endpoint and access token.");
    }

    const response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({ reference })
    });
    const result = await response.json();

    if (!response.ok || !result.success || result.verified !== true) {
        const error = new Error(result.error || "Payment verification was unsuccessful.");
        error.httpStatus = response.status;
        throw error;
    }
    if (
        result.reference !== reference ||
        typeof result.service_name !== "string" ||
        (result.service_id !== undefined &&
            result.service_id !== null &&
            (typeof result.service_id !== "string" || !result.service_id.trim()))
    ) {
        throw new Error("Payment verification response is invalid.");
    }
    return result;
}
