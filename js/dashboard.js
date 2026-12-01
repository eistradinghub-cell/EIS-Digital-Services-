import { supabase } from "./supabase.js";

/* =========================================
   EIS DIGITAL SERVICES
   CUSTOMER DASHBOARD
   DIRECT APPLICATION SUBMISSION
========================================= */

let currentUser = null;
let currentProfile = null;
let currentCustomerName = "";
let selectedService = null;
let pendingApplicationDraft = null;
let servicesCache = [];
let notificationsCache = [];
let applicationModeActive = false;
const $ = id => document.getElementById(id);

const CUSTOMER_SERVICE_CATEGORIES = {
    android: {
        title: "BVN User Services",
        description: "Choose your BVN service provider.",
        matches: name => isBvnUserService(name)
    },
    bvn: {
        title: "BVN Modifications",
        description: "Select the BVN detail you want to update.",
        matches: name => isBvnModificationService(name)
    },
    nin: {
        title: "NIN Modifications",
        description: "Select the NIN detail you want to update.",
        matches: name => isNinModificationService(name)
    }
};
let activeServiceCategory = null;

const DRAFT_PREFIX = "eis_application_draft_";
const SESSION_DRAFT_PREFIX = "eis_application_session_draft_";
function showMessage(message, type = "info", targetId = "pay-msg") {
    const box = $(targetId);

    if (!box) return;

    box.textContent = message;
    box.className = `msg ${type}${targetId === "form-msg" && message.startsWith("After you submit your application, processing typically takes 24 to 48 hours.") ? " application-processing-note" : ""}`;
    box.style.display = "block";
}

function formatCurrency(amount) {
    return new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        maximumFractionDigits: 2
    }).format(Number(amount) || 0);
}

function formatDate(date) {
    if (!date) return "N/A";

    const value = new Date(date);

    if (Number.isNaN(value.getTime())) return "N/A";

    return value.toLocaleDateString("en-NG", {
        day: "2-digit",
        month: "short",
        year: "numeric"
    });
}

function formatDateTime(date) {
    if (!date) return "";

    const value = new Date(date);

    if (Number.isNaN(value.getTime())) return "";

    return value.toLocaleString("en-NG", {
        dateStyle: "medium",
        timeStyle: "short"
    });
}

function getDraftKey() {
    return currentUser
        ? `${DRAFT_PREFIX}${currentUser.id}`
        : null;
}

function getSessionDraftKey() {
    return currentUser ? `${SESSION_DRAFT_PREFIX}${currentUser.id}` : null;
}

function getTransientFormDraft() {
    const key = getSessionDraftKey();
    if (!key) return null;
    try {
        const raw = sessionStorage.getItem(key);
        if (!raw) return null;
        const draft = JSON.parse(raw);
        return draft && draft.service_id && draft.form_data && typeof draft.form_data === "object" ? draft : null;
    } catch (error) {
        console.warn("Temporary form draft could not be read.", error);
        return null;
    }
}

function saveTransientFormDraft(formData = null) {
    const key = getSessionDraftKey();
    if (!key || !selectedService || currentPaymentReference) return;
    try {
        const data = formData || (isLegacyBvnService(selectedService) ? getApplicationFormData() : getGenericServiceFormData());
        sessionStorage.setItem(key, JSON.stringify({
            version: 1, service_id: selectedService.id, service_name: selectedService.name,
            form_data: data, updated_at: new Date().toISOString()
        }));
    } catch (error) {
        console.warn("Temporary form draft could not be saved.", error);
    }
}

function clearTransientFormDraft() {
    const key = getSessionDraftKey();
    if (!key) return;
    try { sessionStorage.removeItem(key); }
    catch (error) { console.warn("Temporary form draft could not be cleared.", error); }
}

function getSavedFormDraftForService(service) {
    if (!service || !currentUser) return { formData: {}, hasTransient: false };
    let safeData = {};
    try {
        const raw = localStorage.getItem(getDraftKey());
        const draft = raw ? JSON.parse(raw) : null;
        if (draft && String(draft.service_id) === String(service.id) && [7, 8].includes(draft.version)) safeData = draft.form_data || {};
    } catch (error) { console.warn("Saved application draft could not be read.", error); }
    const transient = getTransientFormDraft();
    const hasTransient = Boolean(transient && String(transient.service_id) === String(service.id));
    return { formData: { ...safeData, ...(hasTransient ? transient.form_data : {}) }, hasTransient };
}

function saveApplicationDraft() {
    const key = getDraftKey();

    if (!key || !selectedService) return;

    try {
        const genericService = selectedService && !isLegacyBvnService(selectedService);
        const genericForm = $("generic-service-form");
        // Do not overwrite a generic-form draft while its form is intentionally
        // hidden during service selection or payment review.
        if (genericService && (!genericForm || genericForm.style.display === "none")) return;
        const formData = genericService ? getGenericServiceFormData() : getApplicationFormData();
        const safeFormData = {};

        Object.entries(formData).forEach(([field, value]) => {
            if (!/(bvn|nin|otp|password|passcode|account|card|pin|secret|token)/i.test(field)) {
                safeFormData[field] = value;
            }
        });

        const draft = {
            version: 8, service_id: selectedService.id, service_name: selectedService.name,
            form_data: safeFormData, updated_at: new Date().toISOString()
        };
        localStorage.setItem(key, JSON.stringify(draft));
        pendingApplicationDraft = draft;
    } catch (error) {
        console.warn("Draft saving error:", error);
    }
}

function clearApplicationDraft() {
    const key = getDraftKey();
    clearTransientFormDraft();
    pendingApplicationDraft = null;
    if (!key) return;
    try { localStorage.removeItem(key); }
    catch (error) { console.warn("Draft clearing error:", error); }
}

function selectService(service) {
    if (!service || applicationModeActive) return;
    const different = selectedService && String(selectedService.id) !== String(service.id);
    if (different) { clearApplicationDraft(); $("app-form")?.reset(); $("generic-service-form")?.reset(); }
    selectedService = service;
    if (pendingApplicationDraft && String(pendingApplicationDraft.service_id) !== String(service.id)) pendingApplicationDraft = null;
    document.querySelectorAll("#services-container .service-card").forEach(card => { const active=card.dataset.serviceId===String(service.id);card.classList.toggle("is-selected",active);card.setAttribute("aria-current",active?"true":"false"); });
    updateServiceAccountFieldLabel();
    const workspace=$("service-workspace");
    if(workspace){workspace.hidden=true;workspace.replaceChildren();workspace.removeAttribute("role");workspace.removeAttribute("aria-modal");workspace.removeAttribute("aria-labelledby");}
    const {formData,hasTransient}=getSavedFormDraftForService(service);
    const legacy=isLegacyBvnService(service),form=legacy?$("app-form"):$("generic-service-form");
    if(legacy){if(!form)return;form.reset();const heading=form.querySelector("h2");if(heading)heading.textContent=String(service.name||"Service")+" application";restoreApplicationFormData(formData,hasTransient);form.style.display="block";activateApplicationMode();}
    else{if(!renderGenericServiceForm(service,formData,hasTransient))return;activateGenericApplicationMode();}
    if(form){const button=form.querySelector('button[type="submit"]');if(button)button.textContent="Submit application";form.querySelector(".eis-prepayment-form-notice")?.remove();const msg=form.querySelector(".msg");if(msg){msg.textContent="";msg.style.display="none";msg.className="msg";}}
    saveApplicationDraft();
}

async function restoreApplicationFormData(formData = {}, includeSensitive = false) {
    const form = $("app-form");
    if (!form || !formData || typeof formData !== "object") return;

    const aliases = { firstName: "first_name", lastName: "last_name" };
    const sensitive = /(bvn|nin|otp|password|passcode|account|card|pin|secret|token)/i;

    Array.from(form.elements).forEach(field => {
        if (!field.name || field.disabled) return;
        if (!includeSensitive && (sensitive.test(field.name) || sensitive.test(field.id || ""))) return;

        const savedValue = formData[field.name] ??
            formData[aliases[field.name]] ??
            formData[field.id];

        if (savedValue === undefined || savedValue === null) return;

        if (field.type === "checkbox") {
            field.checked = Boolean(savedValue);
        } else if (field.type === "radio") {
            field.checked = String(field.value) === String(savedValue);
        } else if (field.type !== "file" && field.type !== "password") {
            field.value = String(savedValue);
        }
    });
}

function applyApplicationProtectionStyles() {
    if ($("eis-application-protection-styles")) return;

    const style = document.createElement("style");
    style.id = "eis-application-protection-styles";
    style.textContent = [
        "body.eis-application-mode::before{content:'';position:fixed;inset:0;z-index:9998;background:rgba(13,29,48,.66);-webkit-backdrop-filter:blur(5px);backdrop-filter:blur(5px)}",
        "body.eis-application-mode #app-form.eis-application-active,body.eis-application-mode #generic-service-form.eis-application-active{display:block!important;position:fixed!important;top:50%!important;left:50%!important;z-index:9999!important;width:min(760px,calc(100vw - 24px))!important;max-height:calc(100vh - 24px)!important;max-height:calc(100dvh - 24px)!important;margin:0!important;overflow:auto!important;overscroll-behavior:contain;transform:translate(-50%,-50%)!important;border:1px solid #dce7e5!important;border-radius:16px!important;background:#fff!important;box-shadow:0 24px 80px rgba(0,0,0,.28)!important;padding:24px!important;-webkit-overflow-scrolling:touch}",
        "#app-form .eis-form-protection-notice{display:flex;align-items:flex-start;gap:10px;margin:0 0 18px;padding:13px 14px;border:1px solid #cfe8df;border-radius:10px;background:#f0faf6;color:#245e50;font-size:13px;line-height:1.6}",
        "#app-form .eis-form-protection-notice strong{display:block;margin-bottom:2px;color:#174f43}",
        "@media(max-width:600px){body.eis-application-mode #app-form.eis-application-active{width:calc(100vw - 16px)!important;max-height:calc(100vh - 16px)!important;max-height:calc(100dvh - 16px)!important;padding:17px!important;border-radius:13px!important}}"
    ].join("\n");
    document.head.appendChild(style);
}

function activateGenericApplicationMode() {
    const form = $("generic-service-form");
    if (!form || applicationModeActive) return;
    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton) submitButton.textContent = "Submit application";
    form.querySelector(".eis-prepayment-form-notice")?.remove();
    applyApplicationProtectionStyles();
    applicationModeActive = true;
    form.style.display = "block";
    enterApplicationPage(form, true);
    form.classList.add("eis-application-active");
    form.setAttribute("role", "dialog");
    form.setAttribute("aria-modal", "true");
    form.setAttribute("aria-label", "Complete your service application");
    document.body.classList.add("eis-application-mode");
    window.history.pushState({ ...(window.history.state || {}), eisApplicationForm: true }, "", window.location.href);
}

function activateApplicationMode() {
    const form = $("app-form");
    if (!form || applicationModeActive) return;
    const submitButton = form.querySelector('button[type="submit"]');
    if (submitButton) submitButton.textContent = "Submit application";
    form.querySelector(".eis-prepayment-form-notice")?.remove();

    applyApplicationProtectionStyles();
    applicationModeActive = true;
    form.style.display = "block";
    enterApplicationPage(form, true);
    if (!$("eis-form-protection-notice")) {
        const notice = document.createElement("div");
        notice.id = "eis-form-protection-notice";
        notice.className = "eis-form-protection-notice";
        notice.innerHTML = '<span><strong>Application details</strong>Review your information and submit the completed form.</span>';
        const heading = form.querySelector("h2");
        if (heading) heading.insertAdjacentElement("afterend", notice);
        else form.prepend(notice);
    }

    form.classList.add("eis-application-active");
    form.setAttribute("role", "dialog");
    form.setAttribute("aria-modal", "true");
    form.setAttribute("aria-label", "Complete your service application");
    document.body.classList.add("eis-application-mode");

    window.history.pushState(
        { ...(window.history.state || {}), eisApplicationForm: true },
        "",
        window.location.href
    );
}

function deactivateApplicationMode() {
    applicationModeActive = false;
    document.body.classList.remove("eis-application-mode", "eis-application-page");

    const form = $("app-form");
    const genericForm = $("generic-service-form");
    [form, genericForm].filter(Boolean).forEach(activeForm => {
        activeForm.classList.remove("eis-application-active", "eis-selected-application-form");
        activeForm.removeAttribute("role");
        activeForm.removeAttribute("aria-modal");
        activeForm.removeAttribute("aria-label");
    });
}

window.addEventListener("beforeunload", event => {
    if (!applicationModeActive) return;
    event.preventDefault();
    event.returnValue = "";
});

window.addEventListener("popstate", () => {
    if (!applicationModeActive) return;
    window.history.pushState(
        { ...(window.history.state || {}), eisApplicationForm: true },
        "",
        window.location.href
    );
});

function isLegacyBvnService(service) {
    const name = String(service?.name || "");
    return isBvnUserService(name);
}

function renderGenericServiceForm(service, formData = {}, includeSensitive = false) {
    const serviceName = String(service?.name || "");
    const form = $("generic-service-form");
    const grid = $("generic-service-form-grid");
    const title = $("generic-service-form-title");
    if (!form || !grid || !service) return false;
    const schema = Array.isArray(service.form_schema) ? service.form_schema : [];
    if (!schema.length) {
        showMessage("This service's application form has not been configured yet. Please contact support.", "err", "generic-service-form-msg");
        return false;
    }
    grid.replaceChildren();
    const isBvnModificationTitle = isBvnModificationService(serviceName);
    const isNinModificationTitle = isNinModificationService(serviceName);
    const isIdentityModificationTitle = isBvnModificationTitle || isNinModificationTitle;
    const isDobModificationTitle = /(?:date\s*of\s*birth|\bdob\b)/i.test(serviceName);
    const modificationTypeLabel = isDobModificationTitle ? "DOB" : "Name";
    title.textContent = isBvnModificationTitle
        ? "BVN " + modificationTypeLabel + " Mod. application"
        : isNinModificationTitle
            ? "NIN " + modificationTypeLabel + " Mod. application"
            : service.name + " application";
    title.classList.toggle("bvn-modification-form-title", isIdentityModificationTitle);
    form.querySelector(".bvn-modification-intro")?.remove();
    if (isIdentityModificationTitle) {
        const intro = document.createElement("div");
        intro.className = "bvn-modification-intro";
        intro.setAttribute("role", "note");
        const identityName = isBvnModificationTitle ? "BVN" : "NIN";
        const guidance = isDobModificationTitle
            ? "Enter your current " + identityName + " details under Old Records, then provide the correct date of birth under New Records."
            : "Enter your current " + identityName + " details under Old Records, then provide the correct name under New Records.";
        intro.innerHTML = '<span class="bvn-modification-intro-label">PLEASE READ</span><p>' + guidance + ' Please check that all information is accurate before submitting.</p>';
        title.insertAdjacentElement("afterend", intro);
    }
    let activeGroup = "";
    schema.forEach((field, index) => {
        const fieldKey = String(field?.key || field?.name || "").trim();
        const isBvnModificationForm = isBvnModificationService(serviceName);
        const isNinModificationForm = isNinModificationService(serviceName);
        const isIdentityModificationForm = isBvnModificationForm || isNinModificationForm;
        const group = String(field?.group || "").trim();
        if (group && group !== activeGroup) {
            activeGroup = group;
            const heading = document.createElement("h3");
            heading.className = "generic-form-group-heading full";
            if (isIdentityModificationForm) {
                if (/^old records?$/i.test(group)) heading.classList.add("bvn-record-heading", "bvn-old-record-heading");
                if (/^new records?$/i.test(group)) heading.classList.add("bvn-record-heading", "bvn-new-record-heading");
            }
            heading.textContent = group;
            grid.appendChild(heading);
        }
        if (!field || !/^[a-z][a-z0-9_]{1,59}$/i.test(fieldKey)) return;
        const wrap = document.createElement("div");
        if (field.type === "textarea") wrap.className = "full";
        const label = document.createElement("label");
        const id = "generic-field-" + index;
        label.htmlFor = id;
        const fieldLabel = isIdentityModificationForm
            ? String(field.label || fieldKey)
                .replace(/^\s*(?:old|new)\s+records?\s*[:\-–—]?\s*/i, "")
                .replace(/\*/g, "")
                .trim()
            : String(field.label || fieldKey);
        label.textContent = isIdentityModificationForm
            ? fieldLabel
            : fieldLabel + (field.required ? " *" : "");
        let input;
        if (field.type === "select") {
            input = document.createElement("select");
            const placeholder = document.createElement("option");
            placeholder.value = "";
            placeholder.textContent = "Select an option";
            input.appendChild(placeholder);
            (Array.isArray(field.options) ? field.options : []).forEach(optionValue => {
                const option = document.createElement("option");
                option.value = String(optionValue);
                option.textContent = String(optionValue);
                input.appendChild(option);
            });
        } else if (field.type === "textarea") {
            input = document.createElement("textarea");
            input.rows = 3;
        } else {
            input = document.createElement("input");
            input.type = ["text","email","tel","number","date"].includes(field.type) ? field.type : "text";
        }
        input.id = id;
        input.name = fieldKey;
        input.required = Boolean(field.required);
        input.autocomplete = "off";
        if (field.placeholder) input.placeholder = String(field.placeholder);
        if (formData[fieldKey] !== undefined && (includeSensitive || !/(bvn|nin|otp|password|passcode|account|card|pin|secret|token)/i.test(fieldKey))) input.value = String(formData[fieldKey]);
        wrap.append(label, input);
        if (isIdentityModificationForm && /date\s*of\s*birth|^dob$/i.test(fieldLabel)) {
            const isOldRecord = /^old records?$/i.test(group);
            const isNewRecord = /^new records?$/i.test(group);
            if (isOldRecord || isNewRecord) {
                const hint = document.createElement("div");
                hint.className = "privacy-note compact-bank-note bvn-dob-guidance";
                const identityName = isBvnModificationForm ? "BVN" : "NIN";
                hint.innerHTML = isOldRecord
                    ? "<strong>Note:</strong> Enter the date of birth currently linked to your " + identityName + "."
                    : "<strong>Note:</strong> Enter the new date of birth you want updated on your " + identityName + ".";
                wrap.appendChild(hint);
            }
        }
        grid.appendChild(wrap);
    });
    const isBvnModificationForm = isBvnModificationService(serviceName);
    const isNinModificationForm = isNinModificationService(serviceName);
    form.querySelector(".application-processing-note")?.remove();
    if (isBvnModificationForm || isNinModificationForm) {
        const note = document.createElement("p");
        note.className = "application-processing-note";
        note.textContent = isBvnModificationForm
            ? "Your BVN modification will be completed successfully within 3 to 7 days. Network or service delays from NIBSS may affect this timeframe."
            : "Your NIN modification will be completed within the applicable processing timeframe. Delays from NIMC or network issues may affect processing.";
        note.setAttribute("role", "note");
        const submitButton = form.querySelector('button[type="submit"]');
        if (submitButton) submitButton.insertAdjacentElement("afterend", note);
        else form.appendChild(note);
    }
    form.style.display = "block";
    return true;
}

function getGenericServiceFormData() {
    const data = {};
    $("generic-service-form")?.querySelectorAll("[name]").forEach(field => {
        if (field.disabled || ["submit","button","password","file"].includes(field.type)) return;
        data[field.name] = String(field.value || "").trim();
    });
    data.first_name = data.first_name || data.agent_first_name || "";
    data.last_name = data.last_name || "";
    data.email = data.email || "";
    data.phone = data.phone || "";
    return data;
}

async function submitGenericServiceApplication(event) {
    event.preventDefault();
    const form = $("generic-service-form");
    const messageId = "generic-service-form-msg";
    if (!currentUser || !selectedService) return showMessage("Choose a service before submitting.", "err", messageId);
    const isSuperAdmin = String(currentProfile?.role || "").trim().toLowerCase() === "super_admin";
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const formData = getGenericServiceFormData();
    
    const button = form.querySelector('button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = "Submitting application..."; }
    try {
        const { data, error } = await supabase.rpc("submit_application_without_payment", { p_service_id: selectedService.id, p_form_data: formData });
if (error) throw error;
        if (!data) throw new Error("We could not confirm your application submission. Please try again.");
        let receiptSent = false;
        try { receiptSent = await sendApplicationReceipt(data); } catch (e) { console.warn("Receipt email failed:", e); }
        
        clearApplicationDraft();
        
        selectedService = null;
        deactivateApplicationMode();
        document.body.classList.remove("eis-paid-submission-page", "eis-paid-submission-loading");
        $("eis-paid-submission-page")?.remove();
        const completedCategory = activeServiceCategory || "bvn";
        form.reset();
        form.style.display = "none";
        if ($("pay-section")) $("pay-section").style.display = "none";
        showMessage(receiptSent ? "Your application has been submitted. A confirmation email has been sent." : "Your application has been submitted successfully. You can track it under Your applications.", "ok", messageId);
        await loadApplications();
        showCustomerServiceCategory(completedCategory, false, false);
    } catch (error) {
        console.error("Generic application submission error:", error);
        const paidError = $("eis-paid-submission-error");
        if (paidError) paidError.textContent = error.message || "Unable to submit your application. Please try again.";
        else showMessage(error.message || "Unable to submit your application. Please try again.", "err", messageId);
    } finally {
        if (button) { button.disabled = false; button.textContent = "Submit application"; }
        const visibleButton = $("eis-paid-submit-button");
        if (visibleButton) { visibleButton.disabled = false; visibleButton.textContent = "Submit application"; }
    }
}

function getApplicationFormData() {
    const data = {};
    const form = $("app-form");
    if (!form) return data;

    // Collect every submitted field. Sensitive values are sent only with the
    // paid application and are excluded separately from browser draft storage.
    Array.from(form.elements).forEach(field => {
        if (
            !field.name ||
            field.disabled ||
            ["button", "submit", "reset", "file", "password"].includes(field.type)
        ) return;

        if (field.type === "checkbox") {
            data[field.name] = Boolean(field.checked);
        } else if (field.type === "radio") {
            if (field.checked) data[field.name] = field.value;
        } else {
            data[field.name] = String(field.value ?? "").trim();
        }
    });

    // Keep the existing submission validation contract.
    data.first_name = data.agent_first_name || "";
    data.last_name = data.last_name || "";
    data.email = data.email || "";
    data.phone = data.phone || "";

    return data;
}

async function sendApplicationReceipt(applicationId) {
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;

    const accessToken = session?.access_token;
    if (!accessToken) throw new Error("Your session has expired.");

    const response = await fetch("/api/application-receipt", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({ application_id: applicationId })
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success !== true) {
        throw new Error(result.error || "Receipt email could not be sent.");
    }
    return true;
}

/* =========================================
   APPLICATION STATUS BADGE
========================================= */

function createStatusBadge(status) {
    const badge = document.createElement("span");

    const value = String(status || "In review").trim();

    badge.className =
        `status-badge ${value.toLowerCase().replace(/\s+/g, "_")}`;

    badge.textContent = value;

    return badge;
}

/* =========================================
   CUSTOMER APPLICATION OVERVIEW
========================================= */

function updateApplicationOverview(applications) {
    const counts = {
        total: applications.length,
        pending: 0,
        processing: 0,
        completed: 0
    };

    applications.forEach(application => {
        const status = String(application.status || "").trim().toLowerCase().replace(/[ -]+/g, "_");

        // The customer-facing overview groups pending/submitted and review
        // statuses under the label "In Review".
        if ([
            "pending", "submitted", "awaiting_review", "awaiting_approval",
            "new", "received", "in_review", "under_review", "review"
        ].includes(status)) {
            counts.pending += 1;
        } else if ([
            "processing", "in_progress", "being_processed"
        ].includes(status)) {
            counts.processing += 1;
        } else if ([
            "completed", "approved", "resolved", "success", "successful", "done"
        ].includes(status)) {
            counts.completed += 1;
        }
    });

    Object.entries(counts).forEach(([key, value]) => {
        const element = $("stat-" + key);
        if (element) element.textContent = String(value);
    });
}

/* =========================================
   LOAD PAYMENT HISTORY
========================================= */

function updateCustomerApplicationServiceFilter() {
    const select = $("customer-application-service-filter");
    if (!select) return;
    const current = select.value || "all";
    const categoryServices = activeServiceCategory
        ? servicesCache.filter(service => CUSTOMER_SERVICE_CATEGORIES[activeServiceCategory].matches(String(service.name || "")))
        : servicesCache;
    const categoryNames = activeServiceCategory
        ? new Set(categoryServices.map(service => String(service.name || "").trim().toLowerCase()))
        : null;
    const categoryServiceIds = activeServiceCategory
        ? new Set(categoryServices.map(service => String(service.id)))
        : null;
    const names = [...new Set([
        ...categoryServices.map(service => String(service.name || "").trim()),
        ...customerApplicationsCache
            .filter(application => !activeServiceCategory ||
                CUSTOMER_SERVICE_CATEGORIES[activeServiceCategory].matches(String(application.service_name || "")) ||
                categoryNames.has(String(application.service_name || "").trim().toLowerCase()) ||
                (application.service_id && categoryServiceIds.has(String(application.service_id))))
            .map(application => String(application.service_name || "").trim())
    ].filter(Boolean))].sort((a, b) => a.localeCompare(b));
    select.innerHTML = '<option value="all">All services</option>' +
        names.map(name => '<option value="' + escapeHTML(name) + '">' + escapeHTML(name) + '</option>').join("");
    select.value = names.includes(current) ? current : "all";
}

let customerApplicationsCache = [];

async function loadApplications() {
    const container = $("apps-list");

    if (!currentUser || !container) return;

    container.replaceChildren();

    try {
        // Read the complete row so older submissions remain compatible
        // when optional application columns differ between older and newer forms.
        let { data, error } = await supabase
            .from("applications")
            .select("*")
            .eq("user_id", currentUser.id)
            .order("created_at", { ascending: false });

        if (error) {
            console.error("Customer applications query failed:", error);
            throw error;
        }

        customerApplicationsCache = (data || []).slice().sort((a, b) =>
            new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
        );
        updateCustomerApplicationServiceFilter();
        const selectedServiceName = $("customer-application-service-filter")?.value || "all";
        const categoryServices = activeServiceCategory
            ? servicesCache.filter(service => CUSTOMER_SERVICE_CATEGORIES[activeServiceCategory].matches(String(service.name || "")))
            : [];
        const categoryApplicationIds = new Set(categoryServices.map(service => String(service.id)));
        const categoryApplicationNames = new Set(categoryServices.map(service => String(service.name || "").trim().toLowerCase()).filter(Boolean));
        const categoryVisibleApplications = activeServiceCategory
            ? customerApplicationsCache.filter(application => {
                const applicationServiceName = String(application.service_name || "").trim().toLowerCase();
                const matchesServiceName = Boolean(applicationServiceName) && (
                    CUSTOMER_SERVICE_CATEGORIES[activeServiceCategory].matches(application.service_name) ||
                    categoryApplicationNames.has(applicationServiceName)
                );
                const matchesServiceId = Boolean(application.service_id) &&
                    categoryApplicationIds.has(String(application.service_id));

                // A saved service name and service ID are both valid links to a
                // category. Use either one so older applications remain visible
                // after a service rename or data migration.
                return matchesServiceName || matchesServiceId;
            })
            : customerApplicationsCache;
        const visibleApplications = selectedServiceName === "all"
            ? categoryVisibleApplications
            : categoryVisibleApplications.filter(application => String(application.service_name || "").trim() === selectedServiceName);
        updateApplicationOverview(visibleApplications);
        if (selectedService && !$("service-workspace")?.hidden) openServiceWorkspace(selectedService, false);
        container.replaceChildren();

        if (!visibleApplications.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");

            cell.colSpan = 6;
            cell.textContent = "No applications yet.";
            cell.style.textAlign = "center";

            row.appendChild(cell);
            container.appendChild(row);

            return;
        }

        visibleApplications.forEach(application => {
            const row = document.createElement("tr");

            const name = document.createElement("td");

            name.textContent =
                cleanCustomerName(application.applicant_name) ||
                currentCustomerName ||
                getCustomerDisplayName(currentProfile, currentUser) ||
                "Customer";

            const reference = document.createElement("td");

            // Show the complete application reference so the admin can
            // search for this exact application from the Applications dashboard.
            const rawReference = String(application.id).toUpperCase();
            reference.textContent = rawReference.startsWith("EIS-")
                ? rawReference
                : `EIS-${rawReference}`;

            const service = document.createElement("td");

            service.textContent =
                application.service_name || "Service";

            const submitted = document.createElement("td");

            submitted.textContent =
                formatDate(application.created_at);

            const status = document.createElement("td");

            status.appendChild(
                createStatusBadge(application.status)
            );

            const action = document.createElement("td");
            const trackButton = document.createElement("button");
            trackButton.type = "button";
            trackButton.className = "application-track-button";
            trackButton.textContent = "Track";
            trackButton.setAttribute("aria-label", "Track application " + rawReference);
            trackButton.addEventListener("click", () => openApplicationTracking(application));
            action.appendChild(trackButton);

            row.append(
                name,
                reference,
                service,
                submitted,
                status,
                action
            );

            container.appendChild(row);
        });

    } catch (error) {
        console.error("Applications loading error:", error);
        container.replaceChildren();

        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = 6;
        cell.textContent = "We could not load your applications. Refresh the page to try again.";
        cell.style.textAlign = "center";

        row.appendChild(cell);
        container.appendChild(row);
    }
}


/* =========================================
   APPLICATION TRACKING
========================================= */

function openApplicationTracking(application) {
    const dialog = $("application-track-dialog");
    const statusBox = $("track-current-status");
    const details = $("track-details");
    const note = $("track-status-note");

    if (!dialog || !statusBox || !details || !note) return;

    const rawReference = String(application.id || "").toUpperCase();
    const reference = rawReference.startsWith("EIS-") ? rawReference : "EIS-" + rawReference;
    const currentStatus = String(application.status || "In review").trim();
    const normalized = currentStatus.toLowerCase().replace(/[ -]+/g, "_");

    statusBox.replaceChildren();
    const label = document.createElement("span");
    label.textContent = "Current status";
    const badge = createStatusBadge(currentStatus);
    statusBox.append(label, badge);

    const fields = [
        ["Reference", reference],
        ["Service", application.service_name || "Service"],
        ["Date submitted", formatDateTime(application.created_at)]
    ];

    details.replaceChildren();
    fields.forEach(([title, value]) => {
        const wrapper = document.createElement("div");
        const term = document.createElement("dt");
        const description = document.createElement("dd");
        term.textContent = title;
        description.textContent = value;
        wrapper.append(term, description);
        details.appendChild(wrapper);
    });

    const messages = {
        pending: "We have received your application. It is waiting to be reviewed.",
        submitted: "We have received your application. It is waiting to be reviewed.",
        in_progress: "Our team is currently working on your application.",
        processing: "Our team is currently working on your application.",
        completed: "Your application has been completed.",
        approved: "Your application has been approved.",
        rejected: "Your application was not approved. Please contact our support team for assistance."
    };

    note.textContent = messages[normalized] ||
        "This is the latest status recorded for your application. Please contact support if you need an update.";

    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
}

function closeApplicationTracking() {
    const dialog = $("application-track-dialog");
    if (!dialog) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
}

["track-dialog-close", "track-dialog-done"].forEach(id => {
    const button = $(id);
    if (button) button.addEventListener("click", closeApplicationTracking);
});

const trackingDialog = $("application-track-dialog");
if (trackingDialog) {
    trackingDialog.addEventListener("click", event => {
        if (event.target === trackingDialog) closeApplicationTracking();
    });
}


/* =========================================
   NOTIFICATIONS
========================================= */

async function loadNotifications() {
    if (!currentUser) return;

    const list = $("notifications-list");
    const count = $("notification-count");

    if (list) {
        list.textContent = "Checking for notifications...";
    }

    try {
        const { data, error } = await supabase
            .from("notifications")
            .select("id,user_id,title,message,is_read,created_at")
            .eq("user_id", currentUser.id)
            .order("created_at", { ascending: false })
            .limit(20);

        if (error) throw error;

        notificationsCache = data || [];

        const unread = notificationsCache.filter(
            item => !item.is_read
        ).length;

        if (count) {
            count.textContent =
                unread > 99 ? "99+" : String(unread);

            count.style.display =
                unread > 0 ? "flex" : "none";
        }

        renderNotifications();

    } catch (error) {
        console.error("Notifications loading error:", error);

        if (list) {
            list.textContent = "Notifications are temporarily unavailable.";
        }
    }
}

function renderNotifications() {
    const list = $("notifications-list");

    if (!list) return;

    list.replaceChildren();

    if (!notificationsCache.length) {
        const empty = document.createElement("p");

        empty.textContent = "You’re all caught up. New notifications will appear here.";

        list.appendChild(empty);

        return;
    }

    notificationsCache.forEach(notification => {
        const item = document.createElement("div");

        item.className = "notification-item";

        const title = document.createElement("strong");

        title.textContent =
            notification.title || "Notification";

        const message = document.createElement("p");

        message.textContent =
            notification.message || "";

        const time = document.createElement("time");

        time.textContent =
            formatDateTime(notification.created_at);

        item.append(title, message, time);

        list.appendChild(item);
    });
}

async function markNotificationsAsRead() {
    if (!currentUser) return;

    const unreadIds = notificationsCache
        .filter(item => !item.is_read)
        .map(item => item.id);

    if (!unreadIds.length) return;

    try {
        const { error } = await supabase
            .from("notifications")
            .update({ is_read: true })
            .eq("user_id", currentUser.id)
            .in("id", unreadIds)
            .eq("is_read", false);

        if (error) throw error;

        notificationsCache = notificationsCache.map(item => ({
            ...item,
            is_read: true
        }));

        if ($("notification-count")) {
            $("notification-count").style.display = "none";
        }

        renderNotifications();

    } catch (error) {
        console.error("Mark notifications as read error:", error);
    }
}

function setupNotificationDropdown() {
    const button = $("notification-button");
    const dropdown = $("notification-dropdown");

    if (!button || !dropdown) return;

    button.setAttribute("aria-expanded", "false");

    button.addEventListener("click", async () => {
        const isOpen = dropdown.classList.toggle("open");

        button.setAttribute(
            "aria-expanded",
            String(isOpen)
        );

        if (isOpen) {
            await markNotificationsAsRead();
        }
    });

    document.addEventListener("click", event => {
        if (
            !button.contains(event.target) &&
            !dropdown.contains(event.target)
        ) {
            dropdown.classList.remove("open");

            button.setAttribute(
                "aria-expanded",
                "false"
            );
        }
    });
}

/* =========================================
   SUBMIT APPLICATION
   Uses secure Supabase RPC.
========================================= */

async function submitApplication(event) {
    event.preventDefault();

    const form = $("app-form");

    if (!currentUser || !selectedService) {
        showMessage(
            "Choose a service before submitting your application.",
            "err",
            "form-msg"
        );

        return;
    }

    const isSuperAdmin = String(currentProfile?.role || "").trim().toLowerCase() === "super_admin";

    const formData = getApplicationFormData();

    if (
        !formData.kegow_acc_number ||
        !formData.agent_location_state ||
        !formData.bvn_no ||
        !formData.bank_name ||
        !formData.account_no ||
        !formData.account_name ||
        !formData.agent_first_name ||
        !formData.last_name ||
        !formData.email ||
        !formData.alternative_email ||
        !formData.phone ||
        !formData.alternative_phone_no ||
        !formData.home_address ||
        !formData.state_of_residence ||
        !formData.date_of_birth ||
        !formData.local_govt ||
        !formData.geo_political_zone
    ) {
        showMessage(
            "Please complete all the fields before submitting your application.",
            "err",
            "form-msg"
        );

        return;
    }

    const emailPattern =
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailPattern.test(formData.email)) {
        showMessage(
            "Enter an email address in the correct format, for example name@example.com.",
            "err",
            "form-msg"
        );

        return;
    }

    if (!emailPattern.test(formData.alternative_email)) {
        showMessage(
            "Enter the alternative email address in the correct format.",
            "err",
            "form-msg"
        );

        return;
    }

    const accountNumberFields = [
        [ /parkway/i.test(String(selectedService.name || "")) ? "Parkway account number" : "Kegow account number", formData.kegow_acc_number ],
        ["Account number", formData.account_no]
    ];

    for (const [label, value] of accountNumberFields) {
        if (!/^\d{10}$/.test(String(value || ""))) {
            showMessage(label + " must contain exactly 10 digits.", "err", "form-msg");
            return;
        }
    }

    const phoneFields = [
        ["Phone number", formData.phone],
        ["Alternative phone number", formData.alternative_phone_no]
    ];

    for (const [label, value] of phoneFields) {
        if (!/^\d{11}$/.test(String(value || ""))) {
            showMessage(label + " must contain exactly 11 digits.", "err", "form-msg");
            return;
        }
    }

    

    const button = form?.querySelector(
        'button[type="submit"]'
    );

    if (button) {
        button.disabled = true;
        button.textContent = "Submitting application...";
    }

    try {
        const { data, error } = await supabase.rpc("submit_application_without_payment", { p_service_id: selectedService.id, p_form_data: formData });
if (error) {
            if (error.code === "23505") {
                const detail = String(error.message || error.details || "");
                if (/email/i.test(detail)) {
                    throw new Error("This email address has already been used. Please enter a different email address.");
                }
                if (/phone/i.test(detail)) {
                    throw new Error("This phone number has already been used. Please enter a different phone number.");
                }
                throw new Error("This email address or phone number has already been used. Please enter new contact details.");
            }
            throw error;
        }

        if (!data) {
            throw new Error(
                "We could not confirm that your application was submitted. Please try again."
            );
        }

        // The application is already safely stored. Send the email receipt
        // separately so an email-provider issue never reverses a valid submission.
        let receiptEmailSent = false;
        try {
            receiptEmailSent = await sendApplicationReceipt(data);
        } catch (emailError) {
            console.warn("Application receipt email could not be sent:", emailError);
        }

        
        clearApplicationDraft();
        

        selectedService = null;

        deactivateApplicationMode();
        document.body.classList.remove("eis-paid-submission-page", "eis-paid-submission-loading");
        $("eis-paid-submission-page")?.remove();
        const completedCategory = activeServiceCategory || "bvn";
        form.reset();
        form.style.display = "none";

        if ($("pay-section")) {
            $("pay-section").style.display = "none";
        }

        showMessage(
            receiptEmailSent
                ? "Your application has been received successfully. A confirmation email has been sent to the email address you provided. You can follow its progress under Your applications."
                : "Your application has been submitted successfully. You can follow its progress under Your applications. We could not send the confirmation email right now.",
            "ok",
            "form-msg"
        );

        await loadApplications();
        showCustomerServiceCategory(completedCategory, false, false);

    } catch (error) {
        console.error("Application submission error:", error);

        const paidError = $("eis-paid-submission-error");
        if (paidError) paidError.textContent = error.message || "We could not submit your application. Check your connection and try again.";
        else showMessage(error.message || "We could not submit your application. Check your connection and try again.", "err", "form-msg");

    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = "Submit application";
        }
        const visibleButton = $("eis-paid-submit-button");
        if (visibleButton) {
            visibleButton.disabled = false;
            visibleButton.textContent = "Submit application";
        }
    }
}

/* =========================================
   LOGOUT
========================================= */

async function logoutUser() {
    const pendingPaidApplication = false;
    if (applicationModeActive && !pendingPaidApplication) {
        showMessage("Complete the application before leaving this page.", "err", "form-msg");
        return;
    }

    // Keep the per-user session draft while a verified payment is awaiting
    // submission so signing out and back in does not lose the paid form.
    if (!pendingPaidApplication) clearTransientFormDraft();

    try {
        const { error } =
            await supabase.auth.signOut({ scope: "local" });

        if (error) throw error;

        window.location.replace("index.html");

    } catch (error) {
        console.error("Logout error:", error);

        alert("Unable to log out. Please try again.");
    }
}

async function logoutAllSessions() {
    const pendingPaidApplication = false;
    if (applicationModeActive && !pendingPaidApplication) {
        setProfileSettingsMessage("profile-session-message", "Complete the application before ending your sessions.", "error");
        return;
    }

    const confirmed = window.confirm(
        "Sign out of EIS Digital Services on every device and browser? You will need to sign in again."
    );
    if (!confirmed) return;

    const button = $("profile-signout-all");
    if (button) {
        button.disabled = true;
        button.textContent = "Signing out...";
    }

    try {
        const { error } = await supabase.auth.signOut({ scope: "global" });
        if (error) throw error;
        // Supabase emits SIGNED_OUT after global revocation; the existing
        // auth listener redirects this browser to the sign-in page.
    } catch (error) {
        console.error("Sign out all sessions error:", error);
        setProfileSettingsMessage(
            "profile-session-message",
            "We could not end all sessions. Check your connection and try again.",
            "error"
        );
        if (button) {
            button.disabled = false;
            button.textContent = "Sign out all devices";
        }
    }
}

/* =========================================
   RESTORE APPLICATION DRAFT
   Drafts NEVER grant payment access.
========================================= */

function restoreApplicationDraft() {
    const key = getDraftKey();
    if (!key) return;
    try {
        const stored = localStorage.getItem(key);
        const safeDraft = stored ? JSON.parse(stored) : null;
        const transientDraft = getTransientFormDraft();
        let draft = safeDraft;
        if (!draft && transientDraft) {
            draft = { version: 8, service_id: transientDraft.service_id, service_name: transientDraft.service_name, form_data: {}, updated_at: transientDraft.updated_at };
        }
        if (draft && ![7, 8].includes(draft.version)) {
            clearApplicationDraft();
            return;
        }
        if (!draft && !transientDraft) return;
        const serviceId = transientDraft?.service_id || draft?.service_id;
        const service = servicesCache.find(item => String(item.id) === String(serviceId));
        if (!service) {
            if (safeDraft) clearApplicationDraft(); else clearTransientFormDraft();
            return;
        }
        const transientMatchesService = Boolean(transientDraft && String(transientDraft.service_id) === String(service.id));
        pendingApplicationDraft = {
            ...(draft || {}),
            service_id: service.id,
            service_name: service.name,
            form_data: { ...(draft?.form_data || {}), ...(transientMatchesService ? transientDraft.form_data : {}) },
            hasTransient: transientMatchesService
        };
    } catch (error) {
        console.error("Draft restoration error:", error);
        clearApplicationDraft();
    }
}

/* =========================================
   INITIALIZE DASHBOARD
========================================= */


/* Restored customer dashboard services, profile, and category handlers. */
async function checkUserSession() {
    try {
        const {
            data: { user },
            error
        } = await supabase.auth.getUser();

        if (error) throw error;

        if (!user) {
            window.location.replace("index.html");
            return false;
        }

        currentUser = user;

        return true;

    } catch (error) {
        console.error("Authentication error:", error);

        window.location.replace("index.html");

        return false;
    }
}

/* =========================================
   DASHBOARD WELCOME STYLE
========================================= */

function applyDashboardWelcomeStyle() {
    if ($("eis-dashboard-welcome-style")) return;

    const style = document.createElement("style");

    style.id = "eis-dashboard-welcome-style";

    style.textContent = `
        /* Welcome panel appearance is controlled by the dashboard stylesheets. */

        #pay-section .eis-payment-box {
            padding: 17px;
            margin: 14px 0;
            border: 1px solid #e3e7eb;
            border-radius: 9px;
            background: #fff;
        }

        #pay-section .eis-payment-label {
            color: #697582;
            font-size: 12px;
            margin-bottom: 7px;
        }

        #pay-section .eis-payment-price {
            color: #20665d;
            font-size: 24px;
            font-weight: 800;
        }

        #pay-section .eis-payment-note {
            margin: 14px 0;
            padding: 13px;
            border-radius: 8px;
            background: #edf6f4;
            color: #45665f;
            font-size: 13px;
            line-height: 1.7;
        }

        #pay-section #btn-pay {
            width: 100%;
            min-height: 48px;
            padding: 13px;
            border-radius: 8px;
            font-weight: 700;
        }

        #pay-section #btn-pay:disabled {
            opacity: .65;
            cursor: wait;
        }

        .eis-payment-success {
            padding: 16px;
            margin-top: 15px;
            border: 1px solid #b8e1c8;
            border-radius: 9px;
            background: #effaf3;
            color: #17683a;
            line-height: 1.7;
        }
    `;

    document.head.appendChild(style);
}

/* =========================================
   CUSTOMER PROFILE
========================================= */

function cleanCustomerName(value) {
    if (typeof value !== "string") return "";

    const name = value.replace(/\s+/g, " ").trim();

    if (!name) return "";

    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name)) {
        return "";
    }

    const placeholders = new Set([
        "customer",
        "user",
        "admin",
        "administrator",
        "unknown",
        "guest",
        "null",
        "undefined",
        "there"
    ]);

    return placeholders.has(name.toLowerCase())
        ? ""
        : name;
}

function joinCustomerName(firstName, lastName) {
    const first = cleanCustomerName(firstName);
    const last = cleanCustomerName(lastName);

    if (!first || !last) return "";

    return `${first} ${last}`.trim();
}

function normalizeCustomerFormData(value) {
    if (!value) return {};

    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);

            return parsed &&
                typeof parsed === "object" &&
                !Array.isArray(parsed)
                ? parsed
                : {};

        } catch {
            return {};
        }
    }

    return typeof value === "object" &&
        !Array.isArray(value)
        ? value
        : {};
}

function getCustomerDisplayName(
    profile,
    user,
    applicationFormData = null
) {
    const metadata = user?.user_metadata || {};

    const application =
        normalizeCustomerFormData(applicationFormData);

    const identityData = (user?.identities || [])
        .map(identity => identity?.identity_data || {});

    const sources = [
        profile || {},
        metadata,
        application,
        ...identityData
    ];

    for (const source of sources) {
        const name = joinCustomerName(
            source.first_name ??
            source.firstName ??
            source.given_name ??
            source.givenName,

            source.last_name ??
            source.lastName ??
            source.family_name ??
            source.familyName ??
            source.surname
        );

        if (name) return name;
    }

    const keys = [
        "full_name",
        "fullName",
        "fullname",
        "display_name",
        "displayName",
        "customer_name",
        "customerName",
        "customer_full_name",
        "customerFullName",
        "name"
    ];

    for (const source of sources) {
        for (const key of keys) {
            const name = cleanCustomerName(source?.[key]);

            if (name) return name;
        }
    }

    return "";
}

async function loadUserProfile() {
    applyDashboardWelcomeStyle();

    if (!currentUser) return;

    const welcome = $("welcome");
    const adminButton = $("nav-admin");

    let verifiedRole = "";

    if (adminButton) {
        adminButton.hidden = true;
        adminButton.classList.remove("is-admin-nav");
    }

    try {
        const { data, error } = await supabase
            .from("profiles")
            .select("*")
            .eq("id", currentUser.id)
            .maybeSingle();

        if (error) throw error;

        currentProfile = data || null;

        verifiedRole = String(data?.role || "")
            .trim()
            .toLowerCase();

    } catch (error) {
        console.error("Profile loading error:", error);

        currentProfile = null;
    }

    let displayName = getCustomerDisplayName(
        currentProfile,
        currentUser
    );

    currentCustomerName = displayName;

    if (welcome) {
        welcome.textContent = displayName
            ? `Welcome back, ${displayName}`
            : "Welcome back";
    }

    if (
        ["admin", "super_admin"].includes(verifiedRole) &&
        adminButton
    ) {
        adminButton.hidden = false;
        adminButton.classList.add("is-admin-nav");
    }
}

/* =========================================
   SERVICES
========================================= */

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[character]);
}

function getServiceDescription() {
    return "Review the service fee and submit your application.";
}

function updateServiceAccountFieldLabel() {
    const label = document.querySelector('label[for="f-kegow-account"]');
    const serviceName = String(selectedService?.name || "");
    const isParkwayService = /parkway/i.test(serviceName);

    if (label) {
        label.textContent = isParkwayService
            ? "PARKWAY ACCOUNT NUMBER:"
            : "KEGOW ACC NUMBER:";
    }

    document.querySelectorAll("[data-provider-promo]").forEach(promo => {
        promo.style.display = promo.dataset.providerPromo === (isParkwayService ? "parkway" : "kegow")
            ? ""
            : "none";
    });
}


/* =========================================
   PROFILE & ACCOUNT SETTINGS
========================================= */

function setProfileSettingsMessage(targetId, message, type = "success") {
    const element = $(targetId);
    if (!element) return;
    element.textContent = message;
    element.dataset.state = type;
}

function populateProfileSettings() {
    if (!currentUser) return;
    const email = $("profile-account-email");
    const fullName = $("profile-full-name");
    const phone = $("profile-phone");
    if (email) email.value = currentUser.email || "";
    if (fullName) fullName.value = currentProfile?.full_name || currentCustomerName || "";
    if (phone) phone.value = currentProfile?.phone || "";
    ["full_name", "phone"].forEach(field => {
        const input = $(field === "full_name" ? "profile-full-name" : "profile-phone");
        const action = document.querySelector('[data-profile-edit="' + field + '"]');
        if (input) input.readOnly = true;
        if (action) action.textContent = "Edit";
    });
}

async function saveProfileField(field, button) {
    if (!currentUser || !["full_name", "phone"].includes(field)) return;
    const input = $(field === "full_name" ? "profile-full-name" : "profile-phone");
    const value = input?.value.trim() || "";
    if (field === "full_name" && !value) {
        setProfileSettingsMessage("profile-details-message", "Please enter your full name.", "error");
        input?.focus();
        return;
    }
    if (field === "phone" && value && !/^[+()\d\s.-]{7,20}$/.test(value)) {
        setProfileSettingsMessage("profile-details-message", "Enter a valid phone number.", "error");
        input?.focus();
        return;
    }

    button.disabled = true;
    button.textContent = "Saving...";
    try {
        const update = field === "full_name" ? { full_name: value } : { phone: value || null };
        const { data, error } = await supabase
            .from("profiles")
            .update(update)
            .eq("id", currentUser.id)
            .select("id, full_name, phone")
            .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("Your profile could not be updated. Please refresh and try again.");

        currentProfile = { ...(currentProfile || {}), ...data };
        if (field === "full_name") {
            currentCustomerName = data.full_name || value;
            const welcome = $("welcome");
            if (welcome) welcome.textContent = "Welcome back, " + currentCustomerName;
        }
        input.readOnly = true;
        button.textContent = "Edit";
        setProfileSettingsMessage("profile-details-message", field === "full_name" ? "Your full name has been saved." : "Your phone number has been saved.");
    } catch (error) {
        console.error("Profile field update error:", error);
        setProfileSettingsMessage("profile-details-message", error.message || "We could not save your changes. Please try again.", "error");
        button.textContent = "Save";
    } finally {
        button.disabled = false;
    }
}

function getPasswordStrength(password) {
    return {
        length: password.length >= 8,
        upper: /[A-Z]/.test(password),
        lower: /[a-z]/.test(password),
        number: /\d/.test(password),
        symbol: /[^A-Za-z0-9]/.test(password)
    };
}

function updatePasswordStrength() {
    const password = $("profile-new-password")?.value || "";
    const rules = getPasswordStrength(password);
    const passed = Object.values(rules).filter(Boolean).length;
    document.querySelectorAll("[data-password-rule]").forEach(item => {
        const valid = Boolean(rules[item.dataset.passwordRule]);
        item.classList.toggle("is-met", valid);
        item.setAttribute("aria-label", item.textContent + (valid ? ", met" : ", not met"));
    });
    const fill = $("profile-password-strength-fill");
    const label = $("profile-password-strength-label");
    const strength = passed === 5 ? "Strong" : passed >= 3 ? "Getting stronger" : password ? "Weak" : "Password strength";
    if (fill) {
        fill.style.width = (passed * 20) + "%";
        fill.dataset.strength = passed === 5 ? "strong" : passed >= 3 ? "medium" : "weak";
    }
    if (label) label.textContent = strength;
    updatePasswordMatch();
}

function updatePasswordMatch() {
    const password = $("profile-new-password")?.value || "";
    const confirmation = $("profile-confirm-password")?.value || "";
    const message = $("profile-password-match");
    if (!message) return;
    if (!confirmation) {
        message.textContent = "Re-enter your new password to confirm it.";
        message.dataset.state = "neutral";
    } else if (password === confirmation) {
        message.textContent = "Passwords match.";
        message.dataset.state = "success";
    } else {
        message.textContent = "Passwords do not match.";
        message.dataset.state = "error";
    }
}

async function updateAccountPassword(event) {
    event.preventDefault();
    if (!currentUser) return;

    const button = $("profile-password-save");
    const currentPassword = $("profile-current-password")?.value || "";
    const password = $("profile-new-password")?.value || "";
    const confirmation = $("profile-confirm-password")?.value || "";

    if (!currentPassword) {
        setProfileSettingsMessage("profile-password-message", "Enter your current password to continue.", "error");
        $("profile-current-password")?.focus();
        return;
    }
    const rules = getPasswordStrength(password);
    if (!Object.values(rules).every(Boolean)) {
        setProfileSettingsMessage("profile-password-message", "Your new password must include an uppercase letter, a lowercase letter, a number and a special character.", "error");
        $("profile-new-password")?.focus();
        return;
    }
    if (password === currentPassword) {
        setProfileSettingsMessage("profile-password-message", "Your new password must be different from your current password.", "error");
        $("profile-new-password")?.focus();
        return;
    }
    if (password !== confirmation) {
        setProfileSettingsMessage("profile-password-message", "The new passwords do not match. Please check and try again.", "error");
        $("profile-confirm-password")?.focus();
        return;
    }

    button.disabled = true;
    button.textContent = "Updating...";
    try {
        const { error } = await supabase.auth.updateUser({
            current_password: currentPassword,
            password
        });
        if (error) throw error;

        $("profile-password-form")?.reset();
        updatePasswordStrength();
        setProfileSettingsMessage("profile-password-message", "Your password has been updated successfully.");
    } catch (error) {
        console.error("Password update error:", error);
        const message = /current password|password.*(incorrect|invalid)|invalid.*password/i.test(error.message || "")
            ? "Your current password is incorrect. Please check it and try again."
            : error.message || "We could not update your password. Please try again.";
        setProfileSettingsMessage("profile-password-message", message, "error");
    } finally {
        button.disabled = false;
        button.textContent = "Update password";
    }
}

function isBvnUserService(name = "") {
    return /(?:android\s+)?(?:kegow|parkway)\s+bvn\s+user\b/i.test(String(name))
        || (/android/i.test(String(name)) && /bvn/i.test(String(name)));
}

function isBvnModificationService(name = "") {
    return /^bvn\b.*(?:modification|\bmod\.?\s*$)/i.test(String(name).trim());
}

function isNinModificationService(name = "") {
    return /^nin\b.*(?:modification|\bmod\.?\s*$)/i.test(String(name).trim());
}

function showCustomerServiceCategory(categoryKey, updateHistory = true, loadData = true) {
    const category = CUSTOMER_SERVICE_CATEGORIES[categoryKey];
    if (!category) return;
    activeServiceCategory = categoryKey;
    if (updateHistory) {
        const nextUrl = new URL(window.location.href);
        nextUrl.hash = `category/${categoryKey}`;
        window.history.pushState({ customerCategory: categoryKey }, "", nextUrl);
    }
    document.body.classList.remove("customer-category-home-state", "customer-category-android-full-page", "customer-category-full-page");
    document.body.classList.add("customer-category-active", "customer-category-full-page");
    $("customer-category-page-title").textContent = category.title;
    $("customer-category-page-description").textContent = category.description;
    $("customer-category-page").hidden = false;
    const workspace = $("service-workspace");
    if (workspace) { workspace.hidden = true; workspace.replaceChildren(); }
    if ($("pay-section")) { $("pay-section").hidden = true; $("pay-section").style.display = "none"; }
    if ($("app-form")) $("app-form").style.display = "none";
    if ($("generic-service-form")) $("generic-service-form").style.display = "none";
    if (selectedService && !category.matches(selectedService.name || "")) {
        selectedService = null;
        
    }
    if (loadData) {
        loadServices()
            .then(() => loadApplications())
            .catch(error => console.error("Customer category loading error:", error));
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function returnToCustomerCategories(updateHistory = true) {
    if (applicationModeActive) return;
    if (updateHistory) {
        const nextUrl = new URL(window.location.href);
        nextUrl.hash = "";
        window.history.pushState({ customerCategory: null }, "", nextUrl);
    }
    activeServiceCategory = null;
    selectedService = null;
    
    if ($("app-form")) $("app-form").style.display = "none";
    if ($("generic-service-form")) $("generic-service-form").style.display = "none";
    if ($("pay-section")) { $("pay-section").hidden = true; $("pay-section").style.display = "none"; }
    if ($("service-workspace")) { $("service-workspace").hidden = true; $("service-workspace").replaceChildren(); }
    document.body.classList.remove("customer-category-active", "customer-category-android-full-page", "customer-category-full-page");
    document.body.classList.add("customer-category-home-state");
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function getCustomerRouteFromHash() {
    const hash = window.location.hash;
    const serviceMatch = hash.match(/^#service\/(android|bvn|nin)\/([a-zA-Z0-9_-]+)$/);
    if (serviceMatch) {
        return { category: serviceMatch[1], serviceId: serviceMatch[2] };
    }
    const categoryMatch = hash.match(/^#category\/(android|bvn|nin)$/);
    return categoryMatch ? { category: categoryMatch[1], serviceId: null } : null;
}

async function restoreCustomerRoute(route) {
    if (!route) {
        returnToCustomerCategories(false);
        return;
    }
    showCustomerServiceCategory(route.category, false, false);
    await loadServices();
    if (route.serviceId) {
        const service = servicesCache.find(item => String(item.id) === route.serviceId);
        if (service && CUSTOMER_SERVICE_CATEGORIES[route.category].matches(String(service.name || ""))) {
            openServiceWorkspace(service, false, false);
        } else {
            const categoryUrl = new URL(window.location.href);
            categoryUrl.hash = `category/${route.category}`;
            history.replaceState({ customerCategory: route.category }, "", categoryUrl);
        }
    }
}

function initCustomerServiceCategories() {
    document.querySelectorAll("[data-service-category]").forEach(button => {
        button.addEventListener("click", () => showCustomerServiceCategory(button.dataset.serviceCategory));
    });
    $("customer-category-back")?.addEventListener("click", () => {
        returnToCustomerCategories(true);
    });
    window.addEventListener("popstate", () => {
        restoreCustomerRoute(getCustomerRouteFromHash()).catch(error => {
            console.error("Customer route restoration error:", error);
        });
    });
    const initialRoute = getCustomerRouteFromHash();
    if (initialRoute) {
        window.__eisInitialCustomerRoute = initialRoute;
        window.__eisInitialCustomerCategory = initialRoute.category;
    }
}

async function loadServices() {
    const container = $("services-container");

    if (!container) return;

    const servicesHeading = $("available-services-heading");
    if (servicesHeading) {
        servicesHeading.textContent = activeServiceCategory === "android"
            ? "BVN User Services"
            : activeServiceCategory === "bvn"
                ? "BVN Modifications"
                : activeServiceCategory === "nin"
                    ? "NIN Modifications"
                    : "Available Services";
    }

    container.textContent = "Loading services...";

    try {
        const { data, error } = await supabase
            .from("services")
            .select("id,name,price,form_schema,form_schema_version")
            .order("created_at", { ascending: false });

        if (error) throw error;

        const services = data || [];
        const visibleServices = activeServiceCategory
            ? services.filter(service => CUSTOMER_SERVICE_CATEGORIES[activeServiceCategory].matches(String(service.name || "")))
            : [];


        // Keep the loaded services available for payment restoration.
        servicesCache = services;
        updateCustomerApplicationServiceFilter();

        container.replaceChildren();

        if (!visibleServices.length) {
            container.textContent =
                "No services are currently available in this category.";

            return;
        }

        visibleServices.forEach(service => {
            const card = document.createElement("article");

            card.className = "service-card";
            card.dataset.serviceId = String(service.id);

            const title = document.createElement("h3");

            const rawServiceName = String(service.name || "Service").trim();
            // Display the configured service name exactly as saved by the admin.
            // This keeps the customer cards consistent with the Admin service list.
            title.textContent = rawServiceName;
            title.style.setProperty("color", "#0f8f83", "important");

            const description = document.createElement("div");

            description.className = "service-description";

            description.textContent = getServiceDescription();

            const price = document.createElement("p");

            price.textContent = formatCurrency(service.price);

            let nibssLogo = null;
            if (["android", "bvn", "nin"].includes(activeServiceCategory)) {
                card.classList.add("has-nibss-logo");
                if (activeServiceCategory === "nin") card.classList.add("has-nimc-logo");
                nibssLogo = document.createElement("img");
                nibssLogo.className = "service-nibss-logo";
                nibssLogo.src = activeServiceCategory === "nin"
                    ? "https://nimc.gov.ng/logo.svg"
                    : "https://nibss-plc.com.ng/wp-content/uploads/2023/08/NIBSS-logo.png";
                nibssLogo.alt = activeServiceCategory === "nin" ? "NIMC" : "NIBSS";
                nibssLogo.loading = "lazy";
                nibssLogo.decoding = "async";
            }

            const button = document.createElement("button");

            button.type = "button";
            button.textContent = "View service";

            card.tabIndex = 0;
            card.setAttribute("aria-label", `Select ${service.name || "service"}`);
            card.addEventListener("click", event => {
                if (event.target.closest("button")) return;
                openServiceWorkspace(service);
            });
            card.addEventListener("keydown", event => {
                if (event.target !== card || !["Enter", " "].includes(event.key)) return;
                event.preventDefault();
                openServiceWorkspace(service);
            });

            button.addEventListener("click", () => {
                openServiceWorkspace(service);
            });

            card.append(
                title,
                description,
                price,
                ...(nibssLogo ? [nibssLogo] : []),
                button
            );

            container.appendChild(card);
        });

    } catch (error) {
        console.error("Services loading error:", error);

        container.textContent =
            "We could not load the services. Refresh the page to try again.";
    }
}

function openServiceWorkspace(service, shouldScroll = true, updateHistory = true) {
    if (!service || applicationModeActive) return;
    selectedService = service;
    if (updateHistory && activeServiceCategory) {
        const nextUrl = new URL(window.location.href);
        nextUrl.hash = `service/${activeServiceCategory}/${encodeURIComponent(String(service.id))}`;
        history.pushState({ customerCategory: activeServiceCategory, customerService: String(service.id) }, "", nextUrl);
    }
    const workspace = $("service-workspace");
    if (!workspace) {
        selectService(service);
        return;
    }

    const serviceName = String(service.name || "Service");
    const workspaceTitle = serviceName;
    const feeAmount = formatCurrency(service.price);
    const supportedForm = isBvnUserService(serviceName) || (Array.isArray(service.form_schema) && service.form_schema.length > 0);

    workspace.hidden = false;
    workspace.setAttribute("role", "dialog");
    workspace.setAttribute("aria-modal", "false");
    workspace.setAttribute("aria-labelledby", "service-workspace-title");
    workspace.innerHTML = `
        <div class="service-workspace-head">
            <div class="service-workspace-heading">
                <span class="service-workspace-eyebrow">Payment</span>
                <h3 id="service-workspace-title">${escapeHTML(workspaceTitle)}</h3>
            </div>
            <button type="button" class="customer-category-back service-workspace-back" id="close-service-workspace" aria-label="Back to services"><svg class="customer-category-back-icon" aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none"><path d="M12.5 4.5 7 10l5.5 5.5M7.5 10H17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Back</span></button>
        </div>
        <div class="service-workspace-summary" aria-label="Amount to pay ${escapeHTML(feeAmount)}">
            <div class="service-workspace-summary-row service-workspace-summary-total">
                <span>Amount to pay</span>
                <strong>${escapeHTML(feeAmount)}</strong>
            </div>
            <p class="service-workspace-summary-note">One-time payment for this application</p>
        </div>
        <div class="service-workspace-payment-note">
            <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.8" y="5" width="14.4" height="10.5" rx="2"/><path d="M3 8.5h14M6 12h3"/></svg>
            <span>Payment is required before you can complete and submit the application.</span>
        </div>
        <div class="service-workspace-actions">
            <button type="button" class="service-workspace-primary" id="start-service-application" ${supportedForm ? "" : "disabled"}>
                Proceed to payment
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>
            </button>
        </div>
        <div class="service-workspace-trust">
            <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4" y="9" width="12" height="8" rx="1.8"/><path d="M6.5 9V6.5a3.5 3.5 0 0 1 7 0V9"/></svg>
            <span>Secure and encrypted payment</span>
        </div>
    `;

    workspace.querySelector("#close-service-workspace")?.addEventListener("click", () => {
        workspace.hidden = true;
        workspace.replaceChildren();
        workspace.removeAttribute("role");
        workspace.removeAttribute("aria-modal");
        workspace.removeAttribute("aria-labelledby");
        if (activeServiceCategory) {
            const categoryUrl = new URL(window.location.href);
            categoryUrl.hash = `category/${activeServiceCategory}`;
            history.replaceState({ customerCategory: activeServiceCategory }, "", categoryUrl);
        }
    });
    workspace.querySelector("#start-service-application")?.addEventListener("click", () => selectService(service));

    document.querySelectorAll("#services-container .service-card").forEach(card => {
        const active = card.dataset.serviceId === String(service.id);
        card.classList.toggle("is-selected", active);
        card.setAttribute("aria-current", active ? "true" : "false");
    });
    if (shouldScroll) workspace.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
}
/* =========================================
   SELECT SERVICE
========================================= */

async function initializeDashboard() {
    initCustomerServiceCategories();
    const authenticated = await checkUserSession();

    if (!authenticated) return;

    const initialCustomerRoute = window.__eisInitialCustomerRoute || null;
    delete window.__eisInitialCustomerRoute;
    delete window.__eisInitialCustomerCategory;
    const callbackUrl = new URL(window.location.href);
    const hasPaymentReturn = Boolean(callbackUrl.searchParams.get("reference") || callbackUrl.searchParams.get("trxref") || getSavedPaymentReference());
    if (hasPaymentReturn) {
        if (initialCustomerRoute?.category) activeServiceCategory = initialCustomerRoute.category;
        document.body.classList.add("eis-paid-submission-loading");
        if (!$("eis-paid-submission-loading-style")) {
            const loadingStyle = document.createElement("style");
            loadingStyle.id = "eis-paid-submission-loading-style";
            loadingStyle.textContent = "body.eis-paid-submission-loading .site-header{display:none!important}body.eis-paid-submission-loading .dashboard-main{min-height:100dvh;display:grid;place-items:center}body.eis-paid-submission-loading .dashboard-main>*{visibility:hidden!important}";
            document.head.appendChild(loadingStyle);
        }
    }
    if (initialCustomerRoute && !hasPaymentReturn) {
        // Restore the category shell before loading data; the selected service
        // workspace is restored after the service list has been fetched.
        showCustomerServiceCategory(initialCustomerRoute.category, false, false);
    }

    setupNotificationDropdown();

    const form = $("app-form");

    if (form) {
        form.addEventListener(
            "submit",
            submitApplication
        );

        // Keep account and phone fields numeric and enforce their exact lengths.
        form.addEventListener("input", event => {
            const numericLimits = {
                kegow_acc_number: 10,
                account_no: 10,
                phone: 11,
                alternative_phone_no: 11
            };
            const field = event.target;
            const limit = numericLimits[field?.name];
            if (limit) {
                field.value = field.value.replace(/\D/g, "").slice(0, limit);
            }
            saveApplicationDraft();
            saveTransientFormDraft();
        });
        form.addEventListener("change", () => {
            saveApplicationDraft();
            saveTransientFormDraft();
        });

        form.style.display = "none";
    }

    $("nav-logout")?.addEventListener(
        "click",
        logoutUser
    );

    const profileSettingsDialog = $("profile-settings-dialog");
    $("open-profile-settings")?.addEventListener("click", () => {
        if (profileSettingsDialog && !profileSettingsDialog.open) profileSettingsDialog.showModal();
    });
    $("profile-settings-close")?.addEventListener("click", () => profileSettingsDialog?.close());
    profileSettingsDialog?.addEventListener("click", (event) => {
        if (event.target === profileSettingsDialog) profileSettingsDialog.close();
    });

    $("profile-details-form")?.addEventListener("click", event => {
        const button = event.target.closest("[data-profile-edit]");
        if (!button || button.disabled) return;
        const field = button.dataset.profileEdit;
        const input = $(field === "full_name" ? "profile-full-name" : "profile-phone");
        if (!input) return;
        if (input.readOnly) {
            input.readOnly = false;
            button.textContent = "Save";
            setProfileSettingsMessage("profile-details-message", "");
            input.focus();
        } else {
            saveProfileField(field, button);
        }
    });
    $("profile-password-form")?.addEventListener("submit", updateAccountPassword);
    $("generic-service-form")?.addEventListener("submit", submitGenericServiceApplication);
    // Persist safe generic-form fields as customers type, matching the
    // existing legacy application form's draft behaviour.
    $("generic-service-form")?.addEventListener("input", () => {
        saveApplicationDraft();
        saveTransientFormDraft();
    });
    $("generic-service-form")?.addEventListener("change", () => {
        saveApplicationDraft();
        saveTransientFormDraft();
    });
    $("profile-signout-all")?.addEventListener("click", logoutAllSessions);
    $("profile-new-password")?.addEventListener("input", updatePasswordStrength);
    $("profile-confirm-password")?.addEventListener("input", updatePasswordMatch);

    if ($("pay-section")) {
        $("pay-section").style.display = "none";
    }

    await loadUserProfile();
    populateProfileSettings();
    $("customer-application-service-filter")?.addEventListener("change", loadApplications);

    // Applications Overview depends on the category's service list when a
    // category URL is opened directly. Load services first to avoid a race
    // that previously produced empty Overview counts on Android/mobile.
    await loadServices();
    if (initialCustomerRoute?.serviceId) {
        const routeService = servicesCache.find(item => String(item.id) === initialCustomerRoute.serviceId);
        if (routeService && CUSTOMER_SERVICE_CATEGORIES[initialCustomerRoute.category]?.matches(String(routeService.name || ""))) {
            openServiceWorkspace(routeService, false, false);
        } else {
            const categoryUrl = new URL(window.location.href);
            categoryUrl.hash = `category/${initialCustomerRoute.category}`;
            history.replaceState({ customerCategory: initialCustomerRoute.category }, "", categoryUrl);
        }
    }
    await Promise.all([
        loadApplications(),
        loadNotifications()
    ]);

    restoreApplicationDraft();

    
}

/* =========================================
   AUTH STATE
========================================= */

supabase.auth.onAuthStateChange(event => {
    if (event === "SIGNED_OUT") {
        // Do not erase a paid application draft on auth expiry or sign-out;
        // it is isolated by the customer's user ID in sessionStorage.
        window.location.replace("index.html");
    }
});

initializeDashboard();

/* =========================================
   PUBLIC DASHBOARD METHODS
========================================= */

window.EISDashboard = {
    loadServices,
    loadApplications,
    loadNotifications,
    loadUserProfile,
    selectService,
    openServiceWorkspace,
    logoutUser,
    saveApplicationDraft,
    clearApplicationDraft,
    formatCurrency,
    formatDate,
    };
