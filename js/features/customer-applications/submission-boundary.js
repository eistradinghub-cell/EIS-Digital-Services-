/**
 * Customer application submission boundary.
 *
 * Keeps form serialization and RPC selection out of dashboard.js.
 * The database remains authoritative for authentication, payment state,
 * service availability, schema validation, and atomic application creation.
 */

const EXCLUDED_FIELD_TYPES = new Set(["submit", "button", "password", "file"]);

export function collectGenericServiceFormData(form) {
    const data = {};
    form?.querySelectorAll("[name]").forEach(field => {
        if (field.disabled || EXCLUDED_FIELD_TYPES.has(field.type)) return;
        data[field.name] = String(field.value || "").trim();
    });
    data.first_name = data.first_name || data.agent_first_name || "";
    data.last_name = data.last_name || "";
    data.email = data.email || "";
    data.phone = data.phone || "";
    return data;
}

export function submitCustomerApplication({
    isSuperAdmin = false,
    serviceId,
    paymentReference,
    formData,
    rpc
}) {
    if (typeof rpc !== "function") {
        throw new TypeError("A Supabase RPC function is required.");
    }

    return isSuperAdmin
        ? rpc("submit_application_without_payment", {
            p_service_id: serviceId,
            p_form_data: formData
        })
        : rpc("submit_application_with_payment", {
            p_payment_reference: paymentReference,
            p_form_data: formData
        });
}
