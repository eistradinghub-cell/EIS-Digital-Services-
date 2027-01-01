import { supabase } from "./supabase.js";
import { setupVerificationReconciliation, loadVerificationReconciliation } from "./features/admin/verification-reconciliation.js?v=3";
const $ = (id) => document.getElementById(id);
let currentUser = null;
let currentProfile = null;
let currentAdminSession = null;
let adminAccessVerified = false;
const SUPER_ADMIN_SERVICE_TYPES = {
  "NIN Basic Verification":"nin",
  "NIN Advanced Verification":"nin",
  "BVN Basic Verification":"bvn",
  "BVN Advanced Verification":"bvn",
  "BVN Advanced Verification (V2)":"bvn",
  "NIN Retrieval":"nin_retrieval",
  "BVN Retrieval":"bvn_retrieval",
  "NIN IPE Clearance":"nin_ipe",
  "NIN Personalisation":"nin_personalisation",
  "Regular NIN Slip (S701)":"nin_slip",
  "Standard NIN Slip (S702)":"nin_slip",
  "Premium NIN Slip (S703)":"nin_slip",
  "VNIN Slip (S704)":"nin_slip",
  "BVN Plastic ID (S705)":"bvn_slip",
  "BVN Standard Slip (S706)":"bvn_slip",
  "BVN Premium Slip (S707)":"bvn_slip",
  "BVN VIP Slip (S708)":"bvn_slip",
  "CAC Corporate Verification":"cac",
  "TIN Individual Verification":"tin",
  "TIN Corporate Verification":"tin_corporate"
};
let superAdminWalletServiceRows = [];
let superAdminDemoAvailableBalance = 0;

let applicationsCache = [];
let paymentsCache = [];
let customersCache = [];
let customersPage = 1;
let customersTotal = 0;
let customerLoadSequence = 0;
const CUSTOMERS_PAGE_SIZE = 10;
let paymentsPage = 1;
let paymentsTotal = 0;
let paymentLoadSequence = 0;
const PAYMENTS_PAGE_SIZE = 10;
let reportsLoadSequence = 0;
let reportsExportSnapshot = null;
let auditLoadSequence = 0;
let auditPage = 1;
let auditHasNextPage = false;
const AUDIT_PAGE_SIZE = 25;
let servicesCache = [];
let serviceAvailabilityRows = [];
let conversationsCache = [];
let serviceUnreadCounts = new Map();
let serviceUnreadLatestAt = new Map();
let currentConversation = null;
let currentChatMessages = [];
let conversationLoadSequence = 0;
let chatMessageLoadSequence = 0;
let conversationReloadTimer = null;
let chatMessagesReloadTimer = null;
let realtimeChannels = [];
let noticeTimer = null;
let isSendingMessage = false;
let overviewAttentionLoadSequence = 0;
let overviewAttentionRequests = [];

function escapeHTML(value) {
return String(value ?? "").replace(/[&<>"']/g, char => ({
"&": "&amp;",
"<": "&lt;",
">": "&gt;",
'"': "&quot;",
"'": "&#039;"
})[char]);
}

function formatCurrency(amount) {
const number = Number(amount || 0);
return "₦" + number.toLocaleString("en-NG", {
minimumFractionDigits: 0,
maximumFractionDigits: 2
});
}

function formatDate(value) {
if (!value) return "Date unavailable";
const date = new Date(value);
if (Number.isNaN(date.getTime())) {
return "Date unavailable";
}
return date.toLocaleString("en-NG", {
dateStyle: "medium",
timeStyle: "short",
hour12: true
}).replace(/\b(am|pm)\b/i, part => part.toUpperCase());
}

function formatShortDate(value) {
if (!value) return "";
const date = new Date(value);
if (Number.isNaN(date.getTime())) return "";
return date.toLocaleDateString("en-NG", {
day: "numeric",
month: "short",
year: "numeric"
});
}

function normalizeStatus(status) {
return String(status || "In review")
.trim()
.toLowerCase()
.replace(/\s+/g, "_");
}

function showNotice(message, type = "success") {
const notice = $("admin-message");
if (!notice) return;
clearTimeout(noticeTimer);
notice.textContent = message;
notice.className = "admin-notice " + type;
notice.hidden = false;
// Keep the administrator at the current application card.
 // Do not scroll the page to the notice; that can jump the list back to the first application.
noticeTimer = setTimeout(() => {
notice.hidden = true;
}, 6000);
}

function setLoading(elementId, message = "Loading...") {
const element = $(elementId);
if (!element) return;
element.innerHTML = `
<div class="admin-loading">
${escapeHTML(message)}
</div>
`;
}

function showError(elementId, message) {
const element = $(elementId);
if (!element) return;
element.innerHTML = `
<div class="admin-error">
${escapeHTML(message)}
</div>
`;
}

function showEmpty(elementId, message) {
const element = $(elementId);
if (!element) return;
element.innerHTML = `
<div class="admin-empty">
${escapeHTML(message)}
</div>
`;
}

function getInitials(name) {
const value = String(name || "Admin").trim();
return value
.split(/\s+/)
.slice(0, 2)
.map(part => part.charAt(0).toUpperCase())
.join("") || "A";
}

function getCustomerName(profile, fallback = "Customer") {
return profile?.full_name?.trim() || fallback;
}

function getFormValue(formData, key) {
if (!formData || typeof formData !== "object") {
return "";
}
return formData[key] ?? "";
}

function setupArewaSmartPanel() {
    const accountButton = $("arewa-account-check");
    const catalogButton = $("arewa-catalog-check");
    const refreshButton = $("arewa-refresh-requests");
    const sortControl = $("arewa-queue-sort");
    if (sortControl && sortControl.dataset.ready !== "true") {
        sortControl.dataset.ready = "true";
        sortControl.addEventListener("change", () => renderArewaVerificationQueue());
    }
    if (accountButton && accountButton.dataset.ready !== "true") {
        accountButton.dataset.ready = "true";
        accountButton.addEventListener("click", () => runArewaSmartCheck("account_check"));
    }
    if (catalogButton && catalogButton.dataset.ready !== "true") {
        catalogButton.dataset.ready = "true";
        catalogButton.addEventListener("click", () => runArewaSmartCheck("catalog"));
    }
    if (refreshButton && refreshButton.dataset.ready !== "true") {
        refreshButton.dataset.ready = "true";
        refreshButton.addEventListener("click", loadArewaVerificationQueue);
    }

    const dialog = $("arewa-settlement-dialog");
    $("arewa-settlement-cancel")?.addEventListener("click", () => dialog?.close());
    dialog?.addEventListener("click", event => {
        if (event.target === dialog) dialog.close();
    });
    $("arewa-settlement-form")?.addEventListener("submit", submitArewaManualSettlement);
    loadArewaVerificationQueue();
}

function setArewaQueueMessage(text, isError = false) {
    const feedback = $("arewa-verification-queue-feedback");
    if (!feedback) return;
    feedback.textContent = text;
    feedback.hidden = !text;
    feedback.dataset.state = isError ? "error" : "success";
}

function arewaCurrency(value) {
    return new Intl.NumberFormat("en-NG", {
        style: "currency", currency: "NGN", maximumFractionDigits: 2
    }).format(Number(value) || 0);
}

let arewaVerificationQueueRows = [];

function renderArewaVerificationQueue(rows = arewaVerificationQueueRows) {
    const container = $("arewa-verification-queue-list");
    const sort = $("arewa-queue-sort");
    const count = $("arewa-queue-count");
    const direction = sort?.value === "oldest" ? 1 : -1;
    const sortedRows = [...rows].sort((a, b) => {
        const aDate = Date.parse(a.created_at || "") || 0;
        const bDate = Date.parse(b.created_at || "") || 0;
        return (aDate - bDate) * direction;
    });
    if (count) count.textContent = sortedRows.length.toLocaleString() + (sortedRows.length === 1 ? " request" : " requests");
    if (!container) return;
    container.replaceChildren();
    if (!sortedRows.length) {
        const empty = document.createElement("p");
        empty.className = "maintenance-mode-updated";
        empty.textContent = "No verification requests need reconciliation.";
        container.append(empty);
        return;
    }

    sortedRows.forEach(row => {
        const card = document.createElement("article");
        card.className = "arewa-queue-row";
        const details = document.createElement("div");
        const title = document.createElement("h4");
        title.textContent = row.service_name || "Identity verification";
        const meta = document.createElement("div");
        meta.className = "arewa-queue-meta";
        const values = [
            row.customer_name || "Customer",
            row.customer_email || "",
            "Customer charge: " + arewaCurrency(row.charged_amount),
            row.wallet_charged ? "EIS wallet debit: confirmed" : "EIS wallet debit: not recorded",
            row.created_at ? formatDate(row.created_at) : "",
            row.provider_reference ? "Provider ref: " + row.provider_reference : "",
            row.provider_transaction_ref ? "Provider transaction: " + row.provider_transaction_ref : "",
            row.last_provider_status ? "Provider status: " + row.last_provider_status : "Provider status: not confirmed",
            "Automatic checks: " + String(row.provider_check_attempts || 0),
            "Result JSON: " + (row.has_result_json ? "saved" : "not saved"),
            "PDF: " + (row.has_pdf ? "saved" : "not saved"),
            row.progress_message || "",
            row.failure_code ? "Reason: " + row.failure_code : ""
        ].filter(Boolean);
        values.forEach(value => {
            const span = document.createElement("span");
            span.textContent = value;
            meta.append(span);
        });
        const status = document.createElement("span");
        status.className = "arewa-queue-status";
        status.textContent = row.status || "unknown";
        details.append(title, meta, status);

        const actions = document.createElement("div");
        actions.className = "arewa-queue-actions";
        if (row.status === "unknown") {
            const canSettle = row.has_result_json && (
                !["nin_slip", "bvn_slip"].includes(String(row.service_type || "")) || row.has_pdf
            );
            if (canSettle) {
                const settle = document.createElement("button");
                settle.type = "button";
                settle.textContent = "Settle completed";
                settle.addEventListener("click", () => {
                    $("arewa-settlement-request-id").value = row.id;
                    $("arewa-settlement-cost").value = row.provider_cost ?? "";
                    $("arewa-settlement-reference").value = row.provider_reference || row.provider_transaction_ref || "";
                    $("arewa-settlement-message").hidden = true;
                    $("arewa-settlement-dialog")?.showModal();
                });
                actions.append(settle);
            } else {
                const waiting = document.createElement("span");
                waiting.textContent = "Waiting for verified result" + (["nin_slip", "bvn_slip"].includes(String(row.service_type || "")) ? " and PDF" : "");
                waiting.style.cssText = "color:#758187;font-size:11px";
                actions.append(waiting);
            }
            if (row.wallet_charged) {
                const refund = document.createElement("button");
                refund.type = "button";
                refund.className = "arewa-refund-button";
                refund.textContent = "Refund EIS debit";
                refund.addEventListener("click", async () => {
                    const confirmed = window.confirm(
                        "Confirm from the provider account that this request failed and no result was delivered. Refund the recorded EIS wallet debit to the customer?"
                    );
                    if (confirmed) await resolveArewaVerification("admin_refund", row.id);
                });
                actions.append(refund);
            } else {
                const noRefund = document.createElement("span");
                noRefund.textContent = "No EIS debit to refund";
                noRefund.style.cssText = "color:#758187;font-size:11px";
                actions.append(noRefund);
            }
        } else if (row.status === "processing") {
            const ageMinutes = row.created_at ? (Date.now() - Date.parse(row.created_at)) / 60000 : 0;
            if (Number.isFinite(ageMinutes) && ageMinutes >= 5) {
                const review = document.createElement("button");
                review.type = "button";
                review.textContent = "Move to manual review";
                review.addEventListener("click", async () => {
                    const confirmed = window.confirm("This request has been processing for more than five minutes. Move it to manual review so you can check the provider account?");
                    if (confirmed) await resolveArewaVerification("admin_mark_unknown", row.id);
                });
                actions.append(review);
            } else {
                const waiting = document.createElement("span");
                waiting.textContent = "Awaiting provider response";
                waiting.style.cssText = "color:#758187;font-size:11px";
                actions.append(waiting);
            }
        } else {
            const waiting = document.createElement("span");
            waiting.textContent = "Awaiting provider response";
            waiting.style.cssText = "color:#758187;font-size:11px";
            actions.append(waiting);
        }
        card.append(details, actions);
        container.append(card);
    });
}

async function invokeArewaAdminAction(body) {
    const { data, error } = await supabase.functions.invoke("arewasmart-verification", { body });
    if (error) {
        let detail = null;
        try { detail = await error.context?.json(); } catch (_) {}
        throw new Error(detail?.error || detail?.message || error.message || "Administrator action failed.");
    }
    if (!data?.success) throw new Error(data?.error || "Administrator action failed.");
    return data;
}

async function loadArewaVerificationQueue() {
    const container = $("arewa-verification-queue-list");
    const button = $("arewa-refresh-requests");
    const role = String(currentProfile?.role || "").toLowerCase();
    if (!container || !currentUser || !["admin", "super_admin"].includes(role)) return;
    if (button) { button.disabled = true; button.textContent = "Refreshing…"; }
    setArewaQueueMessage("");
    try {
        const data = await invokeArewaAdminAction({ action: "admin_list" });
        arewaVerificationQueueRows = Array.isArray(data.requests) ? data.requests : [];
        renderArewaVerificationQueue();
    } catch (error) {
        setArewaQueueMessage(error.message || "Could not load verification requests.", true);
        container.textContent = "Verification request list is unavailable.";
    } finally {
        if (button) { button.disabled = false; button.textContent = "Refresh requests"; }
    }
}

async function resolveArewaVerification(action, requestId, extra = {}) {
    setArewaQueueMessage(action === "admin_refund" ? "Processing wallet refund…" : "Settling completed verification…");
    try {
        await invokeArewaAdminAction({ action, request_id: requestId, ...extra });
        await loadArewaVerificationQueue();
        setArewaQueueMessage(action === "admin_refund"
            ? "The customer wallet has been refunded."
            : "The verification has been settled successfully.");
        return true;
    } catch (error) {
        setArewaQueueMessage(error.message || "The request could not be reconciled.", true);
        return false;
    }
}

async function submitArewaManualSettlement(event) {
    event.preventDefault();
    const requestId = $("arewa-settlement-request-id")?.value;
    const providerCost = Number($("arewa-settlement-cost")?.value);
    const providerReference = String($("arewa-settlement-reference")?.value || "").trim();
    const message = $("arewa-settlement-message");
    if (!requestId || !Number.isFinite(providerCost) || providerCost < 0) {
        if (message) {
            message.textContent = "Enter a valid provider cost.";
            message.hidden = false;
        }
        return;
    }
    const button = $("arewa-settlement-confirm");
    if (button) { button.disabled = true; button.textContent = "Settling…"; }
    try {
        const resolved = await resolveArewaVerification("admin_complete", requestId, {
            provider_cost: providerCost,
            provider_reference: providerReference
        });
        if (resolved) $("arewa-settlement-dialog")?.close();
    } finally {
        if (button) { button.disabled = false; button.textContent = "Confirm settlement"; }
    }
}

function getArewaCatalogItems(value, depth = 0) {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== "object" || depth > 5) return [];
    const preferred = ["data", "slips", "services", "catalog", "items", "results"];
    for (const key of preferred) {
        if (Object.prototype.hasOwnProperty.call(value, key)) {
            const found = getArewaCatalogItems(value[key], depth + 1);
            if (found.length) return found;
        }
    }
    for (const child of Object.values(value)) {
        const found = getArewaCatalogItems(child, depth + 1);
        if (found.length) return found;
    }
    return [];
}

async function runArewaSmartCheck(action) {
    const isCatalog = action === "catalog";
    const button = $(isCatalog ? "arewa-catalog-check" : "arewa-account-check");
    const feedback = $(isCatalog ? "arewa-catalog-feedback" : "arewa-account-feedback");
    const status = $("arewa-connection-status");
    if (!button || button.disabled) return;

    const role = String(currentProfile?.role || "").toLowerCase();
    if (!currentUser || !["admin", "super_admin"].includes(role)) {
        if (feedback) {
            feedback.textContent = "Administrator permission is required.";
            feedback.hidden = false;
        }
        return;
    }

    button.disabled = true;
    const originalLabel = isCatalog ? "Check NIN slip catalog" : "Check balance & prices";
    button.textContent = isCatalog ? "Checking catalog..." : "Checking...";
    if (feedback) {
        feedback.textContent = isCatalog
            ? "Loading the provider slip catalog securely..."
            : "Checking the provider account securely...";
        feedback.hidden = false;
    }
    // The catalog is a separate read-only lookup; it must not change
    // the wallet/pricing connection state shown in the main card.
    if (!isCatalog && status) {
        status.textContent = "Checking";
        status.dataset.state = "checking";
    }
    if (!isCatalog) {
        const balanceNode = $("arewa-wallet-balance");
        const walletNode = $("arewa-wallet-status");
        const pricesNode = $("arewa-prices-status");
        const checkedNode = $("arewa-checked-at");
        const pricesList = $("arewa-prices-list");
        if (balanceNode) balanceNode.textContent = "Checking...";
        if (walletNode) walletNode.textContent = "Checking...";
        if (pricesNode) pricesNode.textContent = "Checking...";
        if (checkedNode) checkedNode.textContent = "Waiting for response...";
        if (pricesList) {
            pricesList.hidden = true;
            pricesList.replaceChildren();
        }
    }

    try {
        const { data, error } = await supabase.functions.invoke("arewa-nin-slips", {
            body: { action }
        });
        if (error) throw error;
        // Account diagnostics are useful even when only one provider endpoint fails.
        // Do not discard successful wallet/pricing data because the sibling check failed.
        if (!data || (isCatalog && data.success === false)) {
            throw new Error(data?.error || "The provider check did not complete.");
        }
        if (!isCatalog && !Array.isArray(data.checks)) {
            throw new Error(data.error || "The provider returned an unexpected account-check response.");
        }

        if (isCatalog) {
            const items = getArewaCatalogItems(data.catalog);
            const container = $("arewa-catalog-list");
            if (!items.length) {
                if (container) {
                    container.textContent = "The provider responded, but its slip catalog did not contain a readable service list.";
                    container.hidden = false;
                }
                if (feedback) {
                    feedback.textContent = "Catalog endpoint responded. No customer request or transaction was submitted.";
                    feedback.hidden = false;
                }
                return;
            }

            const rows = items.map(item => {
                const code = item?.field_code ?? item?.code ?? item?.service_code ?? "";
                const name = item?.slip_name ?? item?.name ?? item?.service_name ?? "Slip service";
                const verification = item?.verification_type ?? "";
                const price = item?.price_ngn ?? item?.price ?? item?.amount;
                const availability = item?.status ?? (item?.available === true ? "Available" : "Status not supplied");
                const details = [code ? String(code) : "", verification ? String(verification) : ""].filter(Boolean).join(" · ");
                const premium = String(code).toUpperCase() === "S703";
                return "<div class='admin-setting-item" + (premium ? " arewa-premium-slip-row" : "") + "'>" +
                    "<span>" + escapeHTML(name) + (details ? "<small>" + escapeHTML(details) + "</small>" : "") +
                    "<small>" + escapeHTML(availability) + "</small></span>" +
                    "<strong>" + (price === undefined || price === null ? "Price unavailable" : escapeHTML(formatCurrency(price))) + "</strong></div>";
            }).join("");

            if (container) {
                container.innerHTML = "<strong>Arewa Smart slip catalog</strong><div class='admin-settings-grid'>" + rows + "</div>";
                container.hidden = false;
            }
            const premiumItem = items.find(item => String(item?.field_code ?? item?.code ?? item?.service_code ?? "").toUpperCase() === "S703");
            if (feedback) {
                feedback.textContent = premiumItem
                    ? "S703 Premium NIN Slip is listed in the provider catalog. This confirms catalog availability only; no slip was generated."
                    : "Catalog loaded, but S703 Premium NIN Slip was not found. No customer request or transaction was submitted.";
                feedback.hidden = false;
            }
            // Catalog availability is separate from account connectivity.
            // Keep the main connection badge owned by the balance/prices check.
        } else {
            if (!Array.isArray(data.checks)) {
                throw new Error("The provider returned an unexpected account-check response.");
            }
            const wallet = data.checks.find(item => item.endpoint === "wallet");
            const prices = data.checks.find(item => item.endpoint === "prices");
            const getBalance = value => {
                if (!value || typeof value !== "object") return null;
                const candidates = [
                    value.data?.formatted_balance, value.formatted_balance,
                    value.data?.balance, value.data?.wallet_balance,
                    value.data?.available_balance, value.balance,
                    value.wallet_balance, value.available_balance
                ];
                return candidates.find(item => item !== undefined && item !== null && item !== "");
            };
            const balance = wallet?.ok ? getBalance(wallet.data) : null;
            const balanceNode = $("arewa-wallet-balance");
            const walletNode = $("arewa-wallet-status");
            const pricesNode = $("arewa-prices-status");
            const checkedNode = $("arewa-checked-at");
            const pricesList = $("arewa-prices-list");

            if (balanceNode) {
                const formatted = wallet?.data?.data?.formatted_balance || wallet?.data?.formatted_balance;
                balanceNode.textContent = formatted || (balance === null
                    ? (wallet?.error || "Balance not returned")
                    : formatCurrency(balance));
            }
            if (walletNode) {
                const providerState = wallet?.data?.data?.status || wallet?.data?.status;
                walletNode.textContent = wallet?.ok
                    ? (providerState ? "Connected · " + String(providerState) : "Connected")
                    : (wallet?.error || "Check failed");
            }
            if (pricesNode) pricesNode.textContent = prices?.ok ? "Retrieved" : (prices?.error || "Check failed");
            if (checkedNode) checkedNode.textContent = formatDate(data.checked_at || new Date().toISOString());

            if (prices?.ok && pricesList) {
                const payload = prices.data?.data ?? prices.data?.prices ?? prices.data;
                const groups = payload && typeof payload === "object" && !Array.isArray(payload)
                    ? Object.entries(payload).filter(([, value]) => Array.isArray(value))
                    : [["Services", Array.isArray(payload) ? payload : []]];
                const sections = groups.map(([groupName, services]) => {
                    const rows = services.map(item => {
                        const name = item?.name || item?.service_name || item?.service || item?.code || "Service";
                        const amount = item?.price ?? item?.amount ?? item?.rate ?? item?.cost;
                        return "<div class='admin-setting-item'><span>" + escapeHTML(name) +
                            "</span><strong>" + (amount === undefined ? "Price unavailable" : escapeHTML(formatCurrency(amount))) +
                            "</strong></div>";
                    }).join("");
                    return rows ? "<h4>" + escapeHTML(groupName) + "</h4><div class='admin-settings-grid'>" + rows + "</div>" : "";
                }).join("");
                pricesList.innerHTML = sections || "Prices endpoint responded, but no service-price list was returned.";
                pricesList.hidden = false;
            }

            const passedChecks = Number(Boolean(wallet?.ok)) + Number(Boolean(prices?.ok));
            const allOk = passedChecks === 2;
            if (status) {
                status.textContent = allOk
                    ? "Connected"
                    : passedChecks === 1
                        ? "Partially connected"
                        : "Connection check failed";
                status.dataset.state = allOk ? "live" : passedChecks === 1 ? "warning" : "error";
            }
            if (feedback) {
                feedback.textContent = allOk
                    ? "Provider account and pricing checks completed. No transaction was submitted."
                    : "The check completed with an issue. Review the wallet and price statuses above. No transaction was submitted.";
                feedback.hidden = false;
            }
        }
    } catch (error) {
        console.error("Arewa Smart diagnostic failed:", error);
        if (!isCatalog && status) {
            status.textContent = "Check failed";
            status.dataset.state = "error";
        }
        if (!isCatalog) {
            const balanceNode = $("arewa-wallet-balance");
            const walletNode = $("arewa-wallet-status");
            const pricesNode = $("arewa-prices-status");
            const checkedNode = $("arewa-checked-at");
            if (balanceNode) balanceNode.textContent = "Unavailable";
            if (walletNode) walletNode.textContent = "Check failed";
            if (pricesNode) pricesNode.textContent = "Check failed";
            if (checkedNode) checkedNode.textContent = "Check failed";
        }
        if (feedback) {
            feedback.textContent = error?.message || "Could not complete the read-only provider check.";
            feedback.hidden = false;
        }
    } finally {
        button.disabled = false;
        button.textContent = originalLabel;
    }
}


const VT_MAX_TEMPLATE_FONT_SIZE = 70;
const VT_FIELDS = [
 ["firstName","First name"],["middleName","Middle name"],["lastName","Last name"],["fullName","Full name"],
 ["nin","NIN number"],["bvn","BVN number"],["birthDate","Date of birth"],["gender","Gender"],
 ["phoneNumber","Phone number"],["email","Email address"],["residentialAddress","Residential address"],
 ["stateOfOrigin","State of origin"],["lgaOfOrigin","LGA of origin"],["stateOfResidence","State of residence"],
 ["lgaOfResidence","LGA of residence"],["nationality","Nationality"],["photo","Customer photo"],
 ["reference","EIS reference"],["providerReference","Provider reference"],["status","Verification status"],
 ["issueDate","Issue date"],["trackingId","Tracking / document ID"],["custom","Other provider field"]
];
let verificationTemplates = {}, vtObjectUrl="", vtDraftImage=null, vtDraftMime="", vtDraftName="", vtDraftPath="", vtElements=[], vtSelectedId=null, vtActiveNinLoadedTemplatePath="", vtActiveNinLoadedOrientation="", vtActiveNinLoadSequence=0;
const VT_PDF_FONT_FAMILIES = new Set(["helvetica","times","courier","ocrb","roboto","lato","montserrat","merriweather"]);
function vtPdfFontFamily(value,fallback="helvetica"){
 const family=String(value||"").toLowerCase();
 return VT_PDF_FONT_FAMILIES.has(family)?family:fallback;
}
function vtPdfFontCss(value){
 return ({ocrb:'"Roboto Mono", monospace',helvetica:'Arimo, Arial, sans-serif',times:'Tinos, serif',courier:'Cousine, monospace',roboto:'Roboto, sans-serif',lato:'Lato, sans-serif',montserrat:'Montserrat, sans-serif',merriweather:'Merriweather, serif'})[vtPdfFontFamily(value)]||'Arimo, Arial, sans-serif';
}
const vtDefaultStyle={x:8,y:12,width:32,height:5,fontSize:10,color:"#14274e",align:"left",visible:true,bold:false,fontFamily:"ocrb"};

function vtActiveNinCode(){
 const match=/^NIN-(S701|S702|S703)$/.exec(vtKey());
 return match?match[1]:"";
}
function vtUpdateStudioHeading(){
 const code=vtActiveNinCode();
 const title=$("vt-studio-title"),description=$("vt-studio-description");
 const service=$("vt-service")?.selectedOptions?.[0]?.textContent||"Selected service";
 const copy={
  S701:{title:"Regular NIN Slip Template Studio",description:"You are editing the Regular NIN Slip (S701). Its artwork and field positions are saved independently from Standard and Premium. Changes here affect S701 only."},
  S702:{title:"Standard NIN Slip Template Studio",description:"You are editing the Standard NIN Slip (S702). Its uploaded artwork and field positions are saved independently from Regular and Premium. The current Standard artwork has no dedicated photo or QR placeholder, so position any new element only after confirming clear space on the artwork."},
  S703:{title:"Premium NIN Slip Template Studio",description:"You are editing the Premium NIN Slip (S703). Its artwork, customer photo, QR code, fonts and field positions are saved independently from Regular and Standard."}
 };
 const selected=copy[code];
 if(title)title.textContent=selected?.title||"Verification Template Studio";
 if(description)description.textContent=selected?.description||"Edit the "+service+" artwork and its own renderer layout. Changes are kept separate from other service templates.";
}
function vtParseSetting(value){
 if(typeof value==="string"){try{return JSON.parse(value)}catch{return {};}}
 return value&&typeof value==="object"&&!Array.isArray(value)?value:{};
}
function vtRendererFieldToEditor(field){
 return ({surname:"lastName",firstName:"firstName",middleName:"middleName",nin:"nin",gender:"gender",sex:"gender",address:"residentialAddress",trackingId:"trackingId",dateOfBirth:"birthDate",issueDate:"issueDate",photo:"photo",fullName:"fullName",phoneNumber:"phoneNumber",email:"email",stateOfOrigin:"stateOfOrigin",lgaOfOrigin:"lgaOfOrigin",stateOfResidence:"stateOfResidence",lgaOfResidence:"lgaOfResidence",nationality:"nationality",reference:"reference",providerReference:"providerReference",status:"status"})[field]||"";
}
function vtEditorFieldToRenderer(field,code){
 return ({lastName:"surname",firstName:"firstName",middleName:"middleName",nin:"nin",gender:code==="S703"?"sex":"gender",residentialAddress:"address",trackingId:"trackingId",birthDate:"dateOfBirth",issueDate:"issueDate",photo:"photo",fullName:"fullName",phoneNumber:"phoneNumber",email:"email",stateOfOrigin:"stateOfOrigin",lgaOfOrigin:"lgaOfOrigin",stateOfResidence:"stateOfResidence",lgaOfResidence:"lgaOfResidence",nationality:"nationality",reference:"reference",providerReference:"providerReference",status:"status"})[field]||"";
}
function vtRgbToHex(value){
 if(typeof value==="string"&&/^#[0-9a-f]{6}$/i.test(value))return value;
 const rgb=Array.isArray(value)?value:[20,20,20];
 return "#"+rgb.slice(0,3).map(v=>Math.round(Math.max(0,Math.min(255,Number(v)||0))).toString(16).padStart(2,"0")).join("");
}
function vtHexToRgb(value){
 const hex=String(value||"#141414").replace("#","");
 if(!/^[0-9a-f]{6}$/i.test(hex))return [20,20,20];
 return [0,2,4].map(i=>parseInt(hex.slice(i,i+2),16));
}
async function vtLoadActiveNinProfile(){
 const code=vtActiveNinCode();
 if(!code)return false;
 const loadSequence=++vtActiveNinLoadSequence;
 $("vt-image-file").hidden=true;$("vt-add-photo").hidden=false;$("vt-add-qr").hidden=false;$("vt-add-text").hidden=false;
 const preview=$("vt-preview-image"),emptyPreview=$("vt-preview-empty");preview.removeAttribute("src");preview.style.display="none";emptyPreview.style.display="block";
 vtElements=[];vtSelectedId=null;vtActiveNinLoadedTemplatePath="";vtActiveNinLoadedOrientation="";vtLoadElementControls();vtRenderElements();
 const [{data:libraryRow,error:libraryError},{data:profileRow,error:profileError}]=await Promise.all([
  supabase.from("site_settings").select("setting_value").eq("setting_key","nin_slip_template_library").maybeSingle(),
  supabase.from("site_settings").select("setting_value").eq("setting_key","nin_slip_render_profiles").maybeSingle()
 ]);
 if(libraryError)throw libraryError;
 if(profileError)throw profileError;
 if(loadSequence!==vtActiveNinLoadSequence||code!==vtActiveNinCode())return false;
 const library=vtParseSetting(libraryRow?.setting_value),profiles=vtParseSetting(profileRow?.setting_value);
 const saved=library[code],profile=profiles[code];
 if(!saved?.path)throw new Error("Upload the "+code+" artwork in the secure Template Library first.");
 if(!profile||profile.units!=="normalized_percent"||!profile.fields||typeof profile.fields!=="object")throw new Error("The active renderer profile for "+code+" is missing or incomplete.");
 const templateChanged=profile.template!==saved.path;
 if(!["image/jpeg","image/png"].includes(String(saved.mimeType||"").toLowerCase()))throw new Error("The active renderer currently accepts JPG or PNG templates only.");
 const {data:signed,error:signedError}=await supabase.storage.from("verification-templates").createSignedUrl(saved.path,600);
 if(signedError||!signed?.signedUrl)throw signedError||new Error("The private template preview could not be opened.");
 if(loadSequence!==vtActiveNinLoadSequence||code!==vtActiveNinCode())return false;
 const fieldOptions=VT_FIELDS.filter(([key])=>["firstName","middleName","lastName","fullName","nin","birthDate","gender","residentialAddress","phoneNumber","email","stateOfOrigin","lgaOfOrigin","stateOfResidence","lgaOfResidence","nationality","issueDate","trackingId","reference","providerReference","status","photo","custom"].includes(key));
 $("vt-el-field").innerHTML=fieldOptions.map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join("");
 $("vt-image-file").hidden=true;
 $("vt-add-photo").hidden=false;
 $("vt-add-qr").hidden=false;
 $("vt-add-text").hidden=false;
 $("vt-add-field").hidden=false;
 const img=$("vt-preview-image"),empty=$("vt-preview-empty");
 img.style.display="block";empty.style.display="none";
 await new Promise((resolve,reject)=>{img.onload=()=>resolve();img.onerror=()=>reject(new Error("The approved template image could not be previewed."));img.src=signed.signedUrl;if(img.complete&&img.naturalWidth>0)resolve();});
 if(loadSequence!==vtActiveNinLoadSequence||code!==vtActiveNinCode())return false;
 if(!img.naturalWidth||!img.naturalHeight)throw new Error("The approved template image has invalid dimensions.");
 vtActiveNinLoadedOrientation=img.naturalWidth>=img.naturalHeight?"landscape":"portrait";
 const orientationChanged=Boolean(profile.orientation&&profile.orientation!==vtActiveNinLoadedOrientation);
 vtDraftImage=null;vtDraftPath=saved.path;vtDraftMime=saved.mimeType;vtDraftName=saved.filename||code;vtActiveNinLoadedTemplatePath=saved.path;
 vtElements=Object.entries(profile.fields).map(([rendererField,layout])=>{
  if(!layout||typeof layout!=="object")return null;
  const kind=["photo","qr","text"].includes(layout.kind)?layout.kind:"field";
  const field=kind==="photo"?(layout.sourceField?"custom":"photo"):layout.sourceField?"custom":vtRendererFieldToEditor(rendererField);
  if(kind==="field"&&!field)return null;
  const fontSize=Math.max(4,Math.min(VT_MAX_TEMPLATE_FONT_SIZE,Number(layout.fontSize)||7));
  return {id:vtId(),kind,field,customField:layout.sourceField||"",rendererField,label:layout.label||rendererField.replace(/([A-Z])/g," $1"),text:layout.text||"",qrContent:layout.qrContent||"",x:Number(layout.x)||0,y:Number(layout.y)||0,width:Number(layout.width)||20,height:Number(layout.height)||5,fontSize,color:vtRgbToHex(layout.color),fontFamily:vtPdfFontFamily(profile.fontFamilyVersion>=1?layout.pdfFontFamily:undefined,["S701","S703"].includes(code)&&["field","text"].includes(kind)?"ocrb":"helvetica"),align:["left","center","right"].includes(layout.align)?layout.align:"left",bold:String(layout.fontStyle||"normal")==="bold",visible:layout.visible!==false,minFontSize:Number(layout.minFontSize)||fontSize,maxLines:Number(layout.maxLines)||1};
 }).filter(Boolean);
 vtSelectedId=vtElements[0]?.id||null;
 const globalFont=vtElements.find(element=>["field","text"].includes(element.kind))?.fontFamily||"ocrb";
 document.querySelectorAll("[data-vt-global-font]").forEach(card=>card.setAttribute("aria-pressed",String(card.dataset.vtGlobalFont===globalFont)));
 if($("vt-global-font-bold"))$("vt-global-font-bold").checked=Boolean(vtElements.find(element=>["field","text"].includes(element.kind))?.bold);
 vtUpdateLiveFontPreview(globalFont,Boolean(vtElements.find(element=>["field","text"].includes(element.kind))?.bold));
 vtLoadElementControls();vtRenderElements();
 vtFeedback(templateChanged||orientationChanged?code+" artwork or orientation needs review. Carefully recalibrate every field, then save to reactivate PDF generation.":code+" artwork loaded from the secure library. Changes here update the active PDF renderer profile.");
 return true;
}
async function vtSaveActiveNinProfile(){
 const code=vtActiveNinCode(),button=$("vt-save-button");
 if(!code)return false;
 if(!vtActiveNinLoadedTemplatePath||!vtActiveNinLoadedOrientation){vtFeedback("Wait for the approved template to finish loading before saving.",true);return false;}
 if(!vtElements.length){vtFeedback("Add at least one verified data field before saving this layout.",true);return false;}
 const serviceSelect=$("vt-service"),wasServiceDisabled=serviceSelect.disabled;
 serviceSelect.disabled=true;
 button.disabled=true;button.textContent="Saving renderer layout…";
 let persisted=false;
 try{
  const [{data:libraryRow,error:libraryError},{data:profileRow,error:profileError}]=await Promise.all([
   supabase.from("site_settings").select("setting_value").eq("setting_key","nin_slip_template_library").maybeSingle(),
   supabase.from("site_settings").select("setting_value").eq("setting_key","nin_slip_render_profiles").maybeSingle()
  ]);
  if(libraryError)throw libraryError;if(profileError)throw profileError;
  const library=vtParseSetting(libraryRow?.setting_value),profiles=vtParseSetting(profileRow?.setting_value);
  const saved=library[code],current=profiles[code];
  if(!saved?.path||!current)throw new Error("The uploaded template or active renderer profile is missing.");
  if(saved.path!==vtActiveNinLoadedTemplatePath)throw new Error("The uploaded artwork changed while the editor was open. Reload it before saving.");
  const fields={};
  for(const element of vtElements){
   const rendererField=element.kind==="field"?(element.field==="custom"?"__custom_"+String(element.customField||"").replace(/[^a-z0-9_-]/gi,"_").slice(0,48):vtEditorFieldToRenderer(element.field,code)):element.kind==="photo"?"__photo":element.kind==="qr"?"__qr":element.kind==="text"?"__text_"+String(element.id||"").replace(/[^a-z0-9_-]/gi,"").slice(-24):"";
   if(!rendererField)throw new Error("Unsupported template element type.");
   const x=Number(element.x),y=Number(element.y),width=Number(element.width),height=Number(element.height),fontSize=Math.max(4,Math.min(VT_MAX_TEMPLATE_FONT_SIZE,Number(element.fontSize)||7));
   if(![x,y,width,height,fontSize].every(Number.isFinite)||x<0||x>100||y<0||y>100||width<=0||width>100||height<=0||height>100||x+width>100||y+height>100)throw new Error("An element position or size is outside the allowed template area.");
   if(fields[rendererField])throw new Error("This element is already placed on the template: "+rendererField+".");
   if(element.kind==="field"&&!element.field)throw new Error("Choose a verified data field before saving.");
   if(element.kind==="field"&&element.field==="custom"&&!String(element.customField||"").trim())throw new Error("Enter the exact verified provider response key for this custom field.");
   if(element.kind==="qr"&&!String(element.qrContent||"").trim())throw new Error("Enter the content or reference token for the QR code.");
   if(element.kind==="text"&&!String(element.text||"").trim())throw new Error("Enter the custom text before saving.");
   fields[rendererField]={kind:element.kind,x,y,width,height,fontSize,minFontSize:Math.max(4,Math.min(fontSize,Number(element.minFontSize)||Math.min(6,fontSize))),maxLines:Math.max(1,Math.min(5,Number(element.maxLines)||1)),color:vtHexToRgb(element.color),align:["left","center","right"].includes(element.align)?element.align:"left",fontStyle:element.bold?"bold":"normal",pdfFontFamily:vtPdfFontFamily(element.fontFamily,["S701","S703"].includes(code)&&["field","text"].includes(element.kind)?"ocrb":"helvetica"),visible:element.visible!==false,label:String(element.label||"").slice(0,80),sourceField:element.field==="custom"?String(element.customField||"").trim():element.kind==="photo"&&element.field==="custom"?String(element.customField||"").trim():"",text:String(element.text||"").slice(0,300),qrContent:String(element.qrContent||"").slice(0,500)};
  }
  const nextProfiles={...profiles,[code]:{...current,template:saved.path,orientation:vtActiveNinLoadedOrientation,units:"normalized_percent",fields,version:Math.max(1,Number(current.version)||1)+1,fontFamilyVersion:1}};
  const {error:saveError}=await supabase.from("site_settings").upsert({setting_key:"nin_slip_render_profiles",setting_value:nextProfiles,updated_at:new Date().toISOString(),updated_by:currentUser.id},{onConflict:"setting_key"});
  if(saveError)throw saveError;
  persisted=true;
  await vtLoadActiveNinProfile();
  vtFeedback(code+" layout saved and verified against the active PDF renderer.");
  showNotice(code+" renderer layout saved successfully.");
  return true;
 }catch(error){
  if(persisted){
   vtFeedback("Layout saved, but the preview could not be refreshed. Refresh this Admin section to confirm it.",true);
   showNotice("NIN layout was saved, but the preview refresh needs another check.","error");
   return true;
  }
  vtFeedback("Could not save active renderer layout: "+(error?.message||"Unknown error"),true);
  showNotice("Could not save NIN renderer layout: "+(error?.message||"Unknown error"),"error");
  return false;
 }finally{serviceSelect.disabled=wasServiceDisabled;button.disabled=false;button.textContent="Save and activate template";}
}

function vtKey(){return $("vt-service")?.value||"NIN-S701";}
function vtFeedback(t,e=false){const n=$("vt-image-status");if(n){n.textContent=t;n.style.color=e?"#b42318":"#60716d";}}
function vtId(){return "el-"+crypto.randomUUID();}
function vtNew(kind){
 const el={id:vtId(),kind,label:kind==="text"?"Custom text":kind==="photo"?"Customer photo":kind==="qr"?"QR code": "First name",field:kind==="field"?"firstName":"",text:kind==="text"?"Enter text": "",qrContent:"",...vtDefaultStyle};
 if(kind==="photo"){el.width=18;el.height=22;}
 if(kind==="qr"){el.width=18;el.height=18;el.qrContent="{reference}";}
 vtElements.push(el);vtSelectedId=el.id;vtRenderElements();vtLoadElementControls();
}
function vtCurrent(){return vtElements.find(e=>e.id===vtSelectedId);}
function vtLoadElementControls(){
 const e=vtCurrent(),panel=$("vt-element-controls"),empty=$("vt-no-element");
 if(!e){panel.hidden=true;empty.hidden=false;return;}
 panel.hidden=false;empty.hidden=true;
 $("vt-el-label").value=e.label||"";
 $("vt-el-field-wrap").hidden=!["field","photo"].includes(e.kind);
 $("vt-el-field").value=e.field||(e.kind==="photo"?"photo":"firstName");
 $("vt-el-custom-field-wrap").hidden=!["field","photo"].includes(e.kind)||e.field!=="custom";
 $("vt-el-custom-field").value=e.customField||"";
 $("vt-el-text-wrap").hidden=e.kind!=="text";
 $("vt-el-text").value=e.text||"";
 $("vt-el-qr-wrap").hidden=e.kind!=="qr";
 $("vt-el-qr").value=e.qrContent||"";
 ["x","y","width","height","fontSize"].forEach(k=>$("vt-el-"+k).value=e[k]??0);
 $("vt-el-color").value=e.color||"#14274e";$("vt-el-align").value=e.align||"left";
 $("vt-el-fontFamily").value=vtPdfFontFamily(e.fontFamily,["S701","S703"].includes(vtActiveNinCode())&&["field","text"].includes(e.kind)?"ocrb":"helvetica");
 $("vt-el-fontFamily-wrap").hidden=!vtActiveNinCode()||!["field","text"].includes(e.kind);
 $("vt-apply-font-all").hidden=!vtActiveNinCode()||!["field","text"].includes(e.kind);
 $("vt-el-bold").checked=!!e.bold;$("vt-el-visible").checked=e.visible!==false;
}
function vtUpdateElement(){
 const e=vtCurrent();if(!e)return;
 e.label=$("vt-el-label").value;e.field=$("vt-el-field").value;e.customField=$("vt-el-custom-field").value.trim();e.text=$("vt-el-text").value;e.qrContent=$("vt-el-qr").value;
 $("vt-el-custom-field-wrap").hidden=!["field","photo"].includes(e.kind)||e.field!=="custom";
 ["x","y","width","height","fontSize"].forEach(k=>{const n=Number($("vt-el-"+k).value);e[k]=Math.max(k==="fontSize"?5:0,Math.min(k==="fontSize"?VT_MAX_TEMPLATE_FONT_SIZE:100,Number.isFinite(n)?n:0));});
 e.color=$("vt-el-color").value;e.align=$("vt-el-align").value;e.bold=$("vt-el-bold").checked;e.visible=$("vt-el-visible").checked;
 e.fontFamily=vtPdfFontFamily($("vt-el-fontFamily").value);
 vtRenderElements();
}
function vtUpdateLiveFontPreview(family,bold=Boolean($("vt-global-font-bold")?.checked)){
 const safeFamily=vtPdfFontFamily(family,"ocrb");
 const sample=$("vt-font-live-sample"),meta=$("vt-font-live-meta"),chip=$("vt-font-live-family");
 if(!sample||!meta||!chip)return;
 const cssFamily=vtPdfFontCss(safeFamily);
 sample.style.setProperty("font-family",cssFamily,"important");
 sample.style.setProperty("font-weight",bold?"700":"400","important");
 meta.style.setProperty("font-family",cssFamily,"important");
 meta.style.setProperty("font-weight",bold?"700":"400","important");
 sample.style.fontSynthesis="none";meta.style.fontSynthesis="none";
 chip.textContent=safeFamily.toUpperCase()+" · "+(bold?"BOLD":"REGULAR");
 const specimenText=sample.textContent+" "+meta.textContent;
 const previewFace=({ocrb:"Roboto Mono",helvetica:"Arimo",times:"Tinos",courier:"Cousine",roboto:"Roboto",lato:"Lato",montserrat:"Montserrat",merriweather:"Merriweather"})[safeFamily];
 if(document.fonts?.load&&previewFace){
  sample.dataset.fontReady="loading";
  document.fonts.load('24px "'+previewFace+'"',specimenText).then(loadedFaces=>{
   const loaded=loadedFaces.some(face=>face.status==="loaded"&&face.family.replace(/^["']|["']$/g,"")===previewFace);
   sample.dataset.fontReady=loaded?"true":"fallback";
   sample.dataset.fontLoadedFamily=loaded?safeFamily:"";
   sample.dataset.fontResolvedFace=loaded?previewFace:"";
  }).catch(()=>{
   sample.dataset.fontReady="fallback";
   sample.dataset.fontLoadedFamily="";
   sample.dataset.fontResolvedFace="";
  });
 }else{
  sample.dataset.fontReady="system-fallback";
  sample.dataset.fontLoadedFamily="";
 }
}
function vtApplyFontToAll(familyOverride){
 const selected=vtCurrent();
 const family=vtPdfFontFamily(familyOverride||$("vt-el-fontFamily").value);
 if(!familyOverride&&(!selected||!["field","text"].includes(selected.kind)))return;
 const bold=familyOverride?Boolean($("vt-global-font-bold")?.checked):Boolean(selected?.bold);
 let count=0;
 vtElements.forEach(element=>{
  if(["field","text"].includes(element.kind)){element.fontFamily=family;element.bold=bold;count++;}
 });
 vtRenderElements();vtLoadElementControls();
 vtUpdateLiveFontPreview(family,bold);
 const status=$("vt-global-font-status");
 if(status)status.textContent=family+" "+(bold?"Bold":"Regular")+" has been applied to "+count+" text/data fields. Save and activate the template to use it in customer PDFs.";
 document.querySelectorAll("[data-vt-global-font]").forEach(card=>card.setAttribute("aria-pressed",String(card.dataset.vtGlobalFont===family)));
 vtFeedback("The "+family+" font has been applied to all text and data fields. Save to activate it in customer PDFs.");
}
function vtSample(e){
 if(e.kind==="field"&&e.field==="nin"&&["S701","S703"].includes(vtActiveNinCode()))return "0000 000 0000";
 if(e.kind==="field")return (VT_FIELDS.find(x=>x[0]===e.field)?.[1]||e.field)+" · sample";
 if(e.kind==="photo")return "CUSTOMER PHOTO";
 if(e.kind==="qr")return "EIS QR CODE";
 return e.text||"Custom text";
}
function vtRenderElements(){
 const layer=$("vt-element-layer");if(!layer)return;layer.replaceChildren();
 vtElements.forEach(e=>{
  const node=document.createElement("div");node.className="vt-canvas-element"+(e.id===vtSelectedId?" selected":"");
  const previewImage=$("vt-preview-image"),previewCanvas=$("vt-artwork-canvas");
   // Scale editor pixels against the exact displayed artwork, not the padded
   // preview stage (whose minimum height can be taller than a landscape slip).
   const previewScale=previewImage?.naturalWidth>0&&previewCanvas?.clientWidth>0?previewCanvas.clientWidth/previewImage.naturalWidth:1;
  const previewFontSize=Math.max(.5,Number(e.fontSize||7)*previewScale);
  const groupedNinFont=e.kind==="field"&&e.field==="nin"&&["S701","S703"].includes(vtActiveNinCode());
  const previewFamily=e.fontFamily||(groupedNinFont?"courier":"helvetica");
  Object.assign(node.style,{left:e.x+"%",top:e.y+"%",width:e.width+"%",height:e.height+"%",color:e.color,fontSize:previewFontSize+"px",fontFamily:vtPdfFontCss(previewFamily),lineHeight:"1.15",padding:"0",textAlign:e.align,justifyContent:e.align==="center"?"center":e.align==="right"?"flex-end":"flex-start",fontWeight:groupedNinFont||e.bold?"700":"400",textShadow:(e.bold&&previewFamily==="ocrb")?"0.25px 0 currentColor, -0.15px 0 currentColor":"none",display:e.visible===false?"none":"flex"});
  node.textContent=vtSample(e);node.dataset.id=e.id;node.title="Drag to move · select to edit";
  node.addEventListener("pointerdown",ev=>{if(ev.target.classList.contains("vt-resize"))return;ev.preventDefault();vtSelectedId=e.id;vtLoadElementControls();layer.querySelectorAll(".vt-canvas-element").forEach(item=>item.classList.toggle("selected",item===node));const rect=$("vt-artwork-canvas").getBoundingClientRect(),sx=ev.clientX,sy=ev.clientY,ox=e.x,oy=e.y;node.setPointerCapture(ev.pointerId);node.onpointermove=mv=>{e.x=Math.max(0,Math.min(100-e.width,ox+(mv.clientX-sx)/rect.width*100));e.y=Math.max(0,Math.min(100-e.height,oy+(mv.clientY-sy)/rect.height*100));$("vt-el-x").value=e.x.toFixed(1);$("vt-el-y").value=e.y.toFixed(1);node.style.left=e.x+"%";node.style.top=e.y+"%";};const finish=()=>{node.onpointermove=null;node.onpointerup=null;node.onpointercancel=null;};node.onpointerup=finish;node.onpointercancel=finish;});
  const handle=document.createElement("span");handle.className="vt-resize";handle.addEventListener("pointerdown",ev=>{ev.preventDefault();ev.stopPropagation();vtSelectedId=e.id;vtLoadElementControls();const rect=$("vt-artwork-canvas").getBoundingClientRect(),sx=ev.clientX,sy=ev.clientY,ow=e.width,oh=e.height;handle.setPointerCapture(ev.pointerId);handle.onpointermove=mv=>{e.width=Math.max(2,Math.min(100-e.x,ow+(mv.clientX-sx)/rect.width*100));e.height=Math.max(2,Math.min(100-e.y,oh+(mv.clientY-sy)/rect.height*100));$("vt-el-width").value=e.width.toFixed(1);$("vt-el-height").value=e.height.toFixed(1);node.style.width=e.width+"%";node.style.height=e.height+"%";};const finish=()=>{handle.onpointermove=null;handle.onpointerup=null;handle.onpointercancel=null;};handle.onpointerup=finish;handle.onpointercancel=finish;});
  node.append(handle);node.addEventListener("click",()=>{vtSelectedId=e.id;vtLoadElementControls();vtRenderElements();});layer.append(node);
 });
}
async function loadVerificationTemplateEditor(){
 if(!$("vt-service")||String(currentProfile?.role||"").toLowerCase()!=="super_admin")return;
 vtUpdateStudioHeading();
 if($("vt-service").dataset.ready!=="true"){
  $("vt-service").dataset.ready="true";$("vt-el-field").innerHTML=VT_FIELDS.map(([k,l])=>`<option value="${k}">${l}</option>`).join("");$("vt-image-file").addEventListener("change",vtChooseImage);
  $("vt-service").addEventListener("change",loadVerificationTemplateEditor);
  $("vt-add-field").addEventListener("click",()=>vtNew("field"));$("vt-add-text").addEventListener("click",()=>vtNew("text"));
  $("vt-add-photo").addEventListener("click",()=>vtNew("photo"));$("vt-add-qr").addEventListener("click",()=>vtNew("qr"));
  $("vt-delete-element").addEventListener("click",()=>{vtElements=vtElements.filter(e=>e.id!==vtSelectedId);vtSelectedId=null;vtLoadElementControls();vtRenderElements();});
  ["label","field","custom-field","text","qr","x","y","width","height","fontSize","color","align","bold","visible","fontFamily"].forEach(k=>$( "vt-el-"+k)?.addEventListener("input",vtUpdateElement));
  ["field","align","bold","visible","fontFamily"].forEach(k=>$("vt-el-"+k)?.addEventListener("change",vtUpdateElement));
  $("vt-apply-font-all").addEventListener("click",vtApplyFontToAll);
  $("vt-apply-global-font")?.addEventListener("click",()=>{const chosen=document.querySelector("[data-vt-global-font][aria-pressed=true]")?.dataset.vtGlobalFont||vtCurrent()?.fontFamily||"helvetica";vtApplyFontToAll(chosen);});
  document.querySelectorAll("[data-vt-global-font]").forEach(card=>card.addEventListener("click",()=>{const family=card.dataset.vtGlobalFont;vtUpdateLiveFontPreview(family,Boolean($("vt-global-font-bold")?.checked));document.querySelectorAll("[data-vt-global-font]").forEach(item=>item.setAttribute("aria-pressed",String(item===card)));const current=vtCurrent();if(current&&["field","text"].includes(current.kind))$("vt-el-fontFamily").value=family;vtApplyFontToAll(family);}));
  $("vt-global-font-bold")?.addEventListener("change",()=>{const chosen=document.querySelector("[data-vt-global-font][aria-pressed=true]")?.dataset.vtGlobalFont||"helvetica";vtUpdateLiveFontPreview(chosen,Boolean($("vt-global-font-bold")?.checked));vtApplyFontToAll(chosen);});

  $("vt-save-button").addEventListener("click",vtSaveTemplate);
 }
 try{
  if(vtActiveNinCode()){await vtLoadActiveNinProfile();return;}
  $("vt-el-field").innerHTML=VT_FIELDS.map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join("");
  $("vt-image-file").hidden=false;$("vt-add-photo").hidden=false;$("vt-add-qr").hidden=false;$("vt-add-text").hidden=false;
  const {data,error}=await supabase.from("site_settings").select("setting_value").eq("setting_key","verification_templates").maybeSingle();if(error)throw error;
  let value=data?.setting_value;if(typeof value==="string"){try{value=JSON.parse(value)}catch{}}
  verificationTemplates=value&&typeof value==="object"?value:{};
  const saved=verificationTemplates[vtKey()]||{};vtElements=Array.isArray(saved.elements)?JSON.parse(JSON.stringify(saved.elements)):Object.entries(saved.fields||{}).map(([field,c])=>({id:vtId(),kind:"field",field,label:field,...vtDefaultStyle,...c,width:30,height:5}));
  vtSelectedId=vtElements[0]?.id||null;vtDraftImage=null;vtDraftMime=saved.mimeType||"";vtDraftName=saved.filename||"";vtDraftPath=saved.path||"";
  if(vtObjectUrl)URL.revokeObjectURL(vtObjectUrl);vtObjectUrl="";
  const img=$("vt-preview-image"),empty=$("vt-preview-empty");
  if(saved.url){img.src=saved.url;img.style.display="block";empty.style.display="none";}else{img.removeAttribute("src");img.style.display="none";empty.style.display="block";}
  vtFeedback(saved.url?"Saved template loaded: "+(saved.filename||"template image"):"No saved template for this service.");
  vtLoadElementControls();vtRenderElements();
 }catch(error){console.error(error);vtFeedback("Could not load template: "+error.message,true);}
}
async function vtChooseImage(event){
 const file=event.target.files?.[0];if(!file)return;
 if(!["image/png","image/jpeg","image/webp"].includes(file.type)){vtFeedback("Choose PNG, JPG or WebP.",true);return;}
 if(file.size>5*1024*1024){vtFeedback("Image exceeds the 5 MB upload limit.",true);return;}
 if(vtObjectUrl)URL.revokeObjectURL(vtObjectUrl);vtDraftImage=file;vtDraftMime=file.type;vtDraftName=file.name;vtObjectUrl=URL.createObjectURL(file);
 const img=$("vt-preview-image");img.src=vtObjectUrl;img.style.display="block";$("vt-preview-empty").style.display="none";
 await new Promise(resolve=>{img.onload=resolve;img.onerror=resolve;});vtFeedback(file.name+" · not saved yet");vtRenderElements();
}
async function vtSaveTemplate(){
 if(vtActiveNinCode()){await vtSaveActiveNinProfile();return;}
 const button=$("vt-save-button");if(!vtDraftImage&&!vtDraftPath){vtFeedback("Upload a template image before saving.",true);return;}
 button.disabled=true;button.textContent="Saving...";let uploadedPath=vtDraftPath;
 try{
  if(vtDraftImage){uploadedPath="verification-templates/"+vtKey().toLowerCase()+"/"+Date.now()+"-"+crypto.randomUUID()+"."+({"image/png":"png","image/jpeg":"jpg","image/webp":"webp"}[vtDraftMime]);const {error}=await supabase.storage.from("site-assets").upload(uploadedPath,vtDraftImage,{contentType:vtDraftMime,upsert:false,cacheControl:"3600"});if(error)throw error;}
  const {data:publicData}=supabase.storage.from("site-assets").getPublicUrl(uploadedPath);
  const next={...verificationTemplates,[vtKey()]:{path:uploadedPath,url:publicData.publicUrl,filename:vtDraftName,mimeType:vtDraftMime,elements:vtElements,updatedAt:new Date().toISOString(),updatedBy:currentUser.id}};
  const {error}=await supabase.from("site_settings").upsert({setting_key:"verification_templates",setting_value:next,updated_at:new Date().toISOString(),updated_by:currentUser.id},{onConflict:"setting_key"});if(error)throw error;
  verificationTemplates=next;vtDraftImage=null;vtDraftPath=uploadedPath;vtFeedback("Template saved and activated for "+$("vt-service").selectedOptions[0].textContent+".");showNotice("Verification template saved successfully.");
 }catch(error){console.error(error);if(vtDraftImage&&uploadedPath&&!verificationTemplates[vtKey()]?.path)await supabase.storage.from("site-assets").remove([uploadedPath]);vtFeedback("Save failed: "+error.message,true);showNotice("Could not save verification template: "+error.message,"error");}
 finally{button.disabled=false;button.textContent="Save and activate template";}
}



/* Customer category card image manager. Uses the same protected site-assets bucket
   and site_settings storage pattern as Service Images. */
const CUSTOMER_CATEGORY_IMAGE_ITEMS = [
 {key:"android",name:"Android BVN User"},
 {key:"bvn",name:"BVN Modifications"},
 {key:"nin",name:"NIN Modifications"},
 {key:"nin-verification",name:"NIN Verifications"},
 {key:"bvn-verification",name:"BVN Verifications"},
 {key:"cac",name:"CAC Verification"},
 {key:"tin",name:"TIN Verification"}
];
let categoryCardImageSettings = {};
let categoryCardLogoSizes = {};
let categoryImageDraft = null;
let categoryImagePreviewUrl = "";
function categoryImageFeedback(message,isError=false){
 const node=$("category-image-status");
 if(node){node.textContent=message;node.style.color=isError?"#b42318":"#60716d";}
}
function categoryImageSelectedItem(){
 return CUSTOMER_CATEGORY_IMAGE_ITEMS.find(item=>item.key===$("category-image-category")?.value)||null;
}
function categoryImageShowPreview(url,alt="Category image preview"){
 const img=$("category-image-preview-img"),empty=$("category-image-empty");
 if(url){img.src=url;img.alt=alt;img.hidden=false;empty.hidden=true;}
 else{img.removeAttribute("src");img.hidden=true;empty.hidden=false;}
 const key=categoryImageSelectedItem()?.key;
 const scale=Number(categoryCardLogoSizes[key]||100);
 if(img)img.style.transform="scale("+Math.max(50,Math.min(150,scale))/100+")";
}
function renderCategoryImageLibrary(){
 const root=$("category-image-library");if(!root)return;
 const assigned=CUSTOMER_CATEGORY_IMAGE_ITEMS.filter(item=>categoryCardImageSettings[item.key]?.url);
 if(!assigned.length){root.innerHTML="<p>No custom category images uploaded yet.</p>";return;}
 root.replaceChildren();
 assigned.forEach(item=>{
  const saved=categoryCardImageSettings[item.key];
  const card=document.createElement("div");card.className="service-image-library-item";
  const img=document.createElement("img");img.src=saved.url;img.alt=item.name+" image";img.loading="lazy";
  const name=document.createElement("strong");name.textContent=item.name;
  const meta=document.createElement("small");meta.textContent="Updated "+(saved.updatedAt?new Date(saved.updatedAt).toLocaleDateString():"");
  card.append(img,name,meta);
  card.addEventListener("click",()=>{$("category-image-category").value=item.key;loadSelectedCategoryImage();});
  card.style.cursor="pointer";root.append(card);
 });
}
function loadSelectedCategoryImage(){
 const item=categoryImageSelectedItem();if(!item)return;
 categoryImageDraft=null;$("category-image-file").value="";
 if(categoryImagePreviewUrl){URL.revokeObjectURL(categoryImagePreviewUrl);categoryImagePreviewUrl="";}
 const saved=categoryCardImageSettings[item.key];
 const size=Number(categoryCardLogoSizes[item.key]||100);
 $("category-logo-size").value=String(size);$("category-logo-size-value").textContent=size+"%";$("category-logo-size-save").disabled=true;
 categoryImageShowPreview(saved?.url||"",item.name+" image");
 $("category-image-current").textContent=saved?.filename?"Current image: "+saved.filename:"No custom image assigned. The customer dashboard will use its default logo.";
 $("category-image-save").disabled=true;$("category-image-remove").disabled=!saved?.path;
 categoryImageFeedback(saved?.url?"Current image loaded. Choose another image to replace it.":"Default category logo is active.");
}
async function loadCategoryImageManager(){
 if(!$("category-image-category")||String(currentProfile?.role||"").toLowerCase()!=="super_admin")return;
 try{
  const [{data,error},{data:sizeData,error:sizeError}]=await Promise.all([
   supabase.from("site_settings").select("setting_value").eq("setting_key","category_card_images").maybeSingle(),
   supabase.from("site_settings").select("setting_value").eq("setting_key","category_card_logo_sizes").maybeSingle()
  ]);
  if(error)throw error;if(sizeError)throw sizeError;
  let value=data?.setting_value,sizes=sizeData?.setting_value;
  if(typeof value==="string"){try{value=JSON.parse(value)}catch{value={}}}
  if(typeof sizes==="string"){try{sizes=JSON.parse(sizes)}catch{sizes={}}}
  categoryCardImageSettings=value&&typeof value==="object"&&!Array.isArray(value)?value:{};
  categoryCardLogoSizes=sizes&&typeof sizes==="object"&&!Array.isArray(sizes)?sizes:{};
  const select=$("category-image-category"),previous=select.value;
  select.replaceChildren(new Option("Select a category",""));
  CUSTOMER_CATEGORY_IMAGE_ITEMS.forEach(item=>select.add(new Option(item.name,item.key)));
  if(previous&&CUSTOMER_CATEGORY_IMAGE_ITEMS.some(item=>item.key===previous))select.value=previous;
  else if(CUSTOMER_CATEGORY_IMAGE_ITEMS.length)select.selectedIndex=1;
  renderCategoryImageLibrary();
  if(select.value)loadSelectedCategoryImage();
 }catch(error){console.error(error);categoryImageFeedback("Could not load category images: "+error.message,true);}
}
function setupCategoryImageManager(){
 const select=$("category-image-category");if(!select||select.dataset.ready==="true")return;
 select.dataset.ready="true";
 select.addEventListener("change",()=>{
  loadSelectedCategoryImage();
  const size=Number(categoryCardLogoSizes[categoryImageSelectedItem()?.key]||100);
  $("category-logo-size").value=String(size);$("category-logo-size-value").textContent=size+"%";
  $("category-logo-size-save").disabled=true;
 });
 $("category-logo-size").addEventListener("input",event=>{
  const size=Number(event.target.value),item=categoryImageSelectedItem();
  $("category-logo-size-value").textContent=size+"%";
  const img=$("category-image-preview-img");
  if(img&&!img.hidden)img.style.transform="scale("+size/100+")";
  $("category-logo-size-save").disabled=!item||size===Number(categoryCardLogoSizes[item.key]||100);
 });
 $("category-logo-size-save").addEventListener("click",saveCategoryLogoSize);
 $("category-image-file").addEventListener("change",event=>{
  const file=event.target.files?.[0];if(!file)return;
  if(!["image/png","image/jpeg","image/webp"].includes(file.type)){event.target.value="";categoryImageFeedback("Choose a PNG, JPG or WebP image.",true);return;}
  if(file.size>5*1024*1024){event.target.value="";categoryImageFeedback("The image is larger than the 5 MB limit.",true);return;}
  categoryImageDraft=file;
  if(categoryImagePreviewUrl)URL.revokeObjectURL(categoryImagePreviewUrl);
  categoryImagePreviewUrl=URL.createObjectURL(file);
  categoryImageShowPreview(categoryImagePreviewUrl,file.name);
  $("category-image-save").disabled=false;
  categoryImageFeedback(file.name+" · preview only. Tap Upload and save image to publish it.");
 });
 $("category-image-save").addEventListener("click",saveCategoryCardImage);
 $("category-image-remove").addEventListener("click",removeCategoryCardImage);
}
async function saveCategoryLogoSize(){
 const item=categoryImageSelectedItem(),button=$("category-logo-size-save");
 if(!item)return;
 const size=Math.max(50,Math.min(150,Number($("category-logo-size").value)||100));
 button.disabled=true;button.textContent="Saving…";
 try{
  const next={...categoryCardLogoSizes,[item.key]:size};
  const {error}=await supabase.from("site_settings").upsert({setting_key:"category_card_logo_sizes",setting_value:next,updated_at:new Date().toISOString(),updated_by:currentUser.id},{onConflict:"setting_key"});
  if(error)throw error;
  categoryCardLogoSizes=next;
  categoryImageFeedback("Logo size saved at "+size+"% for "+item.name+".");
 }catch(error){
  console.error(error);categoryImageFeedback("Could not save logo size: "+error.message,true);
  button.disabled=false;
 }finally{button.textContent="Save logo size";}
}
async function saveCategoryCardImage(){
 const item=categoryImageSelectedItem(),file=categoryImageDraft,button=$("category-image-save");
 if(!item||!file){categoryImageFeedback("Choose a category and an image first.",true);return;}
 button.disabled=true;button.textContent="Uploading…";
 let uploadedPath="";
 try{
  const ext={"image/png":"png","image/jpeg":"jpg","image/webp":"webp"}[file.type];
  uploadedPath="category-card-images/"+item.key+"/"+Date.now()+"-"+crypto.randomUUID()+"."+ext;
  const {error:uploadError}=await supabase.storage.from("site-assets").upload(uploadedPath,file,{contentType:file.type,upsert:false,cacheControl:"3600"});
  if(uploadError)throw uploadError;
  const {data:publicData}=supabase.storage.from("site-assets").getPublicUrl(uploadedPath);
  if(!publicData?.publicUrl)throw new Error("Supabase did not return a public image URL.");
  const previous=categoryCardImageSettings[item.key];
  const next={...categoryCardImageSettings,[item.key]:{path:uploadedPath,url:publicData.publicUrl,filename:file.name,mimeType:file.type,updatedAt:new Date().toISOString(),updatedBy:currentUser.id}};
  const {error:saveError}=await supabase.from("site_settings").upsert({setting_key:"category_card_images",setting_value:next,updated_at:new Date().toISOString(),updated_by:currentUser.id},{onConflict:"setting_key"});
  if(saveError)throw saveError;
  categoryCardImageSettings=next;categoryImageDraft=null;
  if(previous?.path)await supabase.storage.from("site-assets").remove([previous.path]);
  if(categoryImagePreviewUrl){URL.revokeObjectURL(categoryImagePreviewUrl);categoryImagePreviewUrl="";}
  categoryImageShowPreview(publicData.publicUrl,item.name+" image");
  $("category-image-file").value="";$("category-image-current").textContent="Current image: "+file.name;
  $("category-image-remove").disabled=false;renderCategoryImageLibrary();
  categoryImageFeedback("Image saved for "+item.name+". It will appear on the customer dashboard category card.");
 }catch(error){
  console.error(error);if(uploadedPath)await supabase.storage.from("site-assets").remove([uploadedPath]);
  categoryImageFeedback("Image could not be saved: "+error.message,true);
 }finally{button.disabled=!categoryImageDraft;button.textContent="Upload and save image";}
}
async function removeCategoryCardImage(){
 const item=categoryImageSelectedItem(),button=$("category-image-remove");if(!item)return;
 const saved=categoryCardImageSettings[item.key];if(!saved?.path)return;
 if(!window.confirm("Restore the default logo for "+item.name+"?"))return;
 button.disabled=true;button.textContent="Restoring…";
 try{
  const next={...categoryCardImageSettings};delete next[item.key];
  const {error}=await supabase.from("site_settings").upsert({setting_key:"category_card_images",setting_value:next,updated_at:new Date().toISOString(),updated_by:currentUser.id},{onConflict:"setting_key"});
  if(error)throw error;
  categoryCardImageSettings=next;
  const {error:removeError}=await supabase.storage.from("site-assets").remove([saved.path]);
  categoryImageShowPreview("");$("category-image-current").textContent="No custom image assigned. The default category logo is active.";
  $("category-image-remove").disabled=true;renderCategoryImageLibrary();
  categoryImageFeedback(removeError?"Default logo restored. The previous storage file could not be deleted: "+removeError.message:"Default logo restored for "+item.name+".");
 }catch(error){console.error(error);categoryImageFeedback("Could not restore the default logo: "+error.message,true);}
 finally{button.disabled=!categoryCardImageSettings[item.key]?.path;button.textContent="Restore default logo";}
}

// Service card image manager. Uploads are stored in the existing site-assets bucket;
// site_settings stores only the public URL and object path for each service ID.
let serviceCardImageSettings = {};
let serviceImageServices = [];
let serviceImageDraft = null;
let serviceImagePreviewUrl = "";
let serviceImageCurrentServiceId = "";
function serviceImageFeedback(text, isError=false) {
 const node=$("service-image-status");
 if(node){node.textContent=text;node.style.color=isError?"#b42318":"#60716d";}
}
function serviceImageShowPreview(url, alt="Service card image preview") {
 const img=$("service-image-preview-img"),empty=$("service-image-empty");
 if(url){img.src=url;img.alt=alt;img.hidden=false;empty.hidden=true;}
 else{img.removeAttribute("src");img.hidden=true;empty.hidden=false;}
}
function serviceImageSelectedService(){
 return serviceImageServices.find(item=>item.id===$("service-image-service")?.value)||null;
}
function renderServiceImageLibrary(){
 const root=$("service-image-library");if(!root)return;
 const assigned=serviceImageServices.filter(item=>serviceCardImageSettings[item.id]?.url);
 if(!assigned.length){root.innerHTML="<p>No service images have been uploaded yet.</p>";return;}
 root.replaceChildren();
 assigned.forEach(item=>{
  const saved=serviceCardImageSettings[item.id];
  const card=document.createElement("div");card.className="service-image-library-item";
  const img=document.createElement("img");img.src=saved.url;img.alt=item.name+" service image";img.loading="lazy";
  const name=document.createElement("strong");name.textContent=item.name;
  const meta=document.createElement("small");meta.textContent="Updated "+(saved.updatedAt?new Date(saved.updatedAt).toLocaleDateString():"");
  card.append(img,name,meta);
  card.addEventListener("click",()=>{$("service-image-service").value=item.id;loadSelectedServiceImage();});
  card.style.cursor="pointer";root.append(card);
 });
}
function loadSelectedServiceImage(){
 const service=serviceImageSelectedService();if(!service)return;
 serviceImageCurrentServiceId=service.id;serviceImageDraft=null;$("service-image-file").value="";
 if(serviceImagePreviewUrl){URL.revokeObjectURL(serviceImagePreviewUrl);serviceImagePreviewUrl="";}
 const saved=serviceCardImageSettings[service.id];
 serviceImageShowPreview(saved?.url||"");
 $("service-image-current").textContent=saved?.filename?"Current image: "+saved.filename:"No image is currently assigned to this service.";
 $("service-image-save").disabled=true;$("service-image-remove").disabled=!saved?.path;
 serviceImageFeedback(saved?.url?"Current image loaded. Choose another image to replace it.":"No image uploaded for this service.");
}
async function loadServiceImageManager(){
 if(!$("service-image-service")||String(currentProfile?.role||"").toLowerCase()!=="super_admin")return;
 try{
  const [serviceResult,settingsResult]=await Promise.all([
   supabase.from("services").select("id,name").order("name"),
   supabase.from("site_settings").select("setting_value").eq("setting_key","service_card_images").maybeSingle()
  ]);
  if(serviceResult.error)throw serviceResult.error;
  if(settingsResult.error)throw settingsResult.error;
  serviceImageServices=Array.isArray(serviceResult.data)?serviceResult.data:[];
  let value=settingsResult.data?.setting_value;
  if(typeof value==="string"){try{value=JSON.parse(value)}catch{value={}}}
  serviceCardImageSettings=value&&typeof value==="object"&&!Array.isArray(value)?value:{};
  const select=$("service-image-service"),previous=select.value;
  select.replaceChildren(new Option("Select a service",""));
  serviceImageServices.forEach(item=>select.add(new Option(item.name,item.id)));
  if(previous&&serviceImageServices.some(item=>item.id===previous))select.value=previous;
  else if(serviceImageServices.length)select.selectedIndex=1;
  renderServiceImageLibrary();
  if(select.value)loadSelectedServiceImage();
  else serviceImageFeedback("No services are available to manage.",true);
 }catch(error){console.error(error);serviceImageFeedback("Could not load services or saved images: "+error.message,true);}
}
function setupServiceImageManager(){
 const select=$("service-image-service");if(!select||select.dataset.ready==="true")return;
 select.dataset.ready="true";
 select.addEventListener("change",loadSelectedServiceImage);
 $("service-image-file").addEventListener("change",event=>{
  const file=event.target.files?.[0];if(!file)return;
  if(!["image/png","image/jpeg","image/webp"].includes(file.type)){event.target.value="";serviceImageFeedback("Choose a PNG, JPG or WebP image.",true);return;}
  if(file.size>5*1024*1024){event.target.value="";serviceImageFeedback("The image is larger than the 5 MB limit.",true);return;}
  serviceImageDraft=file;
  if(serviceImagePreviewUrl)URL.revokeObjectURL(serviceImagePreviewUrl);
  serviceImagePreviewUrl=URL.createObjectURL(file);
  serviceImageShowPreview(serviceImagePreviewUrl,file.name);
  $("service-image-save").disabled=false;
  serviceImageFeedback(file.name+" · preview only. Tap Upload and save image to publish it.");
 });
 $("service-image-save").addEventListener("click",saveServiceCardImage);
 $("service-image-remove").addEventListener("click",removeServiceCardImage);
}
async function saveServiceCardImage(){
 const service=serviceImageSelectedService(),file=serviceImageDraft,button=$("service-image-save");
 if(!service||!file){serviceImageFeedback("Choose a service and an image first.",true);return;}
 button.disabled=true;button.textContent="Uploading…";
 let uploadedPath="";
 try{
  const ext={"image/png":"png","image/jpeg":"jpg","image/webp":"webp"}[file.type];
  uploadedPath="service-card-images/"+service.id+"/"+Date.now()+"-"+crypto.randomUUID()+"."+ext;
  const {error:uploadError}=await supabase.storage.from("site-assets").upload(uploadedPath,file,{contentType:file.type,upsert:false,cacheControl:"3600"});
  if(uploadError)throw uploadError;
  const {data:publicData}=supabase.storage.from("site-assets").getPublicUrl(uploadedPath);
  if(!publicData?.publicUrl)throw new Error("Supabase did not return a public image URL.");
  const previous=serviceCardImageSettings[service.id];
  const next={...serviceCardImageSettings,[service.id]:{path:uploadedPath,url:publicData.publicUrl,filename:file.name,mimeType:file.type,updatedAt:new Date().toISOString(),updatedBy:currentUser.id}};
  const {error:saveError}=await supabase.from("site_settings").upsert({setting_key:"service_card_images",setting_value:next,updated_at:new Date().toISOString(),updated_by:currentUser.id},{onConflict:"setting_key"});
  if(saveError)throw saveError;
  serviceCardImageSettings=next;serviceImageDraft=null;
  if(previous?.path)await supabase.storage.from("site-assets").remove([previous.path]);
  if(serviceImagePreviewUrl){URL.revokeObjectURL(serviceImagePreviewUrl);serviceImagePreviewUrl="";}
  serviceImageShowPreview(publicData.publicUrl,service.name+" image");
  $("service-image-file").value="";$("service-image-current").textContent="Current image: "+file.name;
  $("service-image-remove").disabled=false;renderServiceImageLibrary();
  serviceImageFeedback("Image saved successfully for "+service.name+". It is now available on the customer service card.");
 }catch(error){
  console.error(error);
  if(uploadedPath)await supabase.storage.from("site-assets").remove([uploadedPath]);
  serviceImageFeedback("Image could not be saved: "+error.message,true);
 }finally{button.disabled=!serviceImageDraft;button.textContent="Upload and save image";}
}
async function removeServiceCardImage(){
 const service=serviceImageSelectedService(),button=$("service-image-remove");if(!service)return;
 const saved=serviceCardImageSettings[service.id];if(!saved?.path)return;
 if(!window.confirm("Remove the image assigned to "+service.name+"?"))return;
 button.disabled=true;button.textContent="Removing…";
 try{
  const next={...serviceCardImageSettings};delete next[service.id];
  const {error}=await supabase.from("site_settings").upsert({setting_key:"service_card_images",setting_value:next,updated_at:new Date().toISOString(),updated_by:currentUser.id},{onConflict:"setting_key"});
  if(error)throw error;
  serviceCardImageSettings=next;
  const {error:removeError}=await supabase.storage.from("site-assets").remove([saved.path]);
  serviceImageShowPreview("");$("service-image-current").textContent="No image is currently assigned to this service.";
  $("service-image-remove").disabled=true;renderServiceImageLibrary();
  serviceImageFeedback(removeError?"Image assignment removed. The old storage file could not be deleted: "+removeError.message:"Image removed successfully from "+service.name+".");
 }catch(error){console.error(error);serviceImageFeedback("Could not remove image: "+error.message,true);}
 finally{button.disabled=!serviceCardImageSettings[service.id]?.path;button.textContent="Remove image";}
}


let serviceNameManagerRows=[];
let serviceNameOverrides={};
let activeServiceNameGroup="";
const SERVICE_NAME_GROUP_LABELS={nin:["NIN Services","Edit the customer-facing names of NIN services."],bvn:["BVN Services","Edit the customer-facing names of BVN services."],other:["Other Services","Edit the customer-facing names of CAC, TIN and other services."]};
function selectServiceNameGroup(group){
 if(!Object.prototype.hasOwnProperty.call(SERVICE_NAME_GROUP_LABELS,group))return;
 activeServiceNameGroup=group;
 const editor=$("service-names-editor"),title=$("service-names-editor-title"),description=$("service-names-editor-description");
 if(editor)editor.hidden=false;
 if(title)title.textContent=SERVICE_NAME_GROUP_LABELS[group][0];
 if(description)description.textContent=SERVICE_NAME_GROUP_LABELS[group][1];
 ["nin","bvn","other"].forEach(key=>{const box=$("service-names-"+key);if(box)box.hidden=key!==group;});
 document.querySelectorAll("[data-service-name-group]").forEach(button=>{const active=button.dataset.serviceNameGroup===group;button.classList.toggle("active",active);button.setAttribute("aria-expanded",String(active));});
}
function closeServiceNameGroup(){
 activeServiceNameGroup="";
 const editor=$("service-names-editor");if(editor)editor.hidden=true;
 ["nin","bvn","other"].forEach(key=>{const box=$("service-names-"+key);if(box)box.hidden=true;});
 document.querySelectorAll("[data-service-name-group]").forEach(button=>{button.classList.remove("active");button.setAttribute("aria-expanded","false");});
}
function serviceNameManagerGroup(name){const n=String(name||"").toLowerCase();return n.includes("nin")?"nin":n.includes("bvn")?"bvn":"other";}
function renderServiceNameManagerGroup(group){const box=$("service-names-"+group);if(!box)return;box.replaceChildren();const rows=serviceNameManagerRows.filter(row=>serviceNameManagerGroup(row.name)===group);if(!rows.length){const p=document.createElement("p");p.textContent="No services found in this group.";box.append(p);return;}rows.forEach(service=>{const row=document.createElement("div");row.className="service-name-row";const label=document.createElement("label");label.htmlFor="service-name-edit-"+service.id;label.textContent=service.name;const input=document.createElement("input");input.type="text";input.id=label.htmlFor;input.maxLength=100;input.dataset.serviceNameId=String(service.id);input.value=String(serviceNameOverrides[String(service.id)]||service.name||"");input.placeholder=service.name;row.append(label,input);box.append(row);});}
async function loadServiceNameManager(){if(String(currentProfile?.role||"").toLowerCase()!=="super_admin")return;const feedback=$("service-names-feedback");if(feedback)feedback.textContent="Loading services…";try{const [{data:services,error:e1},{data:setting,error:e2}]=await Promise.all([supabase.from("services").select("id,name").order("name"),supabase.from("site_settings").select("setting_value").eq("setting_key","service_display_names").maybeSingle()]);if(e1)throw e1;if(e2)throw e2;let value=setting?.setting_value;if(typeof value==="string"){try{value=JSON.parse(value)}catch(_){value={}}}serviceNameOverrides=value&&typeof value==="object"&&!Array.isArray(value)?value:{};serviceNameManagerRows=Array.isArray(services)?services:[];["nin","bvn","other"].forEach(renderServiceNameManagerGroup);if(feedback)feedback.textContent="Loaded "+serviceNameManagerRows.length+" services.";}catch(error){console.error("Service name manager load failed:",error);if(feedback)feedback.textContent="Unable to load service names: "+error.message;}}
async function saveServiceNameManager(){if(String(currentProfile?.role||"").toLowerCase()!=="super_admin"){showNotice("Only the Super Admin can edit service names.","error");return;}const button=$("save-service-names"),feedback=$("service-names-feedback"),next={...serviceNameOverrides};document.querySelectorAll("[data-service-name-id]").forEach(input=>{const id=String(input.dataset.serviceNameId||""),original=serviceNameManagerRows.find(row=>String(row.id)===id);if(!original)return;const value=String(input.value||"").trim();if(!value||value===String(original.name||"").trim())delete next[id];else next[id]=value;});if(button){button.disabled=true;button.textContent="Saving…";}if(feedback)feedback.textContent="Saving changes…";try{const {error}=await supabase.from("site_settings").upsert({setting_key:"service_display_names",setting_value:next,updated_at:new Date().toISOString(),updated_by:currentUser.id},{onConflict:"setting_key"});if(error)throw error;serviceNameOverrides=next;if(feedback)feedback.textContent="Saved successfully. Refresh customer pages to see the new names.";showNotice("Service names saved successfully.");}catch(error){console.error("Service name save failed:",error);if(feedback)feedback.textContent="Save failed: "+error.message;showNotice("Could not save service names: "+error.message,"error");}finally{if(button){button.disabled=false;button.textContent="Save Service Names";}}}

async function loadServiceAvailabilityManager() {
  const list = $("service-availability-list");
  const feedback = $("service-availability-feedback");
  if (!list) return;
  list.innerHTML = "<p>Loading services…</p>";
  if (feedback) feedback.textContent = "Loading current service controls…";
  try {
    const { data, error } = await supabase.from("services").select("id,name,is_enabled").order("name");
    if (error) throw error;
    serviceAvailabilityRows = Array.isArray(data) ? data : [];
    renderServiceAvailabilityManager();
    if (feedback) feedback.textContent = serviceAvailabilityRows.length + " services loaded. Changes are saved immediately.";
  } catch (error) {
    console.error("Service availability load failed:", error);
    list.innerHTML = "<p>Unable to load service controls. Please refresh and try again.</p>";
    if (feedback) feedback.textContent = "Could not load service availability: " + error.message;
  }
}

function renderServiceAvailabilityManager() {
  const list = $("service-availability-list");
  if (!list) return;
  if (!serviceAvailabilityRows.length) { list.innerHTML = "<p>No services are configured.</p>"; return; }
  list.replaceChildren();
  serviceAvailabilityRows.forEach(service => {
    const enabled = service.is_enabled !== false;
    const row = document.createElement("div"); row.className = "service-availability-row";
    const copy = document.createElement("div"); copy.className = "service-availability-copy";
    const name = document.createElement("strong"); name.textContent = service.name || "Unnamed service";
    const state = document.createElement("span"); state.className = "service-availability-state " + (enabled ? "is-on" : "is-off"); state.textContent = enabled ? "Enabled by EIS" : "Disabled by EIS";
    copy.append(name, state);
    const button = document.createElement("button"); button.type = "button"; button.className = "service-availability-toggle " + (enabled ? "is-on" : "is-off"); button.dataset.serviceAvailabilityId = String(service.id); button.dataset.nextEnabled = enabled ? "false" : "true"; button.textContent = enabled ? "Turn off" : "Turn on";
    row.append(copy, button); list.append(row);
  });
}

async function toggleServiceAvailability(button) {
  const id = String(button?.dataset.serviceAvailabilityId || "");
  const service = serviceAvailabilityRows.find(row => String(row.id) === id);
  if (!service) return;
  const nextEnabled = button.dataset.nextEnabled === "true";
  const action = nextEnabled ? "enable" : "disable";
  if (!confirm((nextEnabled ? "Enable " : "Disable ") + service.name + "?")) return;
  button.disabled = true; button.textContent = "Saving…";
  try {
    const { data, error } = await supabase.from("services").update({ is_enabled: nextEnabled }).eq("id", id).select("id,name,is_enabled").single();
    if (error) throw error;
    serviceAvailabilityRows = serviceAvailabilityRows.map(row => String(row.id) === id ? data : row);
    renderServiceAvailabilityManager();
    const feedback = $("service-availability-feedback");
    if (feedback) feedback.textContent = service.name + (nextEnabled ? " is enabled. Customers can use it again." : " is disabled. Customers will see “Temporarily Unavailable from EIS”.");
    showNotice(service.name + (nextEnabled ? " enabled successfully." : " disabled successfully."));
  } catch (error) {
    console.error("Service availability update failed:", error);
    button.disabled = false; button.textContent = nextEnabled ? "Turn on" : "Turn off";
    const feedback = $("service-availability-feedback");
    if (feedback) feedback.textContent = "Could not " + action + " this service: " + error.message;
    showNotice("Service availability was not changed: " + error.message, "error");
  }
}


const ADMIN_FONT_DEFAULTS = { bodyFont: "Inter", headingFont: "Manrope" };
const ADMIN_FONT_FAMILIES = new Set(["Inter", "Manrope", "DM Sans", "Plus Jakarta Sans", "Nunito Sans", "Roboto", "system"]);

function applyAdminFontSettings(settings = ADMIN_FONT_DEFAULTS) {
    const bodyFont = ADMIN_FONT_FAMILIES.has(settings.bodyFont) ? settings.bodyFont : ADMIN_FONT_DEFAULTS.bodyFont;
    const headingFont = ADMIN_FONT_FAMILIES.has(settings.headingFont) ? settings.headingFont : ADMIN_FONT_DEFAULTS.headingFont;
    const fontStack = value => value === "system"
        ? 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
        : '"' + value + '", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    document.body.style.setProperty("--eis-admin-body-font", fontStack(bodyFont));
    document.body.style.setProperty("--eis-admin-heading-font", fontStack(headingFont));
    const bodySelect = $("admin-font-body"), headingSelect = $("admin-font-heading");
    if (bodySelect) bodySelect.value = bodyFont;
    if (headingSelect) headingSelect.value = headingFont;
    const preview = $("admin-font-preview");
    if (preview) {
        preview.style.setProperty("--preview-body-font", fontStack(bodyFont));
        preview.style.setProperty("--preview-heading-font", fontStack(headingFont));
    }
    return { bodyFont, headingFont };
}

function setupAdminFontSettings() {
    const form = $("admin-font-settings-form");
    if (!form || form.dataset.ready === "true") return;
    form.dataset.ready = "true";
    const updatePreview = () => applyAdminFontSettings({
        bodyFont: $("admin-font-body")?.value || ADMIN_FONT_DEFAULTS.bodyFont,
        headingFont: $("admin-font-heading")?.value || ADMIN_FONT_DEFAULTS.headingFont
    });
    $("admin-font-body")?.addEventListener("change", updatePreview);
    $("admin-font-heading")?.addEventListener("change", updatePreview);
    $("admin-font-reset")?.addEventListener("click", () => {
        applyAdminFontSettings(ADMIN_FONT_DEFAULTS);
        form.requestSubmit();
    });
    form.addEventListener("submit", async event => {
        event.preventDefault();
        const button = $("admin-font-save"), feedback = $("admin-font-feedback");
        const settings = {
            bodyFont: $("admin-font-body")?.value || ADMIN_FONT_DEFAULTS.bodyFont,
            headingFont: $("admin-font-heading")?.value || ADMIN_FONT_DEFAULTS.headingFont
        };
        if (!ADMIN_FONT_FAMILIES.has(settings.bodyFont) || !ADMIN_FONT_FAMILIES.has(settings.headingFont)) {
            if (feedback) feedback.textContent = "Please choose a font from the available list.";
            return;
        }
        button.disabled = true;
        if (feedback) { feedback.dataset.state = "loading"; feedback.textContent = "Saving font preferences…"; }
        try {
            const { error } = await supabase.from("site_settings").upsert({
                setting_key: "admin_font_preferences",
                setting_value: settings,
                updated_at: new Date().toISOString(),
                updated_by: currentUser.id
            }, { onConflict: "setting_key" });
            if (error) throw error;
            applyAdminFontSettings(settings);
            if (feedback) { feedback.dataset.state = "success"; feedback.textContent = "Font preferences saved. They will remain active when you return to Admin."; }
            showNotice("Admin font settings saved successfully.");
        } catch (error) {
            console.error("Admin font settings save failed:", error);
            if (feedback) { feedback.dataset.state = "error"; feedback.textContent = "Could not save font settings: " + (error?.message || "Please try again."); }
            showNotice("Could not save Admin font settings.", "error");
        } finally {
            button.disabled = false;
        }
    });
}

async function loadAdminFontSettings() {
    const feedback = $("admin-font-feedback");
    applyAdminFontSettings(ADMIN_FONT_DEFAULTS);
    try {
        const { data, error } = await supabase.from("site_settings")
            .select("setting_value").eq("setting_key", "admin_font_preferences").maybeSingle();
        if (error) throw error;
        const saved = data?.setting_value && typeof data.setting_value === "object" ? data.setting_value : ADMIN_FONT_DEFAULTS;
        applyAdminFontSettings(saved);
        if (feedback) { feedback.dataset.state = "success"; feedback.textContent = data ? "Your saved font preferences are active." : "Default fonts are active. Choose your preferred fonts and save."; }
    } catch (error) {
        console.warn("Could not load Admin font preferences:", error);
        if (feedback) { feedback.dataset.state = "error"; feedback.textContent = "Saved font preferences could not be loaded. The default fonts are being used."; }
    }
}


async function initializeAdmin() {
try {
const {
data: { session },
error
} = await supabase.auth.getSession();

if (error) throw error;

if (!session?.user) {
window.location.replace("index.html");
return;
}

currentUser = session.user;

const { data: profile, error: profileError } = await supabase
.from("profiles")
.select("id,email,full_name,phone,role")
.eq("id", currentUser.id)
.single();

if (profileError) throw profileError;

if (
!profile ||
!["admin", "super_admin"].includes(
String(profile.role || "").toLowerCase()
)
) {
showNotice(
"Access denied. Administrator permission is required.",
"error"
);
await supabase.auth.signOut();
window.location.replace("index.html");
return;
}

adminAccessVerified = true;
currentProfile = profile;

const isSuperAdmin = String(profile.role || "").toLowerCase() === "super_admin";
const partnershipLink = document.querySelector('[data-section="partnership"]');
const partnershipSection = $("section-partnership");
const siteSettingsLink = document.querySelector('[data-section="site-settings"]');
const siteSettingsSection = $("section-site-settings");
const staffManagementLink = document.querySelector('[data-section="staff-management"]');
const staffManagementSection = $("section-staff-management");
const serviceImagesLink = document.querySelector('[data-section="service-images"]');
const serviceImagesSection = $("section-service-images");
const categoryImagesLink = document.querySelector('[data-section="category-images"]');
const categoryImagesSection = $("section-category-images");
const serviceAvailabilityLink = document.querySelector('[data-section="service-availability"]');
const serviceAvailabilitySection = $("section-service-availability");
const serviceNamesLink = document.querySelector('[data-section="service-names"]');
const serviceNamesSection = $("section-service-names");
const superAdminWalletLink = document.querySelector('[data-section="super-admin-wallet"]');
const superAdminWalletSection = $("section-super-admin-wallet");
const verificationTemplateLink = document.querySelector('[data-section="verification-templates"]');
const verificationTemplateSection = $("section-verification-templates");
if (!isSuperAdmin) {
  document.querySelector('[data-section="audit-log"]')?.remove();
  $("section-audit-log")?.remove();
  siteSettingsLink?.remove();
  siteSettingsSection?.remove();
  staffManagementLink?.remove();
  staffManagementSection?.remove();
  verificationTemplateLink?.remove();
  verificationTemplateSection?.remove();
  serviceImagesLink?.remove();
  serviceImagesSection?.remove();
  categoryImagesLink?.remove();
  categoryImagesSection?.remove();
   serviceNamesLink?.remove();
   serviceNamesSection?.remove();
  superAdminWalletLink?.remove();
  superAdminWalletSection?.remove();
}

updateAdminIdentity();
updateDate();
setupNavigation();
setupVerificationReconciliation();
setupAdminNavigationSearch();
setupServiceImageManager();
setupCategoryImageManager();
setupSidebar();
setupEventListeners();
setupGoogleFormSettings();
setupMaintenanceMode();
setupAdminFontSettings();
setupArewaSmartPanel();
await loadAdminFontSettings();
await loadAllDashboardData();

// Restore the exact Admin workspace (section and nested view) after refresh.
const adminHashMatch = window.location.hash.match(/^#admin\/([a-z-]+)$/);
const hashSection = adminHashMatch ? adminHashMatch[1] : "";
const savedSection = hashSection || sessionStorage.getItem("eis_admin_current_section");
const allowedSections = new Set([
"overview",
"marketplace",
"applications",
"payments",
"verification-reconciliation",
"reports",
"customers",
"customer-care",
"prices",
"broadcast",
"account-security",
"partnership",
"service-availability",
...(isSuperAdmin ? ["site-settings", "staff-management", "audit-log", "verification-templates", "service-images", "category-images", "service-names", "super-admin-wallet"] : [])
]);
const sectionToRestore = allowedSections.has(savedSection) ? savedSection : "overview";
const savedPreviousSection = sessionStorage.getItem("eis_admin_previous_section");
previousAdminSection = allowedSections.has(savedPreviousSection) && savedPreviousSection !== sectionToRestore
    ? savedPreviousSection
    : (sectionToRestore !== "overview" ? "overview" : null);
openSection(sectionToRestore);

// Applications has a nested service workspace; restore it after its data is ready.
if (sectionToRestore === "applications") {
    let savedService = "";
    try { savedService = sessionStorage.getItem("eis_admin_application_service") || ""; } catch (_) {}
    const availableService = [...new Set([
        ...servicesCache.map(item => getServiceCardDisplayName(item.name)),
        ...applicationsCache.map(item => getApplicationServiceDisplayName(item))
    ])].find(name => name.toLocaleLowerCase() === savedService.toLocaleLowerCase());
    if (availableService) {
        const filter = $("application-service-filter");
        if (filter) filter.value = availableService;
        if ($("application-service-title")) $("application-service-title").textContent = availableService + " Applications";
        if ($("application-services-home")) $("application-services-home").hidden = true;
        if ($("application-service-detail")) $("application-service-detail").hidden = false;
        renderApplications();
    } else {
        try { sessionStorage.removeItem("eis_admin_application_service"); } catch (_) {}
    }
}

// Customer Care also contains a nested conversation view. Re-open the same
// conversation only after the inbox has finished loading.
if (sectionToRestore === "customer-care") {
    let savedConversationId = "";
    try { savedConversationId = sessionStorage.getItem("eis_admin_current_conversation") || ""; } catch (_) {}
    if (savedConversationId && conversationsCache.some(item => String(item.id) === savedConversationId)) {
        await openConversation(savedConversationId);
    }
}

// The early-paint restore attributes in admin.html are temporary. If they
// remain on <html>, their CSS keeps forcing the originally restored section
// to display even after the sidebar changes the .active section.
document.documentElement.removeAttribute("data-admin-restore-section");
document.documentElement.removeAttribute("data-admin-restore-service");
isRestoringAdminNavigation = false;

// Reveal the Admin interface only after the saved section and nested view
// have been restored, preventing the default page from flashing first.
document.body.inert = false;
document.documentElement.classList.remove("eis-admin-auth-pending");
document.body.classList.remove("admin-initializing");

setupRealtime();

console.log("EIS Admin Dashboard initialized.");
 } catch (error) {
console.error("Admin initialization error:", error);
if (!adminAccessVerified) {
    window.location.replace("index.html");
    return;
}
document.body.inert = false;
document.documentElement.classList.remove("eis-admin-auth-pending");
document.body.classList.remove("admin-initializing");
showNotice(
error.message || "Unable to initialize admin dashboard.",
"error"
);
}
}

function updateAdminIdentity() {
if (!currentProfile) return;

const name =
currentProfile.full_name ||
currentProfile.email ||
"Administrator";

const email = currentProfile.email || "";
const role = currentProfile.role || "admin";

if ($("sidebar-admin-name")) {
$("sidebar-admin-name").textContent = name;
}

if ($("sidebar-admin-role")) {
$("sidebar-admin-role").textContent = role;
}

if ($("admin-avatar")) {
$("admin-avatar").textContent = getInitials(name);
}

if ($("settings-admin-name")) {
$("settings-admin-name").textContent = name;
}

if ($("settings-admin-email")) {
$("settings-admin-email").textContent = email;
}

if ($("settings-admin-role")) {
$("settings-admin-role").textContent = role;
}

if ($("admin-name")) {
$("admin-name").textContent = name;
}

if ($("admin-email")) {
$("admin-email").textContent = email;
}
}

function updateDate() {
if ($("admin-date")) {
$("admin-date").textContent =
new Date().toLocaleDateString("en-NG", {
weekday: "short",
day: "numeric",
month: "short",
year: "numeric"
});
}

if ($("admin-year")) {
$("admin-year").textContent =
new Date().getFullYear();
}
}

async function loadAllDashboardData() {
// Load service schemas before applications so custom fields can be
// rendered in the exact order configured in the Service Form Builder.
const [servicesResult, conversationsResult] = await Promise.allSettled([
loadServices(),
loadConversations()
]);
const applicationsLoaded = await loadApplications();
const attentionLoaded = await loadOverviewAttention();

renderStatistics();
const servicesLoaded = servicesResult.status === "fulfilled" && servicesResult.value === true;
const conversationsLoaded = conversationsResult.status === "fulfilled" && conversationsResult.value === true;
return {
ok: servicesLoaded && conversationsLoaded && applicationsLoaded === true && attentionLoaded === true,
failed: [
...(!servicesLoaded ? ["services"] : []),
...(!conversationsLoaded ? ["conversations"] : []),
...(applicationsLoaded !== true ? ["applications"] : []),
...(attentionLoaded !== true ? ["verification requests"] : [])
]
};
}

function renderStatistics() {
const total = applicationsCache.length;

const review = applicationsCache.filter(app => {
return [
"in_review",
"in_progress"
].includes(normalizeStatus(app.status));
}).length;

const completed = applicationsCache.filter(app => {
return normalizeStatus(app.status) === "completed";
}).length;

if ($("stat-total")) {
$("stat-total").textContent = total.toLocaleString();
}

if ($("stat-review")) {
$("stat-review").textContent = review.toLocaleString();
}

if ($("stat-completed")) {
$("stat-completed").textContent = completed.toLocaleString();
}

if ($("stat-products")) {
$("stat-products").textContent = servicesCache.length.toLocaleString();
}

renderRecentApplications();

if ($("applications-badge")) {
const seen = getSeenApplicationIds();
const unreadCount = applicationsCache.filter(app => !seen.has(String(app.id))).length;
$("applications-badge").textContent = unreadCount;
$("applications-badge").style.display = unreadCount ? "inline-flex" : "none";
}

const unread = conversationsCache.reduce((sum, conversation) => {
return sum + Number(conversation.unread_admin_count || 0);
}, 0);

if ($("chat-badge")) {
$("chat-badge").textContent = unread;
}
}

function renderRecentApplications() {
const container = $("admin-recent-applications");
if (!container) return;

const recent = applicationsCache.slice(0, 5);
const count = $("overview-recent-count");
if (count) count.textContent = `Latest ${recent.length}`;

if (!recent.length) {
container.innerHTML = `<tr><td colspan="5"><div class="overview-recent-empty">No applications have been received yet.</div></td></tr>`;
return;
}

container.innerHTML = recent.map(app => {
const profile = app.customer || {};
const accountName = String(profile.full_name || "").trim();
const customerName = accountName && accountName.toLowerCase() !== "customer"
    ? accountName
    : (profile.email || "Customer details unavailable");
const reference = formatApplicationReference(app.reference_id ?? app.application_id ?? app.id ?? "Unavailable");
const serviceName = getApplicationServiceDisplayName(app);
const statusText = String(app.status || "In review").replace(/[_-]+/g, " ").replace(/\b\w/g, part => part.toUpperCase());
const statusKey = normalizeStatus(app.status);
const statusClass = statusKey === "completed" ? "is-completed"
    : statusKey === "in_review" || statusKey === "pending" ? "is-review"
    : statusKey === "in_progress" || statusKey === "processing" ? "is-progress"
    : statusKey === "failed" || statusKey === "rejected" ? "is-failed" : "is-neutral";
return `
<tr>
<td><span class="overview-reference">${escapeHTML(reference)}</span></td>
<td><span class="overview-customer-name">${escapeHTML(customerName)}</span></td>
<td><span class="overview-service-name">${escapeHTML(serviceName)}</span></td>
<td><span class="overview-submitted-date">${escapeHTML(formatDate(app.created_at))}</span></td>
<td><span class="overview-status ${statusClass}">${escapeHTML(statusText)}</span></td>
</tr>
`;
}).join("");
}

function renderOverviewAttentionRequests() {
const container = $("overview-attention-list");
if (!container) return;
const sort = $("overview-attention-sort");
const direction = sort?.value === "oldest" ? 1 : -1;
const requests = [...overviewAttentionRequests].sort((a, b) => {
const aDate = Date.parse(a.created_at || a.updated_at || "") || 0;
const bDate = Date.parse(b.created_at || b.updated_at || "") || 0;
return (aDate - bDate) * direction;
});
if (!requests.length) {
container.innerHTML = '<div class="overview-attention-empty"><strong>No verification requests need review</strong><span>There are currently no requests awaiting provider confirmation or manual reconciliation.</span></div>';
return;
}
container.innerHTML = requests.slice(0, 6).map(row => {
const status = String(row.status || "unknown").toLowerCase();
const statusLabel = status === "unknown" ? "Needs review" : status.replace(/[_-]+/g, " ").replace(/\b\w/g, part => part.toUpperCase());
const requestId = String(row.id || "").slice(0, 8).toUpperCase() || "Unavailable";
const customerName = String(row.customer_name || "Customer");
const customerEmail = String(row.customer_email || "");
const customer = customerEmail ? customerName + " · " + customerEmail : customerName;
const serviceName = String(row.service_name || "Identity verification");
const amount = formatCurrency(row.charged_amount);
const date = formatShortDate(row.created_at || row.updated_at) || "Date unavailable";
const statusClass = status === "processing" ? "is-processing" : "is-unclassified";
return '<article class="overview-attention-row"><div class="overview-attention-main"><strong>' + escapeHTML(serviceName) + '</strong><span>' + escapeHTML(customer) + ' · Request ' + escapeHTML(requestId) + ' · ' + escapeHTML(amount) + '</span></div><span class="overview-attention-status ' + statusClass + '">' + escapeHTML(statusLabel) + '</span><time>' + escapeHTML(date) + '</time></article>';
}).join("");
if (requests.length > 6) {
container.insertAdjacentHTML("beforeend", '<p class="overview-attention-more">' + (requests.length - 6).toLocaleString() + " more requests are available in the verification queue.</p>");
}
}

async function loadOverviewAttention() {
const container = $("overview-attention-list");
if (!container) return true;
const role = String(currentProfile?.role || "").toLowerCase();
if (!currentUser || !["admin", "super_admin"].includes(role)) {
container.textContent = "Administrator permission is required to view verification requests.";
return false;
}
const loadId = ++overviewAttentionLoadSequence;
const count = $("overview-attention-count");
const sort = $("overview-attention-sort");
if (sort && !sort.dataset.bound) {
sort.addEventListener("change", renderOverviewAttentionRequests);
sort.dataset.bound = "true";
}
if (count) count.textContent = "Loading…";
container.innerHTML = '<div class="admin-loading">Loading verification requests...</div>';
try {
const result = await invokeArewaAdminAction({ action: "admin_list" });
if (loadId !== overviewAttentionLoadSequence) return false;
overviewAttentionRequests = Array.isArray(result.requests) ? result.requests : [];
if (count) count.textContent = overviewAttentionRequests.length.toLocaleString() + (overviewAttentionRequests.length === 1 ? " open request" : " open requests");
renderOverviewAttentionRequests();
return true;
} catch (error) {
if (loadId !== overviewAttentionLoadSequence) return false;
overviewAttentionRequests = [];
if (count) count.textContent = "Unavailable";
container.innerHTML = '<div class="overview-attention-empty"><strong>Verification requests could not be loaded</strong><span>Refresh the dashboard or open the Partnership section to retry the verification queue.</span></div>';
console.warn("Overview verification queue error:", error);
return false;
}
}

function captureApplicationListPosition() {
const cards = [...document.querySelectorAll("[data-application-card]")];
const anchor = cards.find(card => {
const rect = card.getBoundingClientRect();
return rect.bottom > 0 && rect.top < window.innerHeight;
});
return {
scrollX: window.scrollX,
scrollY: window.scrollY,
cardId: anchor?.getAttribute("data-application-card") || null,
cardTop: anchor ? anchor.getBoundingClientRect().top : null
};
}

function restoreApplicationListPosition(position) {
if (!position) return;
const restore = () => {
if (position.cardId) {
const card = [...document.querySelectorAll("[data-application-card]")]
.find(item => item.getAttribute("data-application-card") === position.cardId);
if (card) {
const difference = card.getBoundingClientRect().top - position.cardTop;
window.scrollTo(position.scrollX, window.scrollY + difference);
return;
}
}
window.scrollTo(position.scrollX, position.scrollY);
};
requestAnimationFrame(() => requestAnimationFrame(restore));
}

function getServiceMessageSeenAt() {
    try {
        const saved = JSON.parse(localStorage.getItem("eis_admin_service_message_seen_at") || "{}");
        return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    } catch {
        return {};
    }
}

function markServiceMessagesAsSeen(serviceName) {
    const key = String(serviceName || "").trim().toLocaleLowerCase();
    const latestAt = serviceUnreadLatestAt.get(key);
    if (!key || !latestAt) return;

    const seenAt = getServiceMessageSeenAt();
    seenAt[key] = latestAt;
    try {
        localStorage.setItem("eis_admin_service_message_seen_at", JSON.stringify(seenAt));
    } catch (error) {
        console.warn("Could not save service message read state:", error);
    }

    serviceUnreadCounts.set(key, 0);
    renderApplicationServiceTabs();
}

async function refreshServiceUnreadCounts() {
    try {
        const { data: conversations, error: conversationsError } = await supabase
            .from("chat_conversations")
            .select("id,customer_id")
            .gt("unread_admin_count", 0);

        if (conversationsError) throw conversationsError;

        const conversationCustomer = new Map(
            (conversations || []).map(item => [String(item.id), String(item.customer_id || "")])
        );
        const conversationIds = [...conversationCustomer.keys()];

        if (!conversationIds.length) {
            serviceUnreadCounts = new Map();
            serviceUnreadLatestAt = new Map();
            renderApplicationServiceTabs();
            return;
        }

        const { data: unreadMessages, error: messagesError } = await supabase
            .from("chat_messages")
            .select("conversation_id,created_at")
            .in("conversation_id", conversationIds)
            .eq("sender_role", "customer")
            .eq("is_read", false);

        if (messagesError) throw messagesError;

        const seenAt = getServiceMessageSeenAt();
        const nextCounts = new Map();
        const nextLatestAt = new Map();
        const countedCustomersByService = new Map();

        applicationsCache.forEach(app => {
            const serviceName = getApplicationServiceDisplayName(app);
            const customerId = String(app.user_id || "");
            if (!serviceName || !customerId) return;

            const key = serviceName.toLocaleLowerCase();
            if (!countedCustomersByService.has(key)) countedCustomersByService.set(key, new Set());
            const counted = countedCustomersByService.get(key);
            if (counted.has(customerId)) return;
            counted.add(customerId);

            const customerUnread = (unreadMessages || []).filter(message =>
                conversationCustomer.get(String(message.conversation_id)) === customerId
            );
            const newestUnreadAt = customerUnread.reduce((latest, message) => {
                const timestamp = new Date(message.created_at || 0).getTime();
                return Number.isFinite(timestamp) && timestamp > latest ? timestamp : latest;
            }, 0);

            if (!newestUnreadAt) return;
            const latestISO = new Date(newestUnreadAt).toISOString();
            const lastSeenTime = new Date(seenAt[key] || 0).getTime();
            if (newestUnreadAt <= lastSeenTime) return;

            const unreadSinceSeen = customerUnread.filter(message =>
                new Date(message.created_at || 0).getTime() > lastSeenTime
            ).length;

            if (unreadSinceSeen > 0) {
                nextCounts.set(key, (nextCounts.get(key) || 0) + unreadSinceSeen);
                const existingLatest = nextLatestAt.get(key) || "";
                if (!existingLatest || newestUnreadAt > new Date(existingLatest).getTime()) {
                    nextLatestAt.set(key, latestISO);
                }
            }
        });

        serviceUnreadCounts = nextCounts;
        serviceUnreadLatestAt = nextLatestAt;
        renderApplicationServiceTabs();
    } catch (error) {
        console.warn("Could not refresh unread application-message counts:", error);
    }
}

async function loadApplications() {
const listPosition = captureApplicationListPosition();
setLoading("applications-full-list", "Loading applications...");

const { data, error } = await supabase
.rpc("admin_list_applications");

if (error) {
console.error("Applications error:", error);
showError("applications-full-list", error.message);
return false;
}

// Keep the newest customer submissions first, even if the RPC
// response ordering changes in a future database update.
applicationsCache = (data || []).slice().sort((a, b) => {
const dateA = new Date(a.created_at || 0).getTime();
const dateB = new Date(b.created_at || 0).getTime();
return dateB - dateA;
});
initializeServiceApplicationSeenBaseline();
await loadApplicationCustomers();
await refreshServiceUnreadCounts();
updateApplicationServiceOptions();
renderApplications();
restoreApplicationListPosition(listPosition);
if ($("section-applications")?.classList.contains("active")) markApplicationsAsSeen();
renderStatistics();
return true;
}

async function loadApplicationCustomers() {
const userIds = [
...new Set(
applicationsCache
.map(app => app.user_id)
.filter(Boolean)
)
];

if (!userIds.length) return;

const { data, error } = await supabase
.rpc("admin_get_application_customers", {
p_user_ids: userIds
});

if (error) {
console.warn("Could not load application customers:", error);
return;
}

const profileMap = new Map(
(data || []).map(profile => [profile.id, profile])
);

applicationsCache = applicationsCache.map(app => ({
...app,
customer: profileMap.get(app.user_id) || null
}));
}

function getApplicationFields(app) {
const fields = [];
const formData = (() => {
if (app.form_data && typeof app.form_data === "object" && !Array.isArray(app.form_data)) return app.form_data;
if (typeof app.form_data === "string") {
try {
const parsed = JSON.parse(app.form_data);
return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
} catch { return {}; }
}
return {};
})();
const configuredService = servicesCache.find(service => String(service.id) === String(app.service_id));
const configuredSchema = Array.isArray(configuredService?.form_schema) ? configuredService.form_schema : [];
if (configuredSchema.length) {
const seen = new Set();
configuredSchema.forEach(field => {
const key = String(field?.key || field?.name || "").trim();
if (!key || seen.has(key) || !Object.prototype.hasOwnProperty.call(formData, key)) return;
seen.add(key);
const value = formData[key];
if (value === null || value === undefined || value === "") return;
let display = value;
if (typeof display === "object") {
try { display = JSON.stringify(display, null, 2); } catch { display = String(display); }
}
fields.push({ label: String(field.label || key) + ":", value: String(display) });
});
Object.keys(formData).forEach(key => {
if (seen.has(key) || formData[key] === null || formData[key] === undefined || formData[key] === "") return;
const value = formData[key];
let display = value;
if (typeof display === "object") {
try { display = JSON.stringify(display, null, 2); } catch { display = String(display); }
}
const label = key.replace(/([A-Z])/g, " $1").replace(/[_-]+/g, " ").replace(/\\s+/g, " ").trim().replace(/\\b\\w/g, character => character.toUpperCase()) + ":";
fields.push({ label, value: String(display) });
});
return fields;
}
const orderedFields = [
["KEGOW / PARKWAY ACCOUNT NUMBER:", ["kegow_acc_number", "parkway_acc_number"]],
["AGENT LOCATION STATE:", ["agent_location_state"]],
["BVN NO:", ["bvn_no"]],
["BANK NAME:", ["bank_name"]],
["ACCOUNT NO:", ["account_no"]],
["ACCOUNT NAME:", ["account_name"]],
["AGENT FIRST NAME:", ["agent_first_name"]],
["MIDDLE NAME:", ["middle_name"]],
["LAST NAME:", ["last_name"]],
["EMAIL:", ["email"]],
["ALTERNATIVE EMAIL:", ["alternative_email"]],
["PHONE NO.:", ["phone", "phone_no"]],
["ALTERNATIVE PHONE NO.:", ["alternative_phone_no", "alternative_phone"]],
["HOME ADDRESS:", ["home_address"]],
["STATE OF RESIDENCE:", ["state_of_residence"]],
["DATE OF BIRTH:", ["date_of_birth"]],
["LOCAL GOVT:", ["local_govt", "local_government"]],
["GEO POLITICAL ZONE:", ["geo_political_zone", "geopolitical_zone"]]
];
const usedKeys = new Set();
const addField = (label, key) => {
const value = formData[key];
if (value === null || value === undefined || value === "") return;
usedKeys.add(key);
let display = value;
if (typeof display === "object") {
try { display = JSON.stringify(display, null, 2); }
catch { display = String(display); }
}
fields.push({ label, value: String(display) });
};
orderedFields.forEach(([label, keys]) => {
const key = keys.find(name => Object.prototype.hasOwnProperty.call(formData, name));
if (key !== undefined) addField(label, key);
});
// Keep future service forms readable in Admin without requiring a code
// change every time a new service introduces additional fields.
Object.keys(formData).forEach(key => {
if (usedKeys.has(key)) return;
const value = formData[key];
if (value === null || value === undefined || value === "") return;
const label = key
.replace(/([A-Z])/g, " $1")
.replace(/[_-]+/g, " ")
.replace(/\\s+/g, " ")
.trim()
.replace(/\\b\\w/g, character => character.toUpperCase()) + ":";
addField(label, key);
});
return fields;
}
function getApplicationHTML(app) {
const account = app.customer || {};
const accountEmail = account.email || "Account email unavailable";
const savedAccountName = String(account.full_name || "").trim();
const accountName = savedAccountName && savedAccountName.toLowerCase() !== "customer"
? savedAccountName
: accountEmail;
const rawReference = app.reference_id ?? app.application_id ?? app.id ?? "Unavailable";
const reference = formatApplicationReference(rawReference);
const referenceDisplay = reference.length > 18
? `${reference.slice(0, 10)}...${reference.slice(-6)}`
: reference;
const fields = getApplicationFields(app);
const pairs = fields.map(field => [field]);
const options = [
["In review", "In Review"],
["In progress", "In Progress"],
["Completed", "Completed"],
["Rejected", "Rejected"]
];
return `
<article class="admin-app-item admin-application-card" data-application-card="${escapeHTML(app.id)}">
<header class="admin-application-card-head">
<button type="button" class="admin-application-summary" data-toggle-application="${escapeHTML(app.id)}" aria-expanded="false" aria-controls="application-details-${escapeHTML(app.id)}">
<span class="admin-application-title">
<strong class="admin-account-name">${escapeHTML(accountName)}</strong>
<span class="admin-account-email">${escapeHTML(accountEmail)}</span>
<span class="admin-application-reference" title="${escapeHTML(String(reference))}">Reference: ${escapeHTML(String(referenceDisplay))}</span>
</span>
<span class="admin-application-summary-meta">
<time>Submitted: ${escapeHTML(formatDate(app.created_at))}</time>
<span class="admin-status ${escapeHTML(normalizeStatus(app.status))}">${escapeHTML(String(app.status || "In review").replace(/_/g, " "))}</span>
<span class="admin-application-expand-mark" aria-hidden="true">+</span>
</span>
</button>
</header>
<div class="admin-application-details" id="application-details-${escapeHTML(app.id)}" hidden>
<div class="admin-expanded-reference">
<span class="admin-application-label">Full Reference Number</span>
<strong class="admin-application-value">${escapeHTML(String(reference))}</strong>
<button type="button" class="admin-copy-button" data-copy-value="${escapeHTML(String(reference))}" aria-label="Copy full reference number">Copy</button>
</div>
<div class="admin-application-fields">
${pairs.map(pair => `
<div class="admin-application-row">
${pair.map(field => field ? `
<div class="admin-application-field">
<span class="admin-application-label">${escapeHTML(field.label)}</span>
<strong class="admin-application-value">${escapeHTML(field.value)}</strong>
<button type="button" class="admin-copy-button" data-copy-value="${escapeHTML(field.value)}" aria-label="Copy ${escapeHTML(field.label)}">Copy</button>
</div>` : '<div class="admin-application-field admin-application-field-empty"></div>').join("")}
</div>`).join("")}
</div>
<footer class="admin-application-card-foot">
<div class="admin-application-status-control">
<label for="application-status-${escapeHTML(app.id)}">Status:</label>
<select id="application-status-${escapeHTML(app.id)}" class="admin-status-select" data-app-status="${escapeHTML(app.id)}" aria-label="Change application status">
${options.map(([value, label]) => `
<option value="${escapeHTML(value)}" ${String(app.status || "In review").toLowerCase() === value.toLowerCase() ? "selected" : ""}>${label}</option>
`).join("")}
</select>
<button type="button" class="admin-primary-button admin-save-status" data-save-app-status="${escapeHTML(app.id)}">Save Status</button>
</div>
<div class="admin-application-actions">
<button type="button" class="admin-copy-all-button" data-copy-application="${escapeHTML(app.id)}">Copy All Information</button>
<button type="button" class="admin-send-application" data-send-application="${escapeHTML(app.id)}" aria-label="Send application to Google Forms">
<span class="admin-send-bot" aria-hidden="true">
<svg viewBox="0 0 32 32" role="img" focusable="false">
<path d="M16 3v4M13.5 3h5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
<rect x="5" y="8" width="22" height="18" rx="6" fill="currentColor" opacity=".16"/>
<rect x="7" y="10" width="18" height="14" rx="4" fill="none" stroke="currentColor" stroke-width="2"/>
<circle cx="12.5" cy="16" r="1.7" fill="currentColor"/>
<circle cx="19.5" cy="16" r="1.7" fill="currentColor"/>
<path d="M12 20h8M3 14v6M29 14v6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
</svg>
</span>
<span class="admin-send-copy"><strong>Send</strong><small>to Google Forms</small></span>
<span class="admin-send-arrow" aria-hidden="true">↗</span>
</button>
</div>
</footer>
</div>
</article>`;
}

function getSeenApplicationIds() {
try {
const saved = JSON.parse(localStorage.getItem("eis_admin_seen_application_ids") || "[]");
return new Set(Array.isArray(saved) ? saved.map(String) : []);
} catch { return new Set(); }
}

// Track which individual applications have been opened from their service card.
// Existing applications are treated as the initial baseline, so the new badge
// only appears for submissions received after this feature is enabled.
function getSeenServiceApplicationIds() {
try {
const saved = JSON.parse(localStorage.getItem("eis_admin_seen_service_application_ids") || "[]");
return new Set(Array.isArray(saved) ? saved.map(String) : []);
} catch { return new Set(); }
}

function initializeServiceApplicationSeenBaseline() {
try {
const key = "eis_admin_seen_service_application_ids";
if (localStorage.getItem(key) !== null) return;
const existingIds = applicationsCache
.map(app => app?.id)
.filter(id => id !== null && id !== undefined)
.map(String);
localStorage.setItem(key, JSON.stringify(existingIds));
} catch (error) {
console.warn("Could not initialize service application read state:", error);
}
}

function markServiceApplicationsAsSeen(serviceName) {
const key = String(serviceName || "").trim().toLocaleLowerCase();
if (!key) return;
const seen = getSeenServiceApplicationIds();
applicationsCache.forEach(app => {
const appService = getApplicationServiceDisplayName(app).trim().toLocaleLowerCase();
if (appService === key && app?.id !== null && app?.id !== undefined) {
seen.add(String(app.id));
}
});
try {
localStorage.setItem("eis_admin_seen_service_application_ids", JSON.stringify([...seen]));
} catch (error) {
console.warn("Could not save service application read state:", error);
}
renderApplicationServiceTabs();
}

function markApplicationsAsSeen() {
const seen = getSeenApplicationIds();
applicationsCache.forEach(app => {
if (app?.id !== null && app?.id !== undefined) seen.add(String(app.id));
});
try {
localStorage.setItem("eis_admin_seen_application_ids", JSON.stringify([...seen]));
} catch (error) {
console.warn("Could not save application read state:", error);
}
renderStatistics();
}

async function copyTextToClipboard(value, button = null) {
const originalText = button?.textContent || "Copy";
const originalScrollX = window.scrollX;
const originalScrollY = window.scrollY;

try {
if (navigator.clipboard && window.isSecureContext) {
await navigator.clipboard.writeText(String(value));
} else {
const input = document.createElement("textarea");
input.value = String(value);
input.setAttribute("readonly", "");
input.style.position = "fixed";
input.style.top = "0";
input.style.left = "-9999px";
input.style.width = "1px";
input.style.height = "1px";
input.style.opacity = "0";
document.body.appendChild(input);
input.focus({ preventScroll: true });
input.select();
input.setSelectionRange(0, input.value.length);
const copied = document.execCommand("copy");
input.remove();
if (!copied) throw new Error("Copy command was not successful.");
}

if (button) {
button.textContent = "Copied ✓";
button.classList.add("is-copied");
button.setAttribute("aria-label", "Copied successfully");
clearTimeout(button._copyResetTimer);
button._copyResetTimer = setTimeout(() => {
if (!button.isConnected) return;
button.textContent = originalText;
button.classList.remove("is-copied");
button.removeAttribute("aria-label");
}, 1800);
}
} catch (error) {
console.error("Copy error:", error);
if (button) {
button.textContent = "Copy failed";
button.classList.add("is-copy-error");
setTimeout(() => {
if (!button.isConnected) return;
button.textContent = originalText;
button.classList.remove("is-copy-error");
button.removeAttribute("aria-label");
}, 1800);
} else {
showNotice("Unable to copy this information.", "error");
}
} finally {
window.scrollTo(originalScrollX, originalScrollY);
}
}

function getApplicationCopyText(appId) {
const app = applicationsCache.find(item => String(item.id) === String(appId));
if (!app) {
showNotice("Application not found.", "error");
return "";
}
const profile = app.customer || {};
const lines = [
"Account Name: " + String(profile.full_name || ""),
"Account Email: " + String(profile.email || ""),
"Application Reference: " + formatApplicationReference(app.reference_id ?? app.application_id ?? app.id ?? ""),
"Submitted: " + formatDate(app.created_at)
];
getApplicationFields(app).forEach(field => {
lines.push(field.label + ": " + field.value);
});
return lines.join("\n");
}

function formatApplicationReference(value) {
const reference = String(value ?? "").trim().toUpperCase();
if (!reference || reference === "UNAVAILABLE") return reference || "UNAVAILABLE";
return reference.startsWith("EIS-") ? reference : `EIS-${reference}`;
}

function getApplicationReference(app) {
return formatApplicationReference(app.reference_id ?? app.application_id ?? app.id ?? "")
.trim().toLowerCase();
}

const APPLICATIONS_PAGE_SIZE = 10;
let applicationsPage = 1;

function getServiceCardDisplayName(value = "") {
    const raw = String(value || "").trim().replace(/\s+/g, " ");
    const key = raw.toLowerCase().replace(/\.$/, "");
    const aliases = {
        "android kegow bvn user": "Kegow BVN User",
        "kegow bvn user": "Kegow BVN User",
        "android parkway bvn user": "Parkway BVN User",
        "parkway bvn user": "Parkway BVN User",
        "bvn date of birth modification": "BVN DOB Mod.",
        "bvn dob mod": "BVN DOB Mod.",
        "bvn name modification": "BVN Name Mod.",
        "bvn name mod": "BVN Name Mod.",
        "nin date of birth modification": "NIN DOB Mod.",
        "nin dob mod": "NIN DOB Mod.",
        "nin name modification": "NIN Name Mod.",
        "nin name mod": "NIN Name Mod."
    };
    return aliases[key] || raw;
}

function isHiddenLegacyServiceCard(value = "") {
    return /^(?:combo bvn enrollment|android bvn enrollment)$/i.test(String(value || "").trim());
}

function getApplicationServiceDisplayName(app) {
    const linkedService = app?.service_id
        ? servicesCache.find(service => String(service.id) === String(app.service_id))
        : null;
    if (linkedService?.name) return getServiceCardDisplayName(linkedService.name);

    // Older BVN enrollment submissions were created before service_id was
    // attached. Their form is the Kegow BVN workflow, so keep them inside the
    // existing Kegow BVN User card instead of creating extra legacy cards.
    const savedName = String(app?.service_name || "").trim().toLowerCase();
    if (/^(?:android bvn enrollment|combo bvn enrollment)$/.test(savedName)) {
        const kegowService = servicesCache.find(service =>
            getServiceCardDisplayName(service.name).toLowerCase() === "kegow bvn user"
        );
        return kegowService ? getServiceCardDisplayName(kegowService.name) : "Kegow BVN User";
    }
    return savedName ? getServiceCardDisplayName(app.service_name) : "Unassigned Service";
}

function getFilteredApplications() {
const query = String($("application-reference-search")?.value || "").trim().toLowerCase().replace(/^eis-/, "");
const statusFilter = String($("application-status-filter")?.value || "all").toLowerCase();
const serviceFilter = String($("application-service-filter")?.value || "all").toLowerCase();
const selectedService = servicesCache.find(service =>
    getServiceCardDisplayName(service.name).toLowerCase() === getServiceCardDisplayName(serviceFilter).toLowerCase()
);
const fromValue = $("application-date-from")?.value || "";
const toValue = $("application-date-to")?.value || "";
const fromTime = fromValue ? new Date(`${fromValue}T00:00:00`).getTime() : null;
const toTime = toValue ? new Date(`${toValue}T23:59:59.999`).getTime() : null;

return applicationsCache.filter(app => {
const customer = app.customer || {};
const searchable = [
getApplicationReference(app),
app.service_name,
getApplicationServiceDisplayName(app),
customer.full_name,
customer.email
].join(" ").toLowerCase();
const matchesQuery = !query || searchable.includes(query) || getApplicationReference(app).replace(/^eis-/, "").includes(query);
const matchesStatus = statusFilter === "all" || normalizeStatus(app.status).replace(/_/g, " ") === statusFilter;
const matchesService = serviceFilter === "all" ||
    (selectedService && String(app.service_id || "") === String(selectedService.id)) ||
    getApplicationServiceDisplayName(app).toLowerCase() === getServiceCardDisplayName(serviceFilter).toLowerCase();
const createdAt = new Date(app.created_at || 0).getTime();
const matchesFrom = fromTime === null || createdAt >= fromTime;
const matchesTo = toTime === null || createdAt <= toTime;
return matchesQuery && matchesStatus && matchesService && matchesFrom && matchesTo;
});
}

function getAdminServiceCardOrder(name) {
    const value = String(name || "").trim().toLowerCase();
    const order = [
        "kegow bvn user",
        "parkway bvn user",
        "bvn dob mod.",
        "bvn name mod.",
        "nin dob mod.",
        "nin name mod."
    ];
    const index = order.indexOf(value);
    return index === -1 ? order.length : index;
}
function sortAdminServiceCardNames(names) {
    return names.sort((a, b) => {
        const rankA = getAdminServiceCardOrder(a);
        const rankB = getAdminServiceCardOrder(b);
        return rankA !== rankB ? rankA - rankB : a.localeCompare(b);
    });
}

function renderApplicationServiceTabs() {
const container = $("application-service-tabs");
if (!container) return;
// Admin service cards come only from the active Services catalogue.
// Historical applications are routed into these existing cards by the resolver above.
const names = [...new Set(
    servicesCache.map(service => getServiceCardDisplayName(service.name))
)].map(name => String(name || "").trim()).filter(Boolean);
sortAdminServiceCardNames(names);
const counts = new Map();
const seenApplications = getSeenServiceApplicationIds();
const newApplicationCounts = new Map();
applicationsCache.forEach(app => {
const name = getApplicationServiceDisplayName(app);
if (!name) return;
counts.set(name, (counts.get(name) || 0) + 1);
if (app?.id !== null && app?.id !== undefined && !seenApplications.has(String(app.id))) {
newApplicationCounts.set(name, (newApplicationCounts.get(name) || 0) + 1);
}
});
container.innerHTML = names.length ? names.map(name => {
    const newApplications = [...newApplicationCounts.entries()].reduce((total, [rawName, count]) =>
        getServiceCardDisplayName(rawName).toLowerCase() === name.toLowerCase() ? total + Number(count || 0) : total, 0);
    const unread = [...serviceUnreadCounts.entries()].reduce((total, [rawName, count]) =>
        getServiceCardDisplayName(rawName).toLowerCase() === name.toLowerCase() ? total + Number(count || 0) : total, 0);
    const serviceName = name.toLocaleLowerCase();
    const providerLogo = /\bbvn\b/i.test(serviceName)
        ? { src: "https://nibss-plc.com.ng/wp-content/uploads/2023/08/NIBSS-logo.png", alt: "NIBSS", kind: "image" }
        : /\b(?:nin|vnin)\b/i.test(serviceName)
            ? { src: "/assets/nimc-national-identity-logo.webp", alt: "NIMC", kind: "nimc" }
            : /\bcac\b/i.test(serviceName)
                ? { src: "https://cac.gov.ng/logo.svg", alt: "Corporate Affairs Commission", kind: "cac" }
                : /\btin\b/i.test(serviceName)
                    ? { alt: "Joint Revenue Board", kind: "jrb" }
                    : null;
    const logoMarkup = !providerLogo ? "" : providerLogo.kind === "jrb"
        ? '<span class="admin-service-provider-logo-wrap admin-service-provider-logo-wrap--jrb" role="img" aria-label="Joint Revenue Board logo"><strong>JRB</strong><small>JOINT REVENUE BOARD</small></span>'
        : providerLogo.kind === "nimc"
            ? '<span class="admin-service-provider-logo-wrap admin-service-provider-logo-wrap--nimc"><img class="admin-service-provider-logo admin-service-provider-logo--nimc" src="' + providerLogo.src + '" alt="' + providerLogo.alt + '" loading="lazy" decoding="async" onerror="this.hidden=true"></span>'
            : providerLogo.kind === "cac"
                ? '<span class="admin-service-provider-logo-wrap admin-service-provider-logo-wrap--cac"><img class="admin-service-provider-logo admin-service-provider-logo--cac" src="' + providerLogo.src + '" alt="' + providerLogo.alt + '" loading="lazy" decoding="async" onerror="this.hidden=true"></span>'
                : '<img class="admin-service-provider-logo" src="' + providerLogo.src + '" alt="' + providerLogo.alt + '" loading="lazy" decoding="async" onerror="this.hidden=true">';
    return '<button type="button" class="admin-application-service-tab" data-application-service-tab="' + escapeHTML(name) + '">' +
        '<span class="admin-service-tab-name"><span class="admin-service-tab-title">' + escapeHTML(name) + '</span>' + logoMarkup + '</span>' +
        '<span class="admin-service-tab-meta"><strong>' + (counts.get(name) || 0).toLocaleString() + '</strong>' +
        (newApplications > 0 ? '<span class="admin-service-new-application-badge" aria-label="' + newApplications + ' new applications">NEW' + (newApplications > 1 ? ' ' + (newApplications > 99 ? '99+' : newApplications) : '') + '</span>' : '') +
        (unread > 0 ? '<span class="admin-service-unread-badge" aria-label="' + unread + ' unread customer messages">' + (unread > 99 ? '99+' : unread) + '</span>' : '') +
        '</span></button>';
}).join("") : '<div class="admin-loading">No services are available yet.</div>';
}

function updateApplicationServiceOptions() {
const select = $("application-service-filter");
if (!select) return;
const current = select.value || "all";
const services = [...new Set(
    servicesCache.map(service => getServiceCardDisplayName(service.name))
)].map(name => String(name || "").trim()).filter(Boolean);
sortAdminServiceCardNames(services);
select.innerHTML = '<option value="all">All services</option>' + services.map(service =>
`<option value="${escapeHTML(service)}">${escapeHTML(service)}</option>`
).join("");
select.value = services.some(service => service.toLowerCase() === current.toLowerCase())
? services.find(service => service.toLowerCase() === current.toLowerCase())
: "all";
renderApplicationServiceTabs();
}

function getApplicationServiceGroup(app) {
const serviceName = String(app.service_name || '').toLowerCase();
if (serviceName.includes('parkway')) return 'parkway';
if (serviceName.includes('kegow')) return 'kegow';
return 'other';
}

function renderApplicationGroup(title, groupKey, applications) {
if (!applications.length) return '';
const count = applications.length;
return '<section class="admin-application-group admin-application-group-' + groupKey + '" aria-label="' + title + '">' +
'<header class="admin-application-group-heading"><div><h3>' + title + '</h3><span>' + (groupKey === 'other' ? 'Other submitted services' : 'Customer submissions for this service') + '</span></div>' +
'<strong>' + count.toLocaleString() + ' ' + (count === 1 ? 'application' : 'applications') + '</strong></header>' +
'<div class="admin-application-group-list">' + applications.map(getApplicationHTML).join('') + '</div></section>';
}
function renderApplications() {
const filteredApplications = getFilteredApplications();
const pageCount = Math.max(1, Math.ceil(filteredApplications.length / APPLICATIONS_PAGE_SIZE));
applicationsPage = Math.min(Math.max(1, applicationsPage), pageCount);
const start = (applicationsPage - 1) * APPLICATIONS_PAGE_SIZE;
const visibleApplications = filteredApplications.slice(start, start + APPLICATIONS_PAGE_SIZE);

if (!applicationsCache.length) {
showEmpty("applications-full-list", "No applications have been received yet.");
if ($("applications-count")) $("applications-count").textContent = "0 applications";
if ($("applications-badge")) $("applications-badge").style.display = "none";
if ($("applications-pagination")) $("applications-pagination").hidden = true;
return;
}

if (!filteredApplications.length) {
showEmpty("applications-full-list", "No applications match these filters.");
} else if ($("applications-full-list")) {
$("applications-full-list").innerHTML = visibleApplications.map(getApplicationHTML).join("");
}

if ($("applications-count")) {
const hasFilters = Boolean(
$("application-reference-search")?.value.trim() ||
$("application-status-filter")?.value !== "all" ||
$("application-service-filter")?.value !== "all" ||
$("application-date-from")?.value ||
$("application-date-to")?.value
);
const visibleCount = filteredApplications.length;
const totalCount = applicationsCache.length;
const noun = totalCount === 1 ? "application" : "applications";
$("applications-count").textContent = hasFilters
? `${visibleCount} / ${totalCount} ${noun}`
: `${totalCount} ${noun}`;
}

const pagination = $("applications-pagination");
if (pagination) {
pagination.hidden = filteredApplications.length <= APPLICATIONS_PAGE_SIZE;
if ($("applications-page-summary")) {
const first = filteredApplications.length ? start + 1 : 0;
const last = Math.min(start + APPLICATIONS_PAGE_SIZE, filteredApplications.length);
$("applications-page-summary").textContent = `Showing ${first}–${last} of ${filteredApplications.length}`;
}
if ($("applications-prev-page")) $("applications-prev-page").disabled = applicationsPage <= 1;
if ($("applications-next-page")) $("applications-next-page").disabled = applicationsPage >= pageCount;
}
}

function applyApplicationFilters() {
applicationsPage = 1;
if ($("application-date-from")?.value && $("application-date-to")?.value &&
$("application-date-from").value > $("application-date-to").value) {
showNotice("The start date must be before the end date.", "error");
return;
}
renderApplications();
const filtered = getFilteredApplications();
const count = filtered.length;
const referenceQuery = String($("application-reference-search")?.value || "").trim();
if (referenceQuery && filtered[0]) {
    const card = document.querySelector(`[data-application-card="${CSS.escape(String(filtered[0].id))}"]`);
    const summary = card?.querySelector("[data-toggle-application]");
    if (summary && summary.getAttribute("aria-expanded") !== "true") summary.click();
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
}
showNotice(count ? `${count} matching applications found.` : "No applications match these filters.", count ? "success" : "error");
}

function exportApplicationsCSV() {
const rows = getFilteredApplications();
if (!rows.length) {
showNotice("There are no matching applications to export.", "error");
return;
}
const headers = ["Application reference", "Service", "Customer name", "Customer email", "Amount (NGN)", "Status", "Submitted", "Payment reference"];
const quote = value => {
const raw = String(value ?? "");
const first = raw.trimStart().charAt(0);
const safe = ["=", "+", "-", "@"].includes(first) ? "'" + raw : raw;
return `"${safe.replace(/"/g, '""')}"`;
};
const csv = [headers, ...rows.map(app => [
formatApplicationReference(app.reference_id ?? app.application_id ?? app.id ?? ""),
app.service_name || "",
app.customer?.full_name || "",
app.customer?.email || "",
Number(app.amount || 0).toFixed(2),
app.status || "In review",
app.created_at || "",
app.payment_reference || ""
])].map(row => row.map(quote).join(",")).join("\r\n");
const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" });
const url = URL.createObjectURL(blob);
const link = document.createElement("a");
link.href = url;
link.download = `eis-applications-${new Date().toISOString().slice(0, 10)}.csv`;
document.body.appendChild(link);
link.click();
link.remove();
URL.revokeObjectURL(url);
showNotice(`Exported ${rows.length} application records.`);
}

async function updateApplicationStatus(appId, newStatus, button = null) {
const allowedStatuses = [
"In review",
"In progress",
"Completed",
"Rejected"
];

if (!allowedStatuses.includes(newStatus)) {
showNotice("Invalid application status.", "error");
return;
}

const app = applicationsCache.find(item => String(item.id) === String(appId));
if (!app) {
showNotice("Application not found.", "error");
return;
}

const statusSelect = document.querySelector(`[data-app-status="${CSS.escape(String(appId))}"]`);
const originalButtonText = button?.textContent || "Save Status";
if (button) {
button.disabled = true;
button.textContent = "Saving...";
}
if (statusSelect) statusSelect.disabled = true;

try {
const { data, error } = await supabase
.from("applications")
.update({ status: newStatus })
.eq("id", appId)
.select("id")
.maybeSingle();

if (error) throw error;
if (!data) {
throw new Error("This application could not be updated. Check your administrator access and refresh the list.");
}

showNotice("Application status updated successfully.");
await loadApplications();
} catch (error) {
console.error("Application status update error:", error);
showNotice(error.message || "Unable to update application status.", "error");
await loadApplications();
} finally {
if (button?.isConnected) {
button.disabled = false;
button.textContent = originalButtonText;
}
if (statusSelect?.isConnected) statusSelect.disabled = false;
}
}


const REPORT_PAGE_SIZE = 1000;
const REPORT_PAID_STATUSES = new Set(["successful", "used"]);

function getReportStartDate(days) {
  const start = new Date();
  start.setDate(start.getDate() - Number(days));
  return start;
}

async function fetchReportRows(table, fields, startISO, endISO, requestId) {
  const rows = [];
  let offset = 0;
  while (true) {
    let query = supabase
      .from(table)
      .select(fields)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + REPORT_PAGE_SIZE - 1);
    if (startISO) query = query.gte("created_at", startISO);
    if (endISO) query = query.lt("created_at", endISO);
    const { data, error } = await query;
    if (error) throw error;
    if (requestId !== reportsLoadSequence) return null;
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < REPORT_PAGE_SIZE) break;
    offset += REPORT_PAGE_SIZE;
  }
  return rows;
}

function formatReportDay(date) {
  return date.toLocaleDateString("en-NG", { day: "numeric", month: "short" });
}

function renderReportDonut(container, entries, total, ariaLabel) {
  if (!container) return;
  if (!total || !entries.length) {
    container.innerHTML = '<div class="admin-report-empty">No data is available for this period.</div>';
    return;
  }
  const radius = 48;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const segments = entries.map(entry => {
    const fraction = Math.max(0, Number(entry.value) || 0) / total;
    const length = fraction * circumference;
    const visibleLength = entries.length > 1 ? Math.max(0, length - 2.5) : length;
    const segment = '<circle class="admin-report-donut-segment" cx="60" cy="60" r="' + radius + '" fill="none" stroke="' + entry.color + '" stroke-width="13" stroke-dasharray="' + visibleLength.toFixed(2) + ' ' + (circumference - visibleLength).toFixed(2) + '" stroke-dashoffset="' + (-offset).toFixed(2) + '" stroke-linecap="round"><title>' + escapeHTML(entry.label) + ': ' + Number(entry.value).toLocaleString() + ' (' + Math.round(fraction * 100) + '%)</title></circle>';
    offset += length;
    return segment;
  }).join("");
  const legend = entries.map(entry => {
    const percent = Math.round((Number(entry.value) / total) * 100);
    return '<li class="admin-report-donut-legend-item"><span class="admin-report-donut-dot" style="--report-dot:' + entry.color + '"></span><span class="admin-report-donut-name">' + escapeHTML(entry.label) + '</span><strong>' + Number(entry.value).toLocaleString() + '</strong><small>' + percent + '%</small>' + (entry.detail ? '<em>' + escapeHTML(entry.detail) + '</em>' : '') + '</li>';
  }).join("");
  container.innerHTML = '<div class="admin-report-donut-layout"><div class="admin-report-donut-visual"><svg viewBox="0 0 120 120" role="img" aria-label="' + escapeHTML(ariaLabel) + '" focusable="false"><circle cx="60" cy="60" r="' + radius + '" fill="none" stroke="#edf2f0" stroke-width="13"/><g transform="rotate(-90 60 60)">' + segments + '</g></svg><div class="admin-report-donut-center"><strong>' + total.toLocaleString() + '</strong><span>Total</span></div></div><ul class="admin-report-donut-legend">' + legend + '</ul></div>';
}

function renderReportStatus(applications) {
  const container = $("report-application-status");
  if (!container) return;
  const counts = new Map();
  applications.forEach(item => {
    const key = normalizeStatus(item.status || "in_review");
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  const labels = { in_review: "In review", in_progress: "In progress", completed: "Completed", rejected: "Rejected" };
  const colors = { completed: "#16857a", in_progress: "#4f83c7", in_review: "#d7a441", rejected: "#c66d70" };
  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([status, value]) => ({
    label: labels[status] || status.replace(/_/g, " "),
    value,
    color: colors[status] || "#82918c"
  }));
  renderReportDonut(container, entries, applications.length, "Application status breakdown");
}
function renderReportPaymentStatus(payments) {
  const container = $("report-payment-status");
  if (!container) return;
  const groups = new Map();
  payments.forEach(payment => {
    const status = normalizeStatus(payment.status || "pending");
    const entry = groups.get(status) || { count: 0, amount: 0 };
    entry.count += 1;
    entry.amount += Number(payment.amount) || 0;
    groups.set(status, entry);
  });
  const labels = { successful: "Successful", used: "Used", pending: "Pending", failed: "Failed" };
  const colors = { successful: "#16857a", used: "#4f83c7", pending: "#d7a441", failed: "#c66d70" };
  const entries = [...groups.entries()].sort((a, b) => b[1].count - a[1].count).map(([status, value]) => ({
    label: labels[status] || status.replace(/_/g, " "),
    value: value.count,
    detail: formatCurrency(value.amount),
    color: colors[status] || "#82918c"
  }));
  renderReportDonut(container, entries, payments.length, "Payment status breakdown");
}
function renderReportServices(payments, applications) {
  const container = $("report-service-performance");
  if (!container) return;
  const services = new Map();
  payments.filter(payment => REPORT_PAID_STATUSES.has(normalizeStatus(payment.status))).forEach(payment => {
    const name = String(payment.service_name || "Unspecified service").trim() || "Unspecified service";
    const entry = services.get(name) || { name, revenue: 0, paidCount: 0, applications: 0 };
    entry.revenue += Number(payment.amount) || 0;
    entry.paidCount += 1;
    services.set(name, entry);
  });
  applications.forEach(application => {
    const name = String(application.service_name || "Unspecified service").trim() || "Unspecified service";
    const entry = services.get(name) || { name, revenue: 0, paidCount: 0, applications: 0 };
    entry.applications += 1;
    services.set(name, entry);
  });
  const rows = [...services.values()].sort((a, b) => b.revenue - a.revenue || b.applications - a.applications).slice(0, 8);
  if (!rows.length) {
    showEmpty("report-service-performance", "No service activity was recorded during this period.");
    return;
  }
  const maxRevenue = Math.max(...rows.map(row => row.revenue), 1);
  container.innerHTML = rows.map((row, index) => {
    const width = Math.max(2, Math.round((row.revenue / maxRevenue) * 100));
    return `
      <div class="admin-report-service-row admin-report-ranked-row">
        <span class="admin-report-rank">${index + 1}</span>
        <div class="admin-report-ranked-content">
          <div class="admin-report-service-top">
            <strong>${escapeHTML(row.name)}</strong>
            <b>${escapeHTML(formatCurrency(row.revenue))}</b>
          </div>
          <div class="admin-report-track"><span style="width:${width}%"></span></div>
          <small>${row.paidCount.toLocaleString()} paid · ${row.applications.toLocaleString()} applications</small>
        </div>
      </div>`;
  }).join("");
}

function formatReportDuration(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "—";
  const minutes = Math.round(milliseconds / 60000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours < 48) return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remainingHours = hours % 24;
  return remainingHours ? `${days}d ${remainingHours}h` : `${days}d`;
}

function renderReportVerificationOperations(requests) {
  const total = requests.length;
  const succeeded = requests.filter(row => normalizeStatus(row.status) === "succeeded");
  const attention = requests.filter(row => ["failed", "unknown"].includes(normalizeStatus(row.status)));
  const durations = succeeded.map(row => {
    const start = new Date(row.created_at).getTime();
    const end = new Date(row.completed_at).getTime();
    return Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
  }).filter(value => value !== null);
  const average = durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null;
  const set = (id, value) => { const node = $(id); if (node) node.textContent = value; };
  set("report-verification-total", total.toLocaleString());
  set("report-verification-success", succeeded.length.toLocaleString());
  set("report-verification-rate", total ? `${Math.round(succeeded.length / total * 100)}%` : "0%");
  set("report-verification-attention", attention.length.toLocaleString());
  set("report-verification-duration", average === null ? "—" : formatReportDuration(average));

  const container = $("report-verification-services");
  if (!container) return;
  const labels = {
    nin: "NIN verification", bvn: "BVN verification",
    nin_retrieval: "NIN retrieval", bvn_retrieval: "BVN retrieval",
    nin_ipe: "NIN IPE clearance", nin_personalisation: "NIN personalisation",
    nin_slip: "NIN slips", bvn_slip: "BVN slips",
    cac: "CAC verification", tin: "TIN verification",
    tin_corporate: "Corporate TIN"
  };
  const groups = new Map();
  requests.forEach(row => {
    const key = String(row.service_type || "other");
    const entry = groups.get(key) || { total: 0, succeeded: 0, attention: 0 };
    entry.total += 1;
    const status = normalizeStatus(row.status);
    if (status === "succeeded") entry.succeeded += 1;
    if (status === "failed" || status === "unknown") entry.attention += 1;
    groups.set(key, entry);
  });
  const rows = [...groups.entries()].sort((a, b) => b[1].total - a[1].total);
  if (!rows.length) {
    showEmpty("report-verification-services", "No verification requests were recorded during this period.");
    return;
  }
  const max = Math.max(...rows.map(([, value]) => value.total), 1);
  container.innerHTML = rows.map(([key, value]) => {
    const width = Math.max(2, Math.round(value.total / max * 100));
    return `<div class="admin-report-service-row">
      <div class="admin-report-service-top"><strong>${escapeHTML(labels[key] || key.replace(/_/g, " "))}</strong><b>${value.total.toLocaleString()}</b></div>
      <div class="admin-report-track"><span style="width:${width}%"></span></div>
      <small>${value.succeeded.toLocaleString()} completed · ${value.attention.toLocaleString()} need attention</small>
    </div>`;
  }).join("");
}

function renderReportWalletActivity(topups, ledger, verificationRequests) {
  const container = $("report-wallet-activity");
  if (!container) return;
  const successfulTopups = topups.filter(row => normalizeStatus(row.status) === "successful");
  const depositTotal = successfulTopups.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  const charges = ledger.filter(row => row.entry_type === "verification_charge" && row.direction === "debit");
  const refunds = ledger.filter(row => row.entry_type === "verification_refund" && row.direction === "credit");
  const chargeTotal = charges.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  const refundTotal = refunds.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  const recordedCosts = verificationRequests.filter(row => row.provider_cost !== null && row.provider_cost !== undefined && Number.isFinite(Number(row.provider_cost)));
  const providerCostTotal = recordedCosts.reduce((sum, row) => sum + (Number(row.provider_cost) || 0), 0);
  const rows = [
    ["Successful wallet deposits", formatCurrency(depositTotal), `${successfulTopups.length.toLocaleString()} deposits`],
    ["Verification wallet charges", formatCurrency(chargeTotal), `${charges.length.toLocaleString()} ledger debits`],
    ["Verification refunds", formatCurrency(refundTotal), `${refunds.length.toLocaleString()} ledger credits`],
    ["Provider costs recorded", formatCurrency(providerCostTotal), `${recordedCosts.length.toLocaleString()} of ${verificationRequests.length.toLocaleString()} requests`]
  ];
  container.innerHTML = rows.map(([label, amount, detail]) => `
    <div class="admin-report-wallet-row"><div><strong>${escapeHTML(label)}</strong><small>${escapeHTML(detail)}</small></div><b>${escapeHTML(amount)}</b></div>
  `).join("");
}

function csvCell(value) {
  const raw = String(value ?? "");
  // Prevent spreadsheet formula execution when exported labels begin with formula markers.
  const first = raw.trimStart()[0];
  const safe = typeof value === "string" && ["=", "+", "-", "@"].includes(first) ? "'" + raw : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function exportReportsCsv() {
  const data = reportsExportSnapshot;
  if (!data) {
    showNotice("Load the report before exporting it.", "error");
    return;
  }
  const rows = [
    ["EIS Digital Services — Reports & Analytics"],
    ["Reporting period", data.period],
    [],
    ["Metric", "Value"],
    ["Collected revenue", data.revenue],
    ["Paid transactions", data.paidCount],
    ["Applications received", data.applicationCount],
    ["New customers", data.customerCount],
    ["Verification requests", data.verificationTotal],
    ["Successfully completed verifications", data.verificationSuccess],
    ["Failed or unresolved verifications", data.verificationAttention],
    ["Average verification turnaround", data.averageDuration],
    ["Successful wallet deposits (not revenue)", data.walletDeposits],
    ["Verification wallet charges", data.walletCharges],
    ["Verification refunds", data.walletRefunds],
    ["Provider costs recorded (not a profit calculation)", data.providerCosts],
    [],
    ["Verification service", "Requests", "Completed", "Needs attention"],
    ...data.serviceRows
  ];
  const csv = "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const date = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `eis-reports-${date}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderReportRevenueChart(payments, days, startDate) {
  const container = $("report-revenue-chart");
  if (!container) return;

  const today = new Date();
  const firstDay = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const rowsByKey = new Map();
  const bucketMode = days === 365 ? "month" : days === 90 ? "week" : "day";

  if (bucketMode === "month") {
    const cursor = new Date(firstDay.getFullYear(), firstDay.getMonth(), 1);
    while (cursor <= today) {
      const key = cursor.getFullYear() + "-" + String(cursor.getMonth() + 1).padStart(2, "0");
      rowsByKey.set(key, { date: new Date(cursor), label: cursor.toLocaleDateString("en-NG", { month: "short", year: "2-digit" }), revenue: 0 });
      cursor.setMonth(cursor.getMonth() + 1);
    }
  } else if (bucketMode === "week") {
    const totalWeeks = Math.max(1, Math.ceil((today - firstDay) / (7 * 86400000)) + 1);
    for (let i = 0; i < totalWeeks; i += 1) {
      const date = new Date(firstDay);
      date.setDate(firstDay.getDate() + i * 7);
      rowsByKey.set(String(i), { date, label: formatReportDay(date), revenue: 0 });
    }
  } else {
    const totalDays = Math.max(1, Math.ceil((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - firstDay) / 86400000) + 1);
    for (let i = 0; i < totalDays; i += 1) {
      const date = new Date(firstDay);
      date.setDate(firstDay.getDate() + i);
      const key = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
      rowsByKey.set(key, { date, label: formatReportDay(date), revenue: 0 });
    }
  }

  const paidPayments = payments.filter(payment => REPORT_PAID_STATUSES.has(normalizeStatus(payment.status)));
  paidPayments.forEach(payment => {
    const date = new Date(payment.created_at);
    if (Number.isNaN(date.getTime())) return;
    let key;
    if (bucketMode === "month") {
      key = date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
    } else if (bucketMode === "week") {
      key = String(Math.floor((new Date(date.getFullYear(), date.getMonth(), date.getDate()) - firstDay) / (7 * 86400000)));
    } else {
      key = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    }
    const bucket = rowsByKey.get(key);
    if (bucket) bucket.revenue += Number(payment.amount) || 0;
  });

  if (!paidPayments.length) {
    container.style.cssText = "display:block;width:100%;min-width:0;min-height:190px;box-sizing:border-box;";
    container.innerHTML = '<div class="admin-report-empty">No verified revenue was recorded during this period.</div>';
    return;
  }

  const rows = [...rowsByKey.values()];
  const chartWidth = 760;
  const chartHeight = 270;
  const left = 68, right = 22, top = 24, bottom = 48;
  const plotWidth = chartWidth - left - right;
  const plotHeight = chartHeight - top - bottom;
  const maxRevenue = Math.max(...rows.map(row => row.revenue), 1);
  const scaleMax = maxRevenue * 1.12;
  const x = index => left + (rows.length <= 1 ? plotWidth / 2 : (index / (rows.length - 1)) * plotWidth);
  const y = value => top + plotHeight - (value / scaleMax) * plotHeight;
  const compactCurrency = value => {
    if (value >= 1000000) return "₦" + (value / 1000000).toFixed(value >= 10000000 ? 0 : 1) + "m";
    if (value >= 1000) return "₦" + (value / 1000).toFixed(value >= 100000 ? 0 : 1) + "k";
    return "₦" + Math.round(value).toLocaleString("en-NG");
  };
  const grid = [0, .25, .5, .75, 1].map(ratio => {
    const value = scaleMax * ratio;
    const yy = y(value);
    return '<g><line x1="' + left + '" y1="' + yy + '" x2="' + (chartWidth - right) + '" y2="' + yy + '" stroke="#e9efed" stroke-width="1"/><text x="' + (left - 10) + '" y="' + (yy + 3.5) + '" text-anchor="end" fill="#8a9994" font-size="10">' + compactCurrency(value) + '</text></g>';
  }).join("");
  const points = rows.map((row, index) => ({ x: x(index), y: y(row.revenue), row }));
  const linePath = points.length < 3
    ? points.map((point, index) => (index ? "L" : "M") + point.x.toFixed(2) + " " + point.y.toFixed(2)).join(" ")
    : points.reduce((path, point, index, all) => {
        if (index === 0) return "M" + point.x.toFixed(2) + " " + point.y.toFixed(2);
        const previous = all[index - 1];
        const before = all[Math.max(0, index - 2)];
        const after = all[Math.min(all.length - 1, index + 1)];
        const tension = .16;
        const cp1x = previous.x + (point.x - before.x) * tension;
        const cp1y = previous.y + (point.y - before.y) * tension;
        const cp2x = point.x - (after.x - previous.x) * tension;
        const cp2y = point.y - (after.y - previous.y) * tension;
        return path + " C" + cp1x.toFixed(2) + " " + cp1y.toFixed(2) + " " + cp2x.toFixed(2) + " " + cp2y.toFixed(2) + " " + point.x.toFixed(2) + " " + point.y.toFixed(2);
      }, "");
  const areaPath = linePath + " L " + points[points.length - 1].x.toFixed(2) + " " + (top + plotHeight) + " L " + points[0].x.toFixed(2) + " " + (top + plotHeight) + " Z";
  const labelsEvery = rows.length > 14 ? Math.ceil(rows.length / 7) : 1;
  const xLabels = points.map((point, index) => {
    if (index % labelsEvery !== 0 && index !== points.length - 1) return "";
    return '<text x="' + point.x + '" y="' + (chartHeight - 17) + '" text-anchor="middle" fill="#87958f" font-size="10">' + escapeHTML(point.row.label) + '</text>';
  }).join("");
  const dots = points.map((point, index) => {
    const isLatest = index === points.length - 1;
    return '<circle class="admin-report-line-point' + (isLatest ? ' is-latest' : '') + '" cx="' + point.x + '" cy="' + point.y + '" r="' + (isLatest ? 5 : 3.4) + '" fill="#fff" stroke="#16857a" stroke-width="' + (isLatest ? 2.8 : 2) + '"><title>' + escapeHTML(point.row.label) + ': ' + escapeHTML(formatCurrency(point.row.revenue)) + '</title></circle>';
  }).join("");
  const last = rows[rows.length - 1];
  container.style.cssText = "display:block;width:100%;min-width:0;min-height:" + chartHeight + "px;box-sizing:border-box;overflow:hidden;";
  const wrapper = container.parentElement;
  if (wrapper) {
    wrapper.style.overflowX = "hidden";
    wrapper.style.overflowY = "hidden";
    wrapper.style.maxWidth = "100%";
    wrapper.style.width = "100%";
  }
  const cadenceLabel = bucketMode === "month" ? "Monthly" : bucketMode === "week" ? "Weekly" : "Daily";
  const headingDescription = $("section-reports")?.querySelector(".admin-report-revenue-description");
  if (headingDescription) headingDescription.textContent = cadenceLabel + " verified payment revenue for the selected period.";
  container.innerHTML = '<div class="admin-report-chart-summary"><span>Revenue collected</span><strong>' + escapeHTML(formatCurrency(paidPayments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0))) + '</strong><small>' + rows.length.toLocaleString() + ' ' + cadenceLabel.toLowerCase() + ' data points</small></div>' +
    '<svg class="admin-report-line-svg" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Verified payment revenue trend" viewBox="0 0 ' + chartWidth + ' ' + chartHeight + '" preserveAspectRatio="none">' +
    '<defs><linearGradient id="reportRevenueArea" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#16857a" stop-opacity=".22"/><stop offset="100%" stop-color="#16857a" stop-opacity=".015"/></linearGradient></defs>' +
    grid + '<path d="' + areaPath + '" fill="url(#reportRevenueArea)"/><path d="' + linePath + '" fill="none" stroke="#16857a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' + dots + xLabels + '</svg>';
}
async function loadReports() {
  const section = $("section-reports");
  if (!section) return;
  const requestId = ++reportsLoadSequence;
  const days = Number($("report-date-range")?.value || 30);
  const safeDays = [7, 30, 90, 365].includes(days) ? days : 30;
  const endDate = new Date();
  const startDate = getReportStartDate(safeDays);
  const startISO = startDate.toISOString();
  const endISO = endDate.toISOString();
  const previousStartDate = new Date(startDate);
  previousStartDate.setDate(previousStartDate.getDate() - safeDays);
  const previousStartISO = previousStartDate.toISOString();
  const refreshButton = $("refresh-reports");
  if (refreshButton) { refreshButton.disabled = true; refreshButton.textContent = "Loading..."; }
  ["report-revenue-chart", "report-payment-status", "report-service-performance", "report-application-status", "report-verification-services", "report-wallet-activity"].forEach(id => setLoading(id, "Preparing report..."));
  ["report-revenue", "report-paid-count", "report-application-count", "report-customer-count", "report-revenue-change"].forEach(id => { if ($(id)) $(id).textContent = "—"; });
  if ($("report-revenue-comparison")) $("report-revenue-comparison").textContent = "Compared with the preceding period";
  try {
    const [payments, applications, customerResult, previousPayments, verificationRequests, walletTopups, walletLedger] = await Promise.all([
      fetchReportRows("payments", "id,service_name,amount,status,created_at", startISO, endISO, requestId),
      fetchReportRows("applications", "id,service_name,status,created_at", startISO, endISO, requestId),
      supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "customer").gte("created_at", startISO).lt("created_at", endISO),
      fetchReportRows("payments", "id,amount,status,created_at", previousStartISO, startISO, requestId),
      fetchReportRows("wallet_verification_requests", "id,service_type,charged_amount,status,created_at,completed_at,provider_cost,wallet_charged", startISO, endISO, requestId),
      fetchReportRows("wallet_topups", "id,amount,status,created_at,paid_at", startISO, endISO, requestId),
      fetchReportRows("wallet_ledger", "id,entry_type,direction,amount,created_at", startISO, endISO, requestId)
    ]);
    if (requestId !== reportsLoadSequence) return;
    if (customerResult.error) throw customerResult.error;
    const reportPayments = payments || [];
    const reportApplications = applications || [];
    const paidPayments = reportPayments.filter(payment => REPORT_PAID_STATUSES.has(normalizeStatus(payment.status)));
    const revenue = paidPayments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
    const previousRevenue = (previousPayments || [])
      .filter(payment => REPORT_PAID_STATUSES.has(normalizeStatus(payment.status)))
      .reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0);
    const revenueChange = previousRevenue > 0
      ? ((revenue - previousRevenue) / previousRevenue) * 100
      : null;
    $("report-revenue").textContent = formatCurrency(revenue);
    if ($("report-revenue-change")) {
      $("report-revenue-change").textContent = revenueChange === null
        ? (revenue > 0 ? "New revenue" : "—")
        : `${revenueChange > 0 ? "+" : ""}${revenueChange.toFixed(1)}%`;
    }
    if ($("report-revenue-comparison")) {
      $("report-revenue-comparison").textContent = `This period: ${formatCurrency(revenue)} · Previous: ${formatCurrency(previousRevenue)}`;
    }
    $("report-paid-count").textContent = paidPayments.length.toLocaleString();
    $("report-application-count").textContent = reportApplications.length.toLocaleString();
    $("report-customer-count").textContent = Number(customerResult.count || 0).toLocaleString();
    const reportVerifications = verificationRequests || [];
    const reportTopups = walletTopups || [];
    const reportLedger = walletLedger || [];
    renderReportRevenueChart(reportPayments, safeDays, startDate);
    renderReportPaymentStatus(reportPayments);
    renderReportServices(reportPayments, reportApplications);
    renderReportStatus(reportApplications);
    renderReportVerificationOperations(reportVerifications);
    renderReportWalletActivity(reportTopups, reportLedger, reportVerifications);
    const succeededVerifications = reportVerifications.filter(row => normalizeStatus(row.status) === "succeeded");
    const attentionVerifications = reportVerifications.filter(row => ["failed", "unknown"].includes(normalizeStatus(row.status)));
    const turnaroundValues = succeededVerifications.map(row => {
      const duration = new Date(row.completed_at).getTime() - new Date(row.created_at).getTime();
      return Number.isFinite(duration) && duration >= 0 ? duration : null;
    }).filter(value => value !== null);
    const averageTurnaround = turnaroundValues.length ? turnaroundValues.reduce((sum, value) => sum + value, 0) / turnaroundValues.length : null;
    const successfulTopups = reportTopups.filter(row => normalizeStatus(row.status) === "successful");
    const chargeRows = reportLedger.filter(row => row.entry_type === "verification_charge" && row.direction === "debit");
    const refundRows = reportLedger.filter(row => row.entry_type === "verification_refund" && row.direction === "credit");
    const providerCostRows = reportVerifications.filter(row => row.provider_cost !== null && row.provider_cost !== undefined && Number.isFinite(Number(row.provider_cost)));
    const serviceGroups = new Map();
    reportVerifications.forEach(row => {
      const key = String(row.service_type || "other");
      const entry = serviceGroups.get(key) || { total: 0, completed: 0, attention: 0 };
      entry.total += 1;
      if (normalizeStatus(row.status) === "succeeded") entry.completed += 1;
      if (["failed", "unknown"].includes(normalizeStatus(row.status))) entry.attention += 1;
      serviceGroups.set(key, entry);
    });
    reportsExportSnapshot = {
      period: safeDays === 365 ? "Last 12 months" : `Last ${safeDays} days`,
      revenue: formatCurrency(revenue),
      paidCount: paidPayments.length,
      applicationCount: reportApplications.length,
      customerCount: Number(customerResult.count || 0),
      verificationTotal: reportVerifications.length,
      verificationSuccess: succeededVerifications.length,
      verificationAttention: attentionVerifications.length,
      averageDuration: averageTurnaround === null ? "Not available" : formatReportDuration(averageTurnaround),
      walletDeposits: formatCurrency(successfulTopups.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)),
      walletCharges: formatCurrency(chargeRows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)),
      walletRefunds: formatCurrency(refundRows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)),
      providerCosts: formatCurrency(providerCostRows.reduce((sum, row) => sum + (Number(row.provider_cost) || 0), 0)),
      serviceRows: [...serviceGroups.entries()].map(([key, value]) => [key, value.total, value.completed, value.attention])
    };
    if ($("report-range-description")) $("report-range-description").textContent = safeDays === 365 ? "Last 12 months" : `Last ${safeDays} days`;
  } catch (error) {
    if (requestId !== reportsLoadSequence) return;
    console.error("Reports load error:", error);
    ["report-revenue-chart", "report-payment-status", "report-service-performance", "report-application-status", "report-verification-services", "report-wallet-activity"].forEach(id => showError(id, "Report data could not be loaded. Please refresh and try again."));
    showNotice("Reports could not be loaded. Check administrator access and try again.", "error");
  } finally {
    if (requestId === reportsLoadSequence && refreshButton) { refreshButton.disabled = false; refreshButton.textContent = "↻ Refresh Reports"; }
  }
}


function getCustomerDirectoryQuery() {
const rawQuery = String($("customer-search")?.value || "").trim();
const query = rawQuery.replace(/[^\p{L}\p{N}@.+\- ]/gu, "").trim().slice(0, 80);
const sort = $("customer-sort")?.value || "newest";
let request = supabase
.from("profiles")
.select("id,full_name,email,phone,created_at", { count: "exact" })
.eq("role", "customer");

if (query) {
const pattern = query.replace(/[%_]/g, "");
request = request.or(`full_name.ilike.%${pattern}%,email.ilike.%${pattern}%,phone.ilike.%${pattern}%`);
}
const fromValue = $("customer-date-from")?.value || "";
const toValue = $("customer-date-to")?.value || "";
if (fromValue) request = request.gte("created_at", new Date(`${fromValue}T00:00:00`).toISOString());
if (toValue) request = request.lte("created_at", new Date(`${toValue}T23:59:59.999`).toISOString());

if (sort === "name") request = request.order("full_name", { ascending: true, nullsFirst: false });
else request = request.order("created_at", { ascending: sort === "oldest" });
return { request, query, fromValue, toValue };
}

async function loadCustomers() {
const container = $("admin-customers-list");
if (!container) return;
const requestId = ++customerLoadSequence;
setLoading("admin-customers-list", "Loading customer accounts...");
const from = (customersPage - 1) * CUSTOMERS_PAGE_SIZE;

try {
const { request: baseRequest, query, fromValue, toValue } = getCustomerDirectoryQuery();
if (fromValue && toValue && fromValue > toValue) {
throw new Error("The registration start date must be before the end date.");
}
const { data, error, count } = await baseRequest
.range(from, from + CUSTOMERS_PAGE_SIZE - 1);
if (error) throw error;
if (requestId !== customerLoadSequence) return;

customersTotal = Number(count || 0);
const pageCount = Math.max(1, Math.ceil(customersTotal / CUSTOMERS_PAGE_SIZE));
if (customersPage > pageCount) {
customersPage = pageCount;
return loadCustomers();
}
customersCache = data || [];

if (!customersCache.length) {
showEmpty("admin-customers-list", query || fromValue || toValue
? "No customer accounts match these filters."
: "No customer accounts have been registered yet.");
} else {
$("admin-customers-list").innerHTML = customersCache.map(customer => {
const name = String(customer.full_name || "").trim() || "Name not provided";
const email = String(customer.email || "").trim() || "Email unavailable";
const detailId = `customer-detail-${escapeHTML(customer.id)}`;
return `
<article class="admin-customer-card">
<button type="button" class="admin-customer-summary" data-toggle-customer aria-expanded="false" aria-controls="${detailId}">
<span class="admin-customer-identity">
<strong>${escapeHTML(name)}</strong>
<span>${escapeHTML(email)}</span>
</span>
<span class="admin-customer-meta">
<time>${escapeHTML(formatShortDate(customer.created_at) || "Date unavailable")}</time>
<span class="admin-customer-expand-mark" aria-hidden="true">+</span>
</span>
</button>
<div class="admin-customer-details" id="${detailId}" hidden>
<div><span>Full name</span><strong>${escapeHTML(name)}</strong></div>
<div><span>Email address</span><strong>${escapeHTML(email)}</strong></div>
<div><span>Phone number</span><strong>${escapeHTML(customer.phone || "Not provided")}</strong></div>
<div><span>Account created</span><strong>${escapeHTML(formatDate(customer.created_at))}</strong></div>
<div class="admin-customer-actions">
<button type="button" class="admin-secondary-button" data-copy-customer-email="${escapeHTML(customer.email || "")}">Copy email</button>
${customer.phone ? `<button type="button" class="admin-secondary-button" data-copy-customer-phone="${escapeHTML(customer.phone)}">Copy phone</button>` : ""}
</div>
<div class="admin-customer-activity">
<button type="button" class="admin-secondary-button admin-customer-activity-toggle" data-view-customer-activity="${escapeHTML(customer.id)}" aria-expanded="false" aria-controls="customer-activity-${escapeHTML(customer.id)}">View account activity</button>
<div class="admin-customer-activity-content" id="customer-activity-${escapeHTML(customer.id)}" hidden><div class="admin-loading">Account activity has not been loaded.</div></div>
</div>
</div>
</article>`;
}).join("");
}

if ($("customers-count")) {
const hasFilters = Boolean(query || fromValue || toValue);
$("customers-count").textContent = hasFilters
? `Showing ${customersTotal} matching customers`
: `${customersTotal.toLocaleString()} Customers`;
}
const pagination = $("customers-pagination");
if (pagination) {
pagination.hidden = customersTotal <= CUSTOMERS_PAGE_SIZE;
const first = customersTotal ? from + 1 : 0;
const last = Math.min(from + CUSTOMERS_PAGE_SIZE, customersTotal);
if ($("customers-page-summary")) $("customers-page-summary").textContent = `Showing ${first}–${last} of ${customersTotal}`;
if ($("customers-prev-page")) $("customers-prev-page").disabled = customersPage <= 1;
if ($("customers-next-page")) $("customers-next-page").disabled = customersPage >= pageCount;
}
} catch (error) {
if (requestId !== customerLoadSequence) return;
console.error("Customers load error:", error);
showError("admin-customers-list", error.message || "Customer accounts could not be loaded. Please refresh and try again.");
if ($("customers-pagination")) $("customers-pagination").hidden = true;
}
}

async function exportCustomersCSV() {
const button = $("export-customers-csv");
if (button) { button.disabled = true; button.textContent = "Preparing..."; }
try {
const { fromValue, toValue } = getCustomerDirectoryQuery();
if (fromValue && toValue && fromValue > toValue) throw new Error("The registration start date must be before the end date.");
const allCustomers = [];
const batchSize = 500;
for (let offset = 0; ; offset += batchSize) {
const { request } = getCustomerDirectoryQuery();
const { data, error } = await request.range(offset, offset + batchSize - 1);
if (error) throw error;
const batch = data || [];
allCustomers.push(...batch);
if (batch.length < batchSize) break;
}
if (!allCustomers.length) {
showNotice("There are no customer accounts matching these filters.", "error");
return;
}
const headers = ["Full name", "Email", "Phone", "Account created"];
const quote = value => {
const raw = String(value ?? "");
const first = raw.trimStart().charAt(0);
const safe = ["=", "+", "-", "@"].includes(first) ? "'" + raw : raw;
return `"${safe.replace(/"/g, '""')}"`;
};
const csv = [headers, ...allCustomers.map(customer => [
customer.full_name || "",
customer.email || "",
customer.phone || "",
customer.created_at || ""
])].map(row => row.map(quote).join(",")).join("\r\n");
const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" });
const url = URL.createObjectURL(blob);
const link = document.createElement("a");
link.href = url;
link.download = `eis-customers-${new Date().toISOString().slice(0, 10)}.csv`;
document.body.appendChild(link);
link.click();
link.remove();
setTimeout(() => URL.revokeObjectURL(url), 1000);
showNotice(`Exported ${allCustomers.length} customer records.`);
} catch (error) {
console.error("Customer export error:", error);
showNotice(error.message || "Unable to export customer records.", "error");
} finally {
if (button) { button.disabled = false; button.textContent = "Export CSV"; }
}
}
async function loadCustomerActivity(customerId, panel, button) {
if (!customerId || !panel || !button) return;
button.disabled = true;
button.textContent = "Loading activity...";
panel.hidden = false;
panel.innerHTML = '<div class="admin-loading">Loading recent applications and payments...</div>';
try {
const [applicationResult, paymentResult] = await Promise.all([
supabase.from("applications").select("id,service_name,amount,status,created_at,payment_reference").eq("user_id", customerId).order("created_at", { ascending: false }).limit(10),
supabase.from("payments").select("id,reference,service_name,amount,status,created_at").eq("user_id", customerId).order("created_at", { ascending: false }).limit(10)
]);
if (applicationResult.error) throw applicationResult.error;
if (paymentResult.error) throw paymentResult.error;
const applications = applicationResult.data || [];
const payments = paymentResult.data || [];
const applicationMarkup = applications.length ? applications.map(item => `<li class="admin-customer-activity-item"><div><strong>${escapeHTML(item.service_name || "Service unavailable")}</strong><span>${escapeHTML(formatDate(item.created_at))}</span></div><div><span class="admin-customer-activity-status">${escapeHTML(item.status || "Status unavailable")}</span><strong>${escapeHTML(formatCurrency(item.amount))}</strong></div>${item.payment_reference ? `<small>Payment reference: ${escapeHTML(item.payment_reference)}</small>` : ""}</li>`).join("") : '<li class="admin-customer-activity-empty">No applications recorded.</li>';
const paymentMarkup = payments.length ? payments.map(item => `<li class="admin-customer-activity-item"><div><strong>${escapeHTML(item.service_name || "Service unavailable")}</strong><span>${escapeHTML(formatDate(item.created_at))}</span></div><div><span class="admin-customer-activity-status">${escapeHTML(getPaymentStatusLabel(item.status))}</span><strong>${escapeHTML(formatCurrency(item.amount))}</strong></div>${item.reference ? `<small>Reference: ${escapeHTML(item.reference)}</small>` : ""}</li>`).join("") : '<li class="admin-customer-activity-empty">No payments recorded.</li>';
panel.innerHTML = `<div class="admin-customer-activity-section"><h4>Recent applications <span>${applications.length}</span></h4><ul>${applicationMarkup}</ul></div><div class="admin-customer-activity-section"><h4>Recent payments <span>${payments.length}</span></h4><ul>${paymentMarkup}</ul></div><p class="admin-customer-activity-note">Showing up to 10 recent records in each category. Submitted form details are not displayed here.</p>`;
button.dataset.loaded = "true";
button.textContent = "Hide account activity";
button.setAttribute("aria-expanded", "true");
} catch (error) {
console.error("Customer activity load error:", error);
panel.innerHTML = '<div class="admin-error">Account activity could not be loaded. Please try again.</div>';
button.textContent = "Retry account activity";
button.setAttribute("aria-expanded", "true");
} finally { button.disabled = false; }
}

async function refreshCustomers() {
await loadCustomers();
showNotice("Customer directory refreshed.");
}

function getPaymentStatusLabel(status) {
const normalized = normalizeStatus(status || "pending");
const labels = {
pending: "Pending",
successful: "Paid",
used: "Used",
failed: "Failed"
};
return labels[normalized] || String(status || "Unknown").replace(/_/g, " ");
}

function getPaymentFilters() {
    const reference = String($("payment-reference-search")?.value || "")
        .trim().replace(/^eis-/i, "").replace(/[^a-z0-9]/gi, "").slice(0, 64);
    return {
        reference,
        status: String($("payment-status-filter")?.value || "all").toLowerCase(),
        service: String($("payment-service-filter")?.value || "all"),
        dateFrom: String($("payment-date-from")?.value || ""),
        dateTo: String($("payment-date-to")?.value || "")
    };
}

function applyPaymentFilters(query, filters) {
    if (filters.reference) query = query.ilike("reference", `%EIS-${filters.reference}%`);
    if (filters.status !== "all") query = query.eq("status", filters.status);
    if (filters.service !== "all") query = query.eq("service_name", filters.service);
    if (filters.dateFrom) {
        const fromDate = new Date(`${filters.dateFrom}T00:00:00`);
        if (!Number.isNaN(fromDate.getTime())) query = query.gte("created_at", fromDate.toISOString());
    }
    if (filters.dateTo) {
        const toDate = new Date(`${filters.dateTo}T00:00:00`);
        if (!Number.isNaN(toDate.getTime())) {
            toDate.setDate(toDate.getDate() + 1);
            query = query.lt("created_at", toDate.toISOString());
        }
    }
    return query;
}

function renderPaymentServiceOptions() {
    const select = $("payment-service-filter");
    if (!select) return;
    const selected = select.value || "all";
    const names = [...new Set([
        ...servicesCache.map(service => service.name),
        ...paymentsCache.map(payment => payment.service_name),
        selected !== "all" ? selected : ""
    ].map(name => String(name || "").trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b));
    select.innerHTML = '<option value="all">All services</option>' +
        names.map(name => `<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join("");
    select.value = names.includes(selected) ? selected : "all";
}

async function loadPayments() {
    const container = $("payments-admin-list");
    if (!container) return;
    const requestId = ++paymentLoadSequence;
    setLoading("payments-admin-list", "Loading payment records...");
    const filters = getPaymentFilters();
    const requestedPage = paymentsPage;
    const from = (requestedPage - 1) * PAYMENTS_PAGE_SIZE;
    let request = supabase
        .from("payments")
        .select("id,reference,user_id,service_name,amount,status,created_at", { count: "exact" })
        .order("created_at", { ascending: false })
        .range(from, from + PAYMENTS_PAGE_SIZE - 1);
    request = applyPaymentFilters(request, filters);

    try {
        const { data, error, count } = await request;
        if (error) throw error;
        if (requestId !== paymentLoadSequence) return;
        paymentsTotal = Number(count || 0);
        const pageCount = Math.max(1, Math.ceil(paymentsTotal / PAYMENTS_PAGE_SIZE));
        if (paymentsPage > pageCount) {
            paymentsPage = pageCount;
            return loadPayments();
        }
        paymentsCache = data || [];
        renderPaymentServiceOptions();

        const userIds = [...new Set(paymentsCache.map(payment => payment.user_id).filter(Boolean))];
        let profileMap = new Map();
        if (userIds.length) {
            const { data: profiles, error: profileError } = await supabase.rpc("admin_get_application_customers", {
                p_user_ids: userIds
            });
            if (profileError) {
                console.warn("Could not load payment customer details:", profileError);
            } else {
                profileMap = new Map((profiles || []).map(profile => [profile.id, profile]));
            }
        }
        if (requestId !== paymentLoadSequence) return;

        const records = paymentsCache.map(payment => {
            const customer = profileMap.get(payment.user_id) || {};
            const customerName = String(customer.full_name || "Customer");
            const customerEmail = String(customer.email || "Email unavailable");
            const status = normalizeStatus(payment.status || "pending");
            const detailId = `payment-detail-${escapeHTML(payment.id)}`;
            return `
<article class="admin-payment-card">
    <div class="admin-payment-main">
        <div class="admin-payment-reference">
            <strong>${escapeHTML(payment.reference || "Reference unavailable")}</strong>
            <span>${escapeHTML(formatDate(payment.created_at))}</span>
        </div>
        <div class="admin-payment-customer">
            <strong>${escapeHTML(customerName)}</strong>
            <span>${escapeHTML(customerEmail)}</span>
        </div>
        <div class="admin-payment-service">
            <strong>${escapeHTML(payment.service_name || "Service unavailable")}</strong>
            <span>Payment amount</span>
        </div>
        <div class="admin-payment-total">
            <strong>${escapeHTML(formatCurrency(payment.amount))}</strong>
            <span class="admin-status ${escapeHTML(status)}">${escapeHTML(getPaymentStatusLabel(payment.status))}</span>
        </div>
    </div>
    <div class="admin-payment-actions">
        <button type="button" class="admin-small-button" data-toggle-payment aria-expanded="false" aria-controls="${detailId}">View details</button>
    </div>
    <div class="admin-payment-details" id="${detailId}" hidden>
        <div><span>Payment reference</span><strong>${escapeHTML(payment.reference || "Unavailable")}</strong></div>
        <div><span>Customer account</span><strong>${escapeHTML(customerEmail)}</strong></div>
        <div><span>Recorded date</span><strong>${escapeHTML(formatDate(payment.created_at))}</strong></div>
        <div><span>Service</span><strong>${escapeHTML(payment.service_name || "Unavailable")}</strong></div>
        <div><span>Amount</span><strong>${escapeHTML(formatCurrency(payment.amount))}</strong></div>
        <div><span>Verification status</span><strong>${escapeHTML(getPaymentStatusLabel(payment.status))}</strong></div>
        <button type="button" class="admin-secondary-button" data-copy-payment-ref="${escapeHTML(payment.reference || "")}">Copy reference</button>
    </div>
</article>`;
        });
        if (!paymentsCache.length) {
            showEmpty("payments-admin-list", Object.values(filters).some(value => value && value !== "all")
                ? "No payments match these filters."
                : "No payment records have been received yet.");
        } else {
            container.innerHTML = records.join("");
        }

        if ($("payments-count")) {
            $("payments-count").textContent = `${paymentsTotal.toLocaleString()} matching payment${paymentsTotal === 1 ? "" : "s"}`;
        }
        const pagination = $("payments-pagination");
        if (pagination) {
            pagination.hidden = paymentsTotal <= PAYMENTS_PAGE_SIZE;
            const first = paymentsTotal ? from + 1 : 0;
            const last = Math.min(from + PAYMENTS_PAGE_SIZE, paymentsTotal);
            if ($("payments-page-summary")) $("payments-page-summary").textContent = `Showing ${first}–${last} of ${paymentsTotal}`;
            if ($("payments-prev-page")) $("payments-prev-page").disabled = paymentsPage <= 1;
            if ($("payments-next-page")) $("payments-next-page").disabled = paymentsPage >= pageCount;
        }
    } catch (error) {
        if (requestId !== paymentLoadSequence) return;
        console.error("Payments load error:", error);
        showError("payments-admin-list", "Payment records could not be loaded. Please refresh and try again.");
        if ($("payments-pagination")) $("payments-pagination").hidden = true;
    }
}

function csvSafePaymentCell(value) {
    const text = String(value ?? "");
    return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

async function exportPaymentsCSV() {
    const button = $("export-payments-csv");
    if (!button || button.disabled) return;
    const filters = getPaymentFilters();
    button.disabled = true;
    const originalText = button.textContent;
    button.textContent = "Preparing...";
    try {
        const rows = [];
        let offset = 0;
        const batchSize = 500;
        while (true) {
            let query = supabase.from("payments")
                .select("id,reference,user_id,service_name,amount,status,created_at")
                .order("created_at", { ascending: false })
                .range(offset, offset + batchSize - 1);
            query = applyPaymentFilters(query, filters);
            const { data, error } = await query;
            if (error) throw error;
            const batch = data || [];
            rows.push(...batch);
            if (batch.length < batchSize) break;
            offset += batchSize;
        }

        const profileMap = new Map();
        const userIds = [...new Set(rows.map(row => row.user_id).filter(Boolean))];
        for (let i = 0; i < userIds.length; i += 100) {
            const { data, error } = await supabase.rpc("admin_get_application_customers", {
                p_user_ids: userIds.slice(i, i + 100)
            });
            if (error) throw error;
            (data || []).forEach(profile => profileMap.set(profile.id, profile));
        }

        const headers = ["Payment reference", "Customer name", "Customer email", "Service", "Amount (NGN)", "Status", "Recorded date"];
        const csvRows = [headers, ...rows.map(row => {
            const profile = profileMap.get(row.user_id) || {};
            return [
                row.reference,
                profile.full_name || "Customer",
                profile.email || "",
                row.service_name,
                row.amount,
                getPaymentStatusLabel(row.status),
                row.created_at
            ];
        })];
        const csv = "\uFEFF" + csvRows.map(row => row.map(value => {
            const safe = csvSafePaymentCell(value);
            return `"${safe.replace(/"/g, '""')}"`;
        }).join(",")).join("\r\n");
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `eis-payments-${new Date().toISOString().slice(0, 10)}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        showNotice(`Exported ${rows.length.toLocaleString()} payment records.`);
    } catch (error) {
        console.error("Payment export error:", error);
        showNotice("Payment export failed. Please try again.");
    } finally {
        button.disabled = false;
        button.textContent = originalText;
    }
}
async function refreshPayments() {
await loadPayments();
showNotice("Payment records refreshed.");
}

async function loadServices() {
setLoading("admin-services-list", "Loading services...");
setLoading("prices-services-list", "Loading services...");

setLoading(
"marketplace-services-list",
"Loading marketplace services..."
);

const { data, error } = await supabase
.from("services")
.select("id,name,price,created_at,form_schema")
.order("created_at", { ascending: false });

if (error) {
console.error("Services error:", error);
showError("admin-services-list", error.message);
showError("prices-services-list", error.message);
showError("marketplace-services-list", error.message);
return false;
}

servicesCache = data || [];
renderApplicationServiceTabs();
renderServices();
renderStatistics();
return true;
}

function getServiceHTML(service, showActions = false) {
return `
<div class="admin-service-item">
<div>
<strong>${escapeHTML(service.name)}</strong>
<span>
Added: ${escapeHTML(formatShortDate(service.created_at))}
</span>
</div>
<div class="admin-service-actions">
<strong class="admin-service-price">
${escapeHTML(formatCurrency(service.price))}
</strong>
${showActions ? `
<button
type="button"
class="admin-small-button"
data-edit-service="${escapeHTML(service.id)}">
Edit
</button>
<button
type="button"
class="admin-small-button danger"
data-delete-service="${escapeHTML(service.id)}">
Delete
</button>
` : ""}
</div>
</div>
`;
}

function renderServices() {
if (!servicesCache.length) {
showEmpty("admin-services-list", "No services found.");
showEmpty("prices-services-list", "No services found.");

showEmpty(
"marketplace-services-list",
"No marketplace services found."
);
return;
}

if ($("admin-services-list")) {
$("admin-services-list").innerHTML =
servicesCache
.slice(0, 6)
.map(service => getServiceHTML(service))
.join("");
}

if ($("prices-services-list")) {
$("prices-services-list").innerHTML =
servicesCache
.map(service => getServiceHTML(service, true))
.join("");
}

if ($("marketplace-services-list")) {
$("marketplace-services-list").innerHTML = `
<table class="admin-table">
<thead>
<tr>
<th>Service Name</th>
<th>Price</th>
<th>Date Added</th>
<th>Actions</th>
</tr>
</thead>
<tbody>
${servicesCache.map(service => `
<tr>
<td>${escapeHTML(service.name)}</td>
<td>
${escapeHTML(formatCurrency(service.price))}
</td>
<td>
${escapeHTML(formatShortDate(service.created_at))}
</td>
<td>
<button
type="button"
class="admin-small-button"
data-edit-service="${escapeHTML(service.id)}">
Edit
</button>
<button
type="button"
class="admin-small-button danger"
data-delete-service="${escapeHTML(service.id)}">
Delete
</button>
</td>
</tr>
`).join("")}
</tbody>
</table>
`;
}
}

async function addService(event) {
event.preventDefault();

const name = $("service-name")?.value.trim();
const price = Number($("service-price")?.value);

if (!name || !Number.isFinite(price) || price < 0) {
showNotice(
"Enter a valid service name and price.",
"error"
);
return;
}

const button = $("add-service-button");

if (button) {
button.disabled = true;
button.textContent = "Adding...";
}

try {
const { error } = await supabase
.from("services")
.insert({ name, price });

if (error) throw error;

$("add-service-form")?.reset();
showNotice("Service added successfully.");
await loadServices();
} catch (error) {
console.error("Add service error:", error);
showNotice(
"Unable to add service: " + error.message,
"error"
);
} finally {
if (button) {
button.disabled = false;
button.textContent = "+ Add Service";
}
}
}

async function editService(serviceId) {
const service = servicesCache.find(
item => item.id === serviceId
);

if (!service) {
showNotice("Service not found.", "error");
return;
}

const newName = window.prompt(
"Enter service name:",
service.name
);

if (newName === null) return;

const name = newName.trim();

if (!name) {
showNotice("Service name cannot be empty.", "error");
return;
}

const newPrice = window.prompt(
"Enter new service price:",
String(service.price)
);

if (newPrice === null) return;

const price = Number(newPrice);

if (!Number.isFinite(price) || price < 0) {
showNotice("Enter a valid service price.", "error");
return;
}

try {
const { error } = await supabase
.from("services")
.update({ name, price })
.eq("id", serviceId);

if (error) throw error;

showNotice("Service updated successfully.");
await loadServices();
} catch (error) {
console.error("Edit service error:", error);
showNotice(
"Unable to edit service: " + error.message,
"error"
);
}
}

async function deleteService(serviceId) {
const service = servicesCache.find(
item => item.id === serviceId
);

if (!service) {
showNotice("Service not found.", "error");
return;
}

const confirmed = window.confirm(
`Are you sure you want to delete "${service.name}"?`
);

if (!confirmed) return;

try {
const { error } = await supabase
.from("services")
.delete()
.eq("id", serviceId);

if (error) throw error;

showNotice("Service deleted successfully.");
await loadServices();
} catch (error) {
console.error("Delete service error:", error);
showNotice(
"Unable to delete service: " + error.message,
"error"
);
}
}

async function loadConversations({ showLoading = conversationsCache.length === 0 } = {}) {
const requestId = ++conversationLoadSequence;
if (showLoading && !conversationsCache.length) setLoading("admin-conversations-list", "Loading conversations...");
const { data, error } = await supabase.from("chat_conversations")
.select("id,customer_id,status,last_message,last_message_at,unread_admin_count,unread_customer_count,created_at")
.order("last_message_at", { ascending: false, nullsFirst: false });
if (requestId !== conversationLoadSequence) return false;
if (error) {
    console.error("Conversation refresh failed:", error);
    if (!conversationsCache.length) showError("admin-conversations-list", "Conversations could not be loaded. Please refresh and try again.");
    return false;
}
const enriched = await loadConversationCustomers(data || []);
if (requestId !== conversationLoadSequence) return;
conversationsCache = enriched;
if (currentConversation) {
    const updatedConversation = conversationsCache.find(item => item.id === currentConversation.id) || null;
    if (updatedConversation) {
        currentConversation = updatedConversation;
        updateChatConversationHeader(currentConversation);
    } else {
        currentConversation = null;
        document.querySelector("#section-customer-care .admin-chat-layout")?.classList.remove("has-active-conversation");
    document.getElementById("admin-chat-input")?.blur();
        if ($("admin-chat-active")) $("admin-chat-active").hidden = true;
        if ($("admin-chat-empty")) $("admin-chat-empty").hidden = false;
        currentChatMessages = [];
    }
}
updateConversationSummary();
renderConversations();
if (typeof renderStatistics === "function") renderStatistics();
return true;
}

async function loadConversationCustomers(conversations) {
const customerIds = [...new Set(conversations.map(item => item.customer_id).filter(Boolean))];
if (!customerIds.length) return conversations;
const { data, error } = await supabase.from("profiles").select("id,full_name,email").in("id", customerIds);
if (error) { console.warn('Conversation customer details could not be loaded:', error); return conversations.map(item => ({ ...item, customer: null })); }
const profileMap = new Map((data || []).map(profile => [profile.id, profile]));
return conversations.map(item => ({ ...item, customer: profileMap.get(item.customer_id) || null }));
}

function getVisibleConversations() {
const query = String($("chat-inbox-search")?.value || "").trim().toLocaleLowerCase();
const filter = String($("chat-inbox-filter")?.value || "all").toLowerCase();
const sort = String($("chat-inbox-sort")?.value || "recent").toLowerCase();
const filtered = conversationsCache.filter(conversation => {
const unread = Number(conversation.unread_admin_count || 0) > 0;
if (filter === "unread" && !unread) return false;
if (!query) return true;
const searchable = [getCustomerName(conversation.customer), conversation.customer?.email, conversation.last_message].join(' ').toLocaleLowerCase();
return searchable.includes(query);
});
return filtered.sort((a, b) => {
const aTime = new Date(a.last_message_at || a.created_at || 0).getTime() || 0;
const bTime = new Date(b.last_message_at || b.created_at || 0).getTime() || 0;
if (sort === "unread") {
const unreadDiff = Number(b.unread_admin_count || 0) - Number(a.unread_admin_count || 0);
if (unreadDiff) return unreadDiff;
}
return sort === "oldest" ? aTime - bTime : bTime - aTime;
});
}

function updateConversationSummary() {
const total = conversationsCache.length;
const unread = conversationsCache.reduce((sum, item) => sum + Math.max(0, Number(item.unread_admin_count || 0)), 0);
if ($("chat-conversation-count")) $("chat-conversation-count").textContent = `${total} ${total === 1 ? "conversation" : "conversations"}`;
if ($("chat-unread-count")) $("chat-unread-count").textContent = `${unread} unread`;
}

function renderConversations() {
const container = $("admin-conversations-list");
if (!container) return;
const previousScrollTop = container.scrollTop;
const visible = getVisibleConversations();
if (!visible.length) {
const hasConversations = conversationsCache.length > 0;
showEmpty("admin-conversations-list", hasConversations ? "No conversations match these filters." : "No customer conversations yet.");
container.scrollTop = 0;
return;
}
container.innerHTML = visible.map(conversation => {
const name = getCustomerName(conversation.customer);
const unread = Number(conversation.unread_admin_count || 0);
const active = currentConversation?.id === conversation.id;
const lastMessage = conversation.last_message || 'No messages yet';
return `
<button type="button" class="admin-conversation-item ${active ? "active" : ""} ${unread > 0 ? "has-unread" : ""}" data-conversation-id="${escapeHTML(conversation.id)}" aria-current="${active ? "true" : "false"}">
<span class="conversation-avatar" aria-hidden="true">${escapeHTML(getInitials(name))}</span>
<span class="conversation-info">
<span class="conversation-item-topline"><strong>${escapeHTML(name)}</strong><time>${escapeHTML(formatShortDate(conversation.last_message_at || conversation.created_at))}</time></span>
<span class="conversation-email">${escapeHTML(conversation.customer?.email || "Email not available")}</span>
<span class="conversation-preview">${escapeHTML(lastMessage)}</span>
<span class="conversation-item-bottomline">${unread > 0 ? `<span class="conversation-unread">${unread > 99 ? "99+" : unread}</span>` : ""}</span>
</span>
</button>`;
}).join('');
container.scrollTop = previousScrollTop;
}

async function markConversationRead(conversationId) {
    if (!conversationId) return;
    const { error } = await supabase
        .from("chat_messages")
        .update({ is_read: true })
        .eq("conversation_id", conversationId)
        .eq("sender_role", "customer")
        .eq("is_read", false);
    if (error) {
        console.warn("Mark customer messages as read failed:", error);
        return;
    }
    // The database trigger decrements unread_admin_count for each read message.
    await loadConversations({ showLoading: false });
    await refreshServiceUnreadCounts();
}

async function openConversation(conversationId) {
const conversation = conversationsCache.find(item => String(item.id) === String(conversationId));
if (!conversation) { showNotice("Conversation not found.", "error"); return; }
try { sessionStorage.setItem("eis_admin_current_conversation", String(conversation.id)); } catch (_) {}
currentConversation = conversation;
document.querySelector("#section-customer-care .admin-chat-layout")?.classList.add("has-active-conversation");
currentChatMessages = [];
chatMessageLoadSequence += 1;
renderConversations();
if ($("admin-chat-empty")) $("admin-chat-empty").hidden = true;
if ($("admin-chat-active")) $("admin-chat-active").hidden = false;
updateChatConversationHeader(conversation);
await loadChatMessages(conversationId);
if (currentConversation?.id === conversationId) await markConversationRead(conversationId);
}

function updateChatConversationHeader(conversation) {
if (!conversation) return;
const name = getCustomerName(conversation.customer);
if ($("chat-customer-name")) $("chat-customer-name").textContent = name;
if ($("chat-customer-email")) $("chat-customer-email").textContent = conversation.customer?.email || "Email not available";
if ($("chat-customer-avatar")) $("chat-customer-avatar").textContent = getInitials(name);
if ($("chat-conversation-activity")) $("chat-conversation-activity").textContent = `Last activity: ${formatDate(conversation.last_message_at || conversation.created_at)}`;
if ($("export-chat-transcript")) $("export-chat-transcript").disabled = currentChatMessages.length === 0;

}

async function loadChatMessages(conversationId, { showLoading = true } = {}) {
const requestId = ++chatMessageLoadSequence;
if (showLoading) setLoading("admin-chat-messages", "Loading messages...");
const { data, error } = await supabase.from("chat_messages")
.select("id,conversation_id,sender_id,sender_role,content,is_read,created_at")
.eq("conversation_id", conversationId)
.order("created_at", { ascending: true });
if (requestId !== chatMessageLoadSequence || currentConversation?.id !== conversationId) return;
if (error) { console.error("Chat messages error:", error); showError("admin-chat-messages", "Messages could not be loaded. Please try again."); return; }
renderChatMessages(data || []);
}


function renderChatMessages(messages) {
const container = $("admin-chat-messages");
if (!container) return;
const previousScrollTop = container.scrollTop;
const hadRenderedMessages = container.querySelector(".chat-message") !== null;
const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
const shouldStickToBottom = !hadRenderedMessages || distanceFromBottom <= 90;
currentChatMessages = Array.isArray(messages) ? messages : [];
if ($("export-chat-transcript")) $("export-chat-transcript").disabled = currentChatMessages.length === 0;

if (!messages.length) {
showEmpty("admin-chat-messages", "No messages in this conversation yet.");
return;
}

container.innerHTML = messages.map(message => {
const senderRole = String(message.sender_role || "").toLowerCase();
const isAdmin = senderRole === "admin";
return `
<div class="chat-message ${isAdmin ? "admin" : "customer"}" data-sender-role="${isAdmin ? "admin" : "customer"}">
<div class="chat-message-content">${escapeHTML(message.content || "")}</div>
<time class="chat-message-time">${escapeHTML(formatDate(message.created_at))}</time>
</div>
`;
}).join("");

if (shouldStickToBottom) {
    container.scrollTop = container.scrollHeight;
} else {
    container.scrollTop = previousScrollTop;
}
}

function exportCurrentChatTranscript() {
    if (!currentConversation || !currentChatMessages.length) {
        showNotice("There are no messages to export.", "error");
        return;
    }
    const customerName = getCustomerName(currentConversation.customer);
    const lines = [
        "EIS Digital Services — Customer Support Transcript",
        `Customer: ${customerName}`,
        `Email: ${currentConversation.customer?.email || "Not available"}`,
        `Conversation started: ${formatDate(currentConversation.created_at)}`,
        `Last activity: ${formatDate(currentConversation.last_message_at || currentConversation.created_at)}`,
        "",
        ...currentChatMessages.flatMap(message => [
            `[${formatDate(message.created_at)}] ${String(message.sender_role || "user").toUpperCase()}`,
            String(message.content || ""),
            ""
        ])
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `eis-chat-transcript-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

async function sendChatMessage(event) {
event.preventDefault();
if (isSendingMessage) return;
const conversationId = currentConversation?.id;
if (!conversationId || !currentUser) { showNotice("Select a conversation first.", "error"); return; }
const input = $("admin-chat-input");
const content = input?.value.trim();
if (!content) return;
isSendingMessage = true;
const button = $("admin-chat-send");
if (button) { button.disabled = true; button.textContent = "…"; }
try {
const { error } = await supabase.from("chat_messages").insert({ conversation_id: conversationId, sender_id: currentUser.id, sender_role: "admin", content, is_read: false });
if (error) throw error;
if (currentConversation?.id === conversationId && input?.value.trim() === content) input.value = '';
if (currentConversation?.id === conversationId) await loadChatMessages(conversationId, { showLoading: false });
await loadConversations({ showLoading: false });
if (currentConversation?.id === conversationId) updateChatConversationHeader(currentConversation);
showNotice("Reply sent successfully.");
} catch (error) {
console.error("Send message error:", error);
showNotice("Unable to send message. Please try again.", "error");
} finally {
isSendingMessage = false;
if (button) { button.textContent = "➤"; button.disabled = false; }
}
}

async function sendBroadcast(event) {
event.preventDefault();

const title = $("broadcast-title")?.value.trim();
const message = $("broadcast-message")?.value.trim();

if (!title || !message) {
showNotice(
"Enter both notification title and message.",
"error"
);
return;
}

const button = $("broadcast-send");

if (button) {
button.disabled = true;
button.textContent = "Sending...";
}

try {
const { data: profiles, error: profileError } = await supabase
.from("profiles")
.select("id");

if (profileError) throw profileError;

const recipients = (profiles || []).filter(
profile => profile.id
);

if (!recipients.length) {
throw new Error("No registered profiles found.");
}

const notificationRows = recipients.map(profile => ({
user_id: profile.id,
title,
message,
is_read: false
}));

const batchSize = 200;

for (
let index = 0;
index < notificationRows.length;
index += batchSize
) {
const batch = notificationRows.slice(
index,
index + batchSize
);

const { error } = await supabase
.from("notifications")
.insert(batch);

if (error) throw error;
}

$("broadcast-form")?.reset();

showNotice(
`Broadcast sent successfully to ${recipients.length} accounts.`
);

} catch (error) {
console.error("Broadcast error:", error);
showNotice(
"Broadcast failed: " + error.message,
"error"
);
} finally {
if (button) {
button.disabled = false;
button.textContent = "Send Broadcast";
}
}
}


function superAdminMoney(value) {
  const amount = Number(value);
  return "₦" + (Number.isFinite(amount) ? amount : 0).toLocaleString("en-NG", {minimumFractionDigits:2,maximumFractionDigits:2});
}

async function loadSuperAdminWalletPricing() {
  if (String(currentProfile?.role || "").toLowerCase() !== "super_admin") {
    showNotice("Only the Super Admin can access this wallet.", "error");
    return;
  }
  const rowsNode = $("sa-wallet-price-rows");
  const feedback = $("sa-wallet-price-feedback");
  const history = $("sa-wallet-history");
  if (!rowsNode) return;
  rowsNode.innerHTML = '<tr><td colspan="2">Loading service catalogue…</td></tr>';
  if (feedback) feedback.textContent = "Loading the same service prices shown to customer accounts…";
  try {
    const [serviceResult, sessionResult] = await Promise.all([
      supabase.from("services").select("id,name,price,is_enabled").in("name", Object.keys(SUPER_ADMIN_SERVICE_TYPES)).order("name"),
      supabase.auth.getSession()
    ]);
    if (serviceResult.error) throw serviceResult.error;
    superAdminWalletServiceRows = Array.isArray(serviceResult.data) ? serviceResult.data : [];
    const priced = superAdminWalletServiceRows.filter(service => Number(service.price) > 0);
    if ($("sa-wallet-configured-count")) $("sa-wallet-configured-count").textContent = String(priced.length) + " / " + String(superAdminWalletServiceRows.length);
    if ($("sa-wallet-enabled-count")) $("sa-wallet-enabled-count").textContent = "Shared EIS catalogue prices";
    if (!superAdminWalletServiceRows.length) {
      rowsNode.innerHTML = '<tr><td colspan="2">No supported verification services were found in the service catalogue.</td></tr>';
    } else {
      rowsNode.innerHTML = superAdminWalletServiceRows.map(service => {
        const type = SUPER_ADMIN_SERVICE_TYPES[service.name] || "";
        const available = Number(service.price) > 0;
        return '<tr data-sa-service-row="' + escapeHTML(service.id) + '">' +
          '<td><span class="sa-service-name">' + escapeHTML(service.name) + '</span><span class="sa-service-type">' + escapeHTML(type.replaceAll("_"," ").toUpperCase()) + '</span></td>' +
          '<td class="sa-catalog-price">' + (available ? superAdminMoney(service.price) : "Price unavailable") + '</td>' +
          '</tr>';
      }).join("");
    }

    const session = sessionResult?.data?.session;
    if (!session?.access_token) throw new Error("Your authenticated session could not be confirmed.");
    const balanceResponse = await fetch("/api/wallet/balance", {
      headers: { Authorization: "Bearer " + session.access_token },
      cache: "no-store"
    });
    const balanceData = await balanceResponse.json().catch(() => ({}));
    if (!balanceResponse.ok || !balanceData.success) throw new Error(balanceData.error || "Wallet balance is unavailable.");
    if ($("sa-wallet-balance")) $("sa-wallet-balance").textContent = superAdminMoney(balanceData.balance);
    const { data: demoBalanceData, error: demoBalanceError } = await supabase.rpc("wallet_demo_balance_super_admin");
    if (demoBalanceError) throw demoBalanceError;
    superAdminDemoAvailableBalance = Number(demoBalanceData?.available_demo_balance || 0);
    if ($("sa-demo-available-label")) $("sa-demo-available-label").textContent = "Available demo balance: " + superAdminMoney(superAdminDemoAvailableBalance);
    const clearButton = $("sa-demo-clear-balance");
    if (clearButton) clearButton.disabled = !(superAdminDemoAvailableBalance > 0);

    const { data: ledgerRows, error: ledgerError } = await supabase
      .from("wallet_ledger")
      .select("id,entry_type,direction,amount,description,created_at,reference")
      .eq("user_id", currentUser.id)
      .order("created_at", { ascending: false })
      .limit(15);
    if (ledgerError) throw ledgerError;
    if (history) {
      const entries = Array.isArray(ledgerRows) ? ledgerRows : [];
      history.innerHTML = entries.length ? entries.map(item => {
        const date = new Date(item.created_at);
        const dateText = Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleString("en-NG", {dateStyle:"medium",timeStyle:"short",hour12:true});
        const sign = item.direction === "credit" ? "+" : "−";
        const rawDescription = String(item.description || "").trim();
        const normalizedDescription = rawDescription.toLowerCase().replace(/\\s+/g, " ");
        const displayDescription = normalizedDescription.includes("demo wallet deposit")
          ? "Wallet top-up"
          : normalizedDescription.includes("demo wallet balance reduction")
            ? "Wallet adjustment"
            : rawDescription;
        return '<article class="eis-wallet-transaction"><div class="eis-wallet-transaction-details"><strong>' + escapeHTML(displayDescription || item.entry_type || "Wallet transaction") + '</strong><time>' + escapeHTML(dateText) + '</time></div><strong class="eis-wallet-transaction-amount ' + (item.direction === "credit" ? "credit" : "debit") + '">' + sign + superAdminMoney(item.amount) + '</strong></article>';
      }).join("") : "<p>No wallet activity has been recorded yet.</p>";
    }
    if (feedback) feedback.textContent = "Loaded " + superAdminWalletServiceRows.length + " supported services. Super Admin verification uses the same catalogue prices as customer accounts.";
  } catch (error) {
    console.error("Super Admin wallet load failed:", error);
    if (feedback) feedback.textContent = "Could not load wallet details: " + (error.message || "Please refresh and try again.");
    if (history) history.textContent = "Wallet activity is temporarily unavailable.";
    if ($("sa-wallet-balance")) $("sa-wallet-balance").textContent = "Unavailable";
  }
}

async function submitSuperAdminDemoDeposit(event) {
  event?.preventDefault();
  if (String(currentProfile?.role || "").toLowerCase() !== "super_admin") {
    showNotice("Only the Super Admin can make demo deposits.", "error");
    return;
  }
  const input = $("sa-demo-deposit-amount");
  const button = $("sa-demo-deposit-submit");
  const feedback = $("sa-demo-deposit-feedback");
  const amount = Number(input?.value);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 5000000 || Math.round(amount * 100) !== amount * 100) {
    if (feedback) feedback.textContent = "Enter a valid amount between ₦0.01 and ₦5,000,000.";
    input?.focus();
    return;
  }
  if (!confirm("Add " + superAdminMoney(amount) + " as demo balance to your Super Admin wallet? No real payment will be made.")) return;
  if (button) { button.disabled = true; button.textContent = "Adding…"; }
  if (feedback) feedback.textContent = "Adding demo balance securely…";
  try {
    const reference = "EIS-DEMO-" + crypto.randomUUID();
    const { data, error } = await supabase.rpc("wallet_demo_deposit_super_admin", {
      p_amount: amount,
      p_reference: reference
    });
    if (error) throw error;
    if (!data?.success || data?.real_payment !== false) throw new Error("The demo deposit could not be confirmed.");
    if (feedback) feedback.textContent = superAdminMoney(data.credited_amount) + " demo balance added successfully. Reference: " + data.reference;
    input.value = "";
    showNotice(superAdminMoney(data.credited_amount) + " demo balance added to your wallet.");
    await loadSuperAdminWalletPricing();
  } catch (error) {
    console.error("Super Admin demo deposit failed:", error);
    if (feedback) feedback.textContent = "Demo deposit failed: " + (error.message || "Please try again.");
    showNotice(error.message || "Could not add demo balance.", "error");
  } finally {
    if (button) { button.disabled = false; button.textContent = "Add demo balance"; }
  }
}

async function reduceSuperAdminDemoBalance(amountOverride = null) {
  if (String(currentProfile?.role || "").toLowerCase() !== "super_admin") {
    showNotice("Only the Super Admin can reduce this demo wallet.", "error");
    return;
  }
  const input = $("sa-demo-reduce-amount");
  const button = $("sa-demo-reduce-submit");
  const feedback = $("sa-demo-reduce-feedback");
  const amount = amountOverride === null ? Number(input?.value) : Number(amountOverride);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 5000000 || Math.round(amount * 100) !== amount * 100) {
    if (feedback) feedback.textContent = "Enter a valid amount between ₦0.01 and ₦5,000,000.";
    input?.focus();
    return;
  }
  const label = amountOverride === null ? "reduce by " + superAdminMoney(amount) : "clear the remaining demo balance of " + superAdminMoney(amount);
  if (!confirm("Are you sure you want to " + label + "? This cannot be undone.")) return;
  if (button) { button.disabled = true; button.textContent = "Processing…"; }
  if (feedback) feedback.textContent = "Updating demo wallet balance securely…";
  try {
    const reference = "EIS-DEMO-REDUCE-" + crypto.randomUUID();
    const { data, error } = await supabase.rpc("wallet_demo_reduce_super_admin", {
      p_amount: amount,
      p_reference: reference
    });
    if (error) throw error;
    if (!data?.success || data?.real_payment !== false) throw new Error("The wallet reduction could not be confirmed.");
    superAdminDemoAvailableBalance = Number(data.available_demo_balance || 0);
    if ($("sa-demo-available-label")) $("sa-demo-available-label").textContent = "Available demo balance: " + superAdminMoney(superAdminDemoAvailableBalance);
    if (feedback) feedback.textContent = superAdminMoney(data.reduced_amount) + " removed. New wallet balance: " + superAdminMoney(data.balance) + ". Reference: " + data.reference;
    if (input) input.value = "";
    showNotice(superAdminMoney(data.reduced_amount) + " removed from your demo wallet.");
    await loadSuperAdminWalletPricing();
  } catch (error) {
    console.error("Super Admin demo wallet reduction failed:", error);
    if (feedback) feedback.textContent = "Could not reduce balance: " + (error.message || "Please try again.");
    showNotice(error.message || "Could not reduce demo balance.", "error");
  } finally {
    if (button) { button.disabled = false; button.textContent = "Reduce balance"; }
    const clearButton = $("sa-demo-clear-balance");
    if (clearButton) { clearButton.disabled = false; clearButton.textContent = "Clear remaining balance"; }
  }
}

async function clearSuperAdminDemoBalance() {
  if (String(currentProfile?.role || "").toLowerCase() !== "super_admin") return;
  const amount = Number(superAdminDemoAvailableBalance || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    showNotice("There is no unused demo balance available to clear.", "error");
    return;
  }
  const clearButton = $("sa-demo-clear-balance");
  if (clearButton) { clearButton.disabled = true; clearButton.textContent = "Clearing…"; }
  await reduceSuperAdminDemoBalance(amount);
}

let previousAdminSection = null;
// During startup the saved section is restored; do not overwrite the saved
// Back destination with the default Overview section during that restoration.
let isRestoringAdminNavigation = true;

function openSection(sectionName) {
const currentSection = document.querySelector(".admin-section.active")?.id?.replace("section-", "");
if (currentSection && currentSection !== sectionName && !isRestoringAdminNavigation) {
    previousAdminSection = currentSection;
    try {
        sessionStorage.setItem("eis_admin_previous_section", currentSection);
    } catch (error) {
        console.warn("Could not save previous Admin section:", error);
    }
}
if (["site-settings", "staff-management", "audit-log", "verification-templates", "service-images", "category-images", "service-names", "super-admin-wallet"].includes(sectionName) && String(currentProfile?.role || "").toLowerCase() !== "super_admin") {
  showNotice("Only the Super Admin can access this section.", "error");
  return;
}
const sections = document.querySelectorAll(
".admin-section"
);

sections.forEach(section => {
section.classList.remove("active");
});

const target = $("section-" + sectionName);
if (!target) return;

try {
sessionStorage.setItem("eis_admin_current_section", sectionName);
} catch (error) {
console.warn("Could not save current admin section:", error);
}

// Keep the selected Admin section in the URL as a durable route. This survives
// browser viewport-mode reloads (for example Android Chrome's Desktop site toggle).
try {
const routeUrl = new URL(window.location.href);
routeUrl.hash = "admin/" + sectionName;
window.history.replaceState(
    { ...(window.history.state || {}), eisAdminSection: sectionName },
    "",
    routeUrl
);
} catch (error) {
console.warn("Could not update Admin route:", error);
}

target.classList.add("active");

if (sectionName === "applications") markApplicationsAsSeen();
if (sectionName === "payments") loadPayments();
if (sectionName === "verification-reconciliation") loadVerificationReconciliation();
if (sectionName === "reports") loadReports();
if (sectionName === "customers") loadCustomers();
if (sectionName === "staff-management") loadManagedAdmins();
if (sectionName === "verification-templates") loadVerificationTemplateEditor();
if (sectionName === "service-images") loadServiceImageManager();
if (sectionName === "category-images") loadCategoryImageManager();
if (sectionName === "service-names") loadServiceNameManager();
if (sectionName === "super-admin-wallet") loadSuperAdminWalletPricing();
if (sectionName === "service-availability") loadServiceAvailabilityManager();
if (sectionName === "audit-log") loadAuditLogs();
if (sectionName === "account-security") loadAdminSecuritySession();

document.querySelectorAll(".sidebar-link").forEach(link => {
link.classList.toggle(
"active",
link.dataset.section === sectionName
);
});

const titleMap = {
overview: "Overview",
marketplace: "Marketplace",
applications: "Applications",
payments: "Payments",
reports: "Reports & Analytics",
"verification-reconciliation": "Verification Reconciliation",
customers: "Customers",
"customer-care": "Customer Care",
prices: "Prices Management",
broadcast: "Broadcast Message",
"site-settings": "Site Settings",
"verification-templates": "NIN Slip Templates",
"service-images": "Service Images",
"category-images": "Category Images",
"service-names": "Service Names",
"super-admin-wallet": "Super Admin Wallet",
"service-availability": "Service Availability",
"staff-management": "Staff & Admin Management",
"account-security": "Account security",
"audit-log": "Activity Log"
};

if ($("breadcrumb-current")) {
$("breadcrumb-current").textContent =
titleMap[sectionName] || sectionName;
}

closeSidebar();

/* Reset every possible Admin scroll container when changing sections. */
const resetAdminScroll = () => {
    const content = document.querySelector(".admin-page .admin-content");
    const wrapper = document.querySelector(".admin-page .admin-main-wrapper");
    if (content) content.scrollTop = 0;
    if (wrapper) wrapper.scrollTop = 0;
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
};
resetAdminScroll();
requestAnimationFrame(resetAdminScroll);
}

function setupNavigation() {
document.querySelectorAll("[data-admin-back]").forEach(button => {
    button.addEventListener("click", () => {
        const destination = previousAdminSection || "overview";
        openSection(destination);
    });
});
document.querySelectorAll(".sidebar-link").forEach(button => {
button.addEventListener("click", () => {
openSection(button.dataset.section);
});
});

document.querySelectorAll("[data-open-section]").forEach(button => {
button.addEventListener("click", () => {
openSection(button.dataset.openSection);
});
});
}


function setupAdminNavigationSearch() {
    const input = $("admin-nav-search");
    const empty = $("admin-nav-search-empty");
    if (!input) return;

    const links = [...document.querySelectorAll(".admin-sidebar-nav .sidebar-link")];
    const normalize = value => String(value || "").toLocaleLowerCase().trim();

    const applyFilter = () => {
        const query = normalize(input.value);
        let visible = 0;
        links.forEach(link => {
            const matches = !query || normalize(link.textContent).includes(query);
            link.hidden = !matches;
            if (matches) visible += 1;
        });
        document.querySelectorAll(".admin-sidebar-nav").forEach(group => {
            const hasVisible = [...group.querySelectorAll(".sidebar-link")].some(link => !link.hidden);
            const heading = group.previousElementSibling;
            group.hidden = !hasVisible;
            if (heading?.classList.contains("sidebar-section-title")) heading.hidden = !hasVisible;
        });
        if (empty) empty.hidden = visible > 0 || !query;
    };

    input.addEventListener("input", applyFilter);
    input.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            input.value = "";
            applyFilter();
            input.blur();
        }
        if (event.key === "Enter") {
            const first = links.find(link => !link.hidden);
            if (first) {
                first.click();
                input.value = "";
                applyFilter();
                input.blur();
            }
        }
    });

    document.addEventListener("keydown", event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
            event.preventDefault();
            input.focus();
            input.select();
        }
    });
}

function setupSidebar() {
$("menu-toggle")?.addEventListener("click", openSidebar);
$("close-sidebar")?.addEventListener("click", closeSidebar);
$("admin-overlay")?.addEventListener("click", closeSidebar);

document.addEventListener("keydown", event => {
if (event.key === "Escape") {
closeSidebar();
}
});
}

function openSidebar() {
$("admin-sidebar")?.classList.add("open");
$("admin-overlay")?.classList.add("active");
document.body.style.overflow = "hidden";
}

function closeSidebar() {
$("admin-sidebar")?.classList.remove("open");
$("admin-overlay")?.classList.remove("active");
document.body.style.overflow = "";
}

async function loadAdminSecuritySession() {
    const status = $("security-session-status");
    if (status) status.textContent = "Checking your current session...";

    try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        const session = data?.session;
        if (!session?.user) {
            if (status) status.textContent = "Your session is no longer active. Please sign in again.";
            return;
        }

        currentAdminSession = session;
        const user = session.user;
        const expiry = session.expires_at ? new Date(session.expires_at * 1000) : null;
        $("security-account-email").textContent = user.email || currentProfile?.email || "Unavailable";
        $("security-account-role").textContent = currentProfile?.role || "Administrator";
        $("security-last-signin").textContent = user.last_sign_in_at ? formatDate(user.last_sign_in_at) : "Not available";
        $("security-session-expiry").textContent = expiry && !Number.isNaN(expiry.getTime()) ? formatDate(expiry.toISOString()) : "Managed by Supabase Auth";
        if (status) status.textContent = "This browser has an active authenticated session.";
    } catch (error) {
        console.error("Admin session status error:", error);
        if (status) status.textContent = "We could not retrieve session details. Refresh this section and try again.";
    }
}

async function signOutOtherAdminSessions() {
    const confirmed = window.confirm("Sign out of EIS Digital Services on all other devices and browsers, while keeping this session active?");
    if (!confirmed) return;
    const button = $("security-signout-others");
    const message = $("security-action-message");
    if (button) { button.disabled = true; button.textContent = "Signing out..."; }
    if (message) message.textContent = "";
    try {
        const { error } = await supabase.auth.signOut({ scope: "others" });
        if (error) throw error;
        if (message) message.textContent = "Other sessions have been revoked. This browser remains signed in.";
        await loadAdminSecuritySession();
    } catch (error) {
        console.error("Other admin sessions sign-out error:", error);
        if (message) message.textContent = "We could not end the other sessions. Check your connection and try again.";
    } finally {
        if (button) { button.disabled = false; button.textContent = "Sign out other devices"; }
    }
}

async function signOutAllAdminSessions() {
    const confirmed = window.confirm("This will sign out this account on every device and browser, including this one. Continue?");
    if (!confirmed) return;
    const button = $("security-signout-all");
    if (button) { button.disabled = true; button.textContent = "Signing out..."; }
    try {
        await removeRealtimeSubscriptions();
        const { error } = await supabase.auth.signOut({ scope: "global" });
        if (error) throw error;
        window.location.replace("index.html");
    } catch (error) {
        console.error("All admin sessions sign-out error:", error);
        const message = $("security-action-message");
        if (message) message.textContent = "We could not end all sessions. Check your connection and try again.";
        if (button) { button.disabled = false; button.textContent = "Sign out everywhere"; }
    }
}

async function logoutAdmin() {
const confirmed = window.confirm(
"Are you sure you want to log out?"
);

if (!confirmed) return;

try {
await removeRealtimeSubscriptions();

const { error } = await supabase.auth.signOut({ scope: "local" });

if (error) throw error;

window.location.replace("index.html");

} catch (error) {
console.error("Logout error:", error);
showNotice(
"Unable to log out: " + error.message,
"error"
);
}
}

async function refreshApplications() {
await loadApplications();
showNotice("Applications refreshed.");
}

async function refreshServices() {
await loadServices();
showNotice("Services refreshed.");
}

async function refreshConversations() {
await loadConversations();

if (currentConversation) {
const stillExists = conversationsCache.some(
item => item.id === currentConversation.id
);

if (stillExists) {
await loadChatMessages(currentConversation.id);
}
}

showNotice("Customer conversations refreshed.");
}

async function refreshDashboard() {
const button = $("overview-refresh");
const label = $("overview-refresh-label");

if (button) button.disabled = true;
if (label) label.textContent = "Refreshing...";

try {
const result = await loadAllDashboardData();
if (result?.ok) {
showNotice("Dashboard refreshed successfully.");
} else {
showNotice("Some dashboard data could not be refreshed. Check the affected section and try again.", "error");
}
} finally {
if (button) button.disabled = false;
if (label) label.textContent = "Refresh data";
}
}


function getAuditActionLabel(action) {
const labels = {
administrator_role_changed: "Administrator access changed",
application_status_changed: "Application status updated",
application_deleted: "Application deleted",
payment_status_changed: "Payment status updated",
service_created: "Service created",
service_updated: "Service updated",
service_deleted: "Service deleted",
website_setting_created: "Website setting added",
website_setting_updated: "Website setting updated",
website_setting_deleted: "Website setting removed"
};
return labels[action] || String(action || "Activity").replace(/_/g, " ");
}

function getAuditSummaryText(row) {
const summary = row.summary || {};
const statusChange = (summary.previous_status || "—") + " → " + (summary.new_status || "—");

switch (row.action) {
case "administrator_role_changed":
return "Role: " + (summary.previous_role || "—") + " → " + (summary.new_role || "—");
case "application_status_changed":
return (summary.service || "Application") + " · " + statusChange;
case "application_deleted":
return summary.service || "Application record removed";
case "payment_status_changed":
return (summary.service || "Payment") + " · " + formatCurrency(summary.amount) + " · " + statusChange;
case "service_created":
return (summary.service || "Service") + " · " + formatCurrency(summary.price);
case "service_updated":
return (summary.previous_name || summary.new_name || "Service") +
" · " + formatCurrency(summary.previous_price) + " → " + formatCurrency(summary.new_price);
case "service_deleted":
return (summary.service || "Service") + " · " + formatCurrency(summary.price);
default:
return summary.setting_key ? "Setting: " + summary.setting_key : "Platform configuration changed";
}
}

function renderAuditLogs(rows) {
const container = $("audit-log-list");
if (!container) return;

if (!rows.length) {
showEmpty("audit-log-list", "No activity found for this search.");
return;
}

container.innerHTML = rows.map(row => {
const actor = row.actor_name || (row.actor_role === "system" ? "System" : "Administrator");
const role = String(row.actor_role || "system").replace(/_/g, " ");
const entityId = row.entity_id ? String(row.entity_id).slice(0, 8) : "";
return `
<article class="admin-audit-row">
    <div class="admin-audit-indicator" aria-hidden="true"></div>
    <div class="admin-audit-main">
        <div class="admin-audit-title-line">
            <strong>${escapeHTML(getAuditActionLabel(row.action))}</strong>
            <span class="admin-audit-role">${escapeHTML(role)}</span>
        </div>
        <p>${escapeHTML(getAuditSummaryText(row))}</p>
        <div class="admin-audit-byline">
            <span>By ${escapeHTML(actor)}</span>
            ${row.actor_email ? `<span>${escapeHTML(row.actor_email)}</span>` : ""}
            ${entityId ? `<span>Record ${escapeHTML(entityId)}</span>` : ""}
        </div>
    </div>
    <time datetime="${escapeHTML(row.created_at)}">${escapeHTML(formatDate(row.created_at))}</time>
</article>
`;
}).join("");
}

async function loadAuditLogs() {
if (String(currentProfile?.role || "").toLowerCase() !== "super_admin") {
showNotice("Only the Super Admin can view the activity log.", "error");
return;
}

const requestId = ++auditLoadSequence;
setLoading("audit-log-list", "Loading activity...");
if ($("audit-log-meta")) $("audit-log-meta").textContent = "Loading activity…";

try {
const { data, error } = await supabase.rpc("admin_list_audit_events", {
p_limit: AUDIT_PAGE_SIZE + 1,
p_offset: (auditPage - 1) * AUDIT_PAGE_SIZE,
p_filter: $("audit-filter")?.value || "all",
p_search: $("audit-search")?.value.trim() || null
});
if (error) throw error;
if (requestId !== auditLoadSequence) return;

const results = Array.isArray(data) ? data : [];
auditHasNextPage = results.length > AUDIT_PAGE_SIZE;
const rows = results.slice(0, AUDIT_PAGE_SIZE);
renderAuditLogs(rows);

if ($("audit-log-meta")) {
$("audit-log-meta").textContent = rows.length
? `Showing ${rows.length} activities · Page ${auditPage}`
: "No matching activity";
}
if ($("audit-page-label")) $("audit-page-label").textContent = "Page " + auditPage;
if ($("audit-prev-page")) $("audit-prev-page").disabled = auditPage <= 1;
if ($("audit-next-page")) $("audit-next-page").disabled = !auditHasNextPage;
} catch (error) {
if (requestId !== auditLoadSequence) return;
console.error("Audit log load error:", error);
showError("audit-log-list", error.message || "Unable to load activity.");
if ($("audit-log-meta")) $("audit-log-meta").textContent = "Activity could not be loaded.";
if ($("audit-prev-page")) $("audit-prev-page").disabled = auditPage <= 1;
if ($("audit-next-page")) $("audit-next-page").disabled = true;
}
}

async function loadManagedAdmins() {
  const container = $("managed-admin-list");
  if (!container) return;
  if (String(currentProfile?.role || "").toLowerCase() !== "super_admin") return;
  setLoading("managed-admin-list", "Loading administrator accounts...");
  const { data, error } = await supabase
    .from("profiles")
    .select("id,email,full_name,role,created_at")
    .in("role", ["admin", "super_admin"])
    .order("created_at", { ascending: true });
  if (error) {
    console.error("Administrator list error:", error);
    showError("managed-admin-list", "Administrator accounts could not be loaded. Please refresh and try again.");
    return;
  }
  const admins = data || [];
  if ($("managed-admin-count")) $("managed-admin-count").textContent = `${admins.length} administrator${admins.length === 1 ? "" : "s"}`;
  if (!admins.length) {
    showEmpty("managed-admin-list", "No administrator accounts were found.");
    return;
  }
  container.innerHTML = admins.map(account => {
    const isSuper = String(account.role || "").toLowerCase() === "super_admin";
    const isCurrent = account.id === currentProfile?.id;
    const displayName = String(account.full_name || "Name not set");
    const email = String(account.email || "Email unavailable");
    return `
      <article class="admin-staff-row">
        <div class="admin-staff-identity">
          <span class="admin-staff-avatar">${escapeHTML(getInitials(displayName))}</span>
          <div><strong>${escapeHTML(displayName)}</strong><span>${escapeHTML(email)}</span></div>
        </div>
        <div class="admin-staff-meta">
          <span class="admin-staff-role ${isSuper ? "super" : ""}">${isSuper ? "Super Admin" : "Admin"}</span>
          <small>${isCurrent ? "Your account" : `Added ${escapeHTML(formatShortDate(account.created_at))}`}</small>
        </div>
        ${!isSuper && !isCurrent ? `<button type="button" class="admin-secondary-button danger" data-revoke-admin="${escapeHTML(email)}">Remove access</button>` : ""}
      </article>`;
  }).join("");
}

async function setManagedAdminRole(email, makeAdmin, button) {
  if (String(currentProfile?.role || "").toLowerCase() !== "super_admin") {
    showNotice("Only the Super Admin can manage administrator accounts.", "error");
    return;
  }
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!normalizedEmail || normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    showNotice("Enter a valid registered email address.", "error");
    return;
  }
  if (normalizedEmail === String(currentProfile?.email || "").trim().toLowerCase()) {
    showNotice("You cannot change your own administrator role.", "error");
    return;
  }
  const action = makeAdmin ? "grant Admin access to " + normalizedEmail : "remove Admin access from " + normalizedEmail;
  if (!window.confirm("Are you sure you want to " + action + "?")) return;
  if (button) { button.disabled = true; button.textContent = "Processing..."; }
  try {
    const { error } = await supabase.rpc("super_admin_set_admin_by_email", {
      p_email: normalizedEmail,
      p_make_admin: makeAdmin
    });
    if (error) throw error;
    showNotice(makeAdmin ? "Admin access successfully granted." : "Admin access successfully removed.");
    if ($("admin-manage-email")) $("admin-manage-email").value = "";
    await loadManagedAdmins();
  } catch (error) {
    console.error("Super Admin role update error:", error);
    showNotice(error.message || "Unable to update administrator access.", "error");
  } finally {
    if (button) { button.disabled = false; button.textContent = "Grant Admin Access"; }
  }
}


function formatMaintenanceDate(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("en-NG", {
        day: "numeric", month: "short", year: "numeric",
        hour: "numeric", minute: "2-digit", hour12: true
    }).replace(/\b(am|pm)\b/i, part => part.toUpperCase());
}

function toLocalDateTimeInput(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
        .toISOString().slice(0, 16);
}

function renderMaintenanceModeStatus(row) {
    const badge = $("maintenance-mode-badge");
    const enable = $("maintenance-mode-enable");
    const disable = $("maintenance-mode-disable");
    const updated = $("maintenance-mode-updated");
    const message = $("maintenance-mode-message");
    const returnAt = $("maintenance-mode-return");
    if (!badge || !row) return;

    const active = row.maintenance_enabled === true;
    badge.dataset.state = active ? "maintenance" : "live";
    badge.textContent = active ? "Maintenance active" : "Website live";
    if (enable) enable.disabled = active;
    if (disable) disable.disabled = !active;

    if (message && document.activeElement !== message) {
        message.value = row.maintenance_message || "";
    }
    if (returnAt && document.activeElement !== returnAt) {
        returnAt.value = toLocalDateTimeInput(row.expected_return_at);
    }

    if (updated) {
        const stamp = row.updated_at ? formatMaintenanceDate(row.updated_at) : "";
        updated.textContent = active
            ? "Customer access is paused. " + (stamp ? "Last changed " + stamp + "." : "")
            : "Customers can use the website normally. " + (stamp ? "Last changed " + stamp + "." : "");
    }
}

async function loadMaintenanceMode() {
    const status = $("maintenance-mode-updated");
    try {
        const { data, error } = await supabase
            .from("site_runtime_status")
            .select("maintenance_enabled,maintenance_message,expected_return_at,updated_at")
            .eq("id", true)
            .single();
        if (error) throw error;
        renderMaintenanceModeStatus(data);
    } catch (error) {
        console.error("Maintenance mode status could not be loaded:", error);
        if (status) status.textContent = "Unable to load the current status. Check your connection and refresh this section.";
        const enable = $("maintenance-mode-enable");
        const disable = $("maintenance-mode-disable");
        if (enable) enable.disabled = true;
        if (disable) disable.disabled = true;
    }
}

function setupMaintenanceMode() {
    const form = $("maintenance-mode-form");
    const enable = $("maintenance-mode-enable");
    const disable = $("maintenance-mode-disable");
    if (!form || form.dataset.ready === "true") return;
    form.dataset.ready = "true";

    const changeMode = async (active) => {
        const messageInput = $("maintenance-mode-message");
        const returnInput = $("maintenance-mode-return");
        const message = String(messageInput?.value || "").trim();
        if (!message) {
            showNotice("Enter the message customers should see.", "error");
            messageInput?.focus();
            return;
        }

        const confirmation = active
            ? "Enable maintenance mode now? Customers will no longer be able to open the website or submit new service requests."
            : "Resume the website now? Customers will be able to access the services again.";
        if (!window.confirm(confirmation)) return;

        if (enable) enable.disabled = true;
        if (disable) disable.disabled = true;
        const status = $("maintenance-mode-updated");
        if (status) status.textContent = active ? "Pausing customer access..." : "Restoring customer access...";

        try {
            let expectedReturnAt = null;
            if (returnInput?.value) {
                const parsed = new Date(returnInput.value);
                if (Number.isNaN(parsed.getTime())) throw new Error("Enter a valid expected return time.");
                expectedReturnAt = parsed.toISOString();
            }

            const { data, error } = await supabase
                .from("site_runtime_status")
                .update({
                    maintenance_enabled: active,
                    maintenance_message: message,
                    expected_return_at: expectedReturnAt,
                    updated_at: new Date().toISOString(),
                    updated_by: currentUser.id
                })
                .eq("id", true)
                .select("maintenance_enabled,maintenance_message,expected_return_at,updated_at")
                .single();
            if (error) throw error;

            renderMaintenanceModeStatus(data);
            showNotice(
                active
                    ? "Maintenance mode is active. Customers will now see the maintenance notice."
                    : "The website is live again. Customer access has been restored."
            );
        } catch (error) {
            console.error("Maintenance mode update failed:", error);
            if (status) status.textContent = "The website status was not changed. " + (error.message || "Please try again.");
            showNotice(error.message || "Unable to update maintenance mode.", "error");
            await loadMaintenanceMode();
        }
    };

    enable?.addEventListener("click", () => changeMode(true));
    disable?.addEventListener("click", () => changeMode(false));
    form.addEventListener("submit", event => event.preventDefault());
    loadMaintenanceMode();
}

async function loadGoogleFormSettings(){const input=$("site-google-form-url"),status=$("site-google-form-status");if(!input||!status)return;try{const{data,error}=await supabase.from("site_settings").select("setting_value").eq("setting_key","google_form_url").maybeSingle();if(error)throw error;const v=typeof data?.setting_value==="string"?data.setting_value:data?.setting_value?.url||"";input.value=v;status.textContent=v?"Google Form link saved.":"No Google Form connected."}catch(e){console.error(e);status.textContent="Could not load the saved Google Form link."}}
function setupGoogleFormSettings(){const form=$("site-google-form-settings"),input=$("site-google-form-url"),status=$("site-google-form-status"),save=$("site-google-form-save"),clear=$("site-google-form-clear");if(!form||form.dataset.ready==="true")return;form.dataset.ready="true";form.addEventListener("submit",async e=>{e.preventDefault();const value=input.value.trim();let u;try{u=new URL(value)}catch{showNotice("Enter a valid Google Form link.","error");return}if(u.hostname!=="docs.google.com"||!u.pathname.includes("/forms/")){showNotice("Use a Google Form link from docs.google.com.","error");return}save.disabled=true;save.textContent="Saving...";try{const{error}=await supabase.from("site_settings").upsert({setting_key:"google_form_url",setting_value:{url:value},updated_at:new Date().toISOString(),updated_by:currentUser.id},{onConflict:"setting_key"});if(error)throw error;status.textContent="Google Form link saved.";showNotice("Google Form link saved successfully.")}catch(err){showNotice("Could not save Google Form link: "+err.message,"error")}finally{save.disabled=false;save.textContent="Save"}});clear?.addEventListener("click",async()=>{if(!confirm("Remove the connected Google Form link?"))return;clear.disabled=true;try{const{error}=await supabase.from("site_settings").delete().eq("setting_key","google_form_url");if(error)throw error;input.value="";status.textContent="No Google Form connected.";showNotice("Google Form link removed.")}catch(e){showNotice("Could not remove the Google Form link: "+e.message,"error")}finally{clear.disabled=false}});loadGoogleFormSettings()}
async function sendApplicationToGoogleForm(appId,button){const original=button.innerHTML;button.disabled=true;button.innerHTML='<span class="admin-send-copy"><strong>Sending...</strong><small>Please wait</small></span>';try{const{data,error}=await supabase.functions.invoke("google-form-transfer",{body:{application_id:appId}});if(error)throw error;if(!data?.success)throw new Error(data?.error||"Transfer failed.");showNotice("Application sent successfully. Reference: "+data.reference);button.innerHTML='<span class="admin-send-copy"><strong>Sent</strong><small>to Google Forms</small></span>';button.classList.add("is-sent")}catch(e){console.error(e);showNotice(e.message||"Google Form transfer failed.","error");button.innerHTML=original;button.disabled=false}}

function setupEventListeners() {
$("admin-manage-form")?.addEventListener("submit", event => {
  event.preventDefault();
  setManagedAdminRole($("admin-manage-email")?.value || "", true, $("admin-manage-submit"));
});
$("refresh-managed-admins")?.addEventListener("click", loadManagedAdmins);
$("security-signout-others")?.addEventListener("click", signOutOtherAdminSessions);
$("security-signout-all")?.addEventListener("click", signOutAllAdminSessions);
$("refresh-audit-logs")?.addEventListener("click", loadAuditLogs);
$("search-audit-logs")?.addEventListener("click", () => { auditPage = 1; loadAuditLogs(); });
$("audit-search")?.addEventListener("keydown", event => {
if (event.key === "Enter") { event.preventDefault(); auditPage = 1; loadAuditLogs(); }
});
$("audit-filter")?.addEventListener("change", () => { auditPage = 1; loadAuditLogs(); });
$("audit-prev-page")?.addEventListener("click", () => {
if (auditPage > 1) { auditPage -= 1; loadAuditLogs(); }
});
$("audit-next-page")?.addEventListener("click", () => {
if (auditHasNextPage) { auditPage += 1; loadAuditLogs(); }
});
document.addEventListener("click", event => {
  const revokeButton = event.target.closest("[data-revoke-admin]");
  if (!revokeButton) return;
  setManagedAdminRole(revokeButton.dataset.revokeAdmin || "", false, revokeButton);
});

$("nav-logout")?.addEventListener(
"click",
logoutAdmin
);

$("admin-top-logout")?.addEventListener(
"click",
logoutAdmin
);

$("sidebar-logout")?.addEventListener(
"click",
logoutAdmin
);

$("topbar-chat")?.addEventListener("click", () => {
openSection("customer-care");
});

$("overview-refresh")?.addEventListener(
"click",
refreshDashboard
);

$("refresh-applications")?.addEventListener(
"click",
refreshApplications
);
$("refresh-payments")?.addEventListener("click", refreshPayments);
$("refresh-reports")?.addEventListener("click", loadReports);
$("export-reports-csv")?.addEventListener("click", exportReportsCsv);
$("sa-demo-deposit-form")?.addEventListener("submit", submitSuperAdminDemoDeposit);
$("sa-demo-reduce-form")?.addEventListener("submit", (event) => { event.preventDefault(); reduceSuperAdminDemoBalance(); });
$("sa-demo-clear-balance")?.addEventListener("click", clearSuperAdminDemoBalance);
$("sa-wallet-refresh")?.addEventListener("click", loadSuperAdminWalletPricing);
$("sa-wallet-history-refresh")?.addEventListener("click", loadSuperAdminWalletPricing);

$("report-date-range")?.addEventListener("change", loadReports);
$("refresh-customers")?.addEventListener("click", refreshCustomers);
$("search-customers")?.addEventListener("click", () => { customersPage = 1; loadCustomers(); });
$("export-customers-csv")?.addEventListener("click", exportCustomersCSV);
["customer-sort", "customer-date-from", "customer-date-to"].forEach(id => {
$(id)?.addEventListener("change", () => { customersPage = 1; loadCustomers(); });
});
$("customer-search")?.addEventListener("keydown", event => {
if (event.key === "Enter") { event.preventDefault(); customersPage = 1; loadCustomers(); }
});
$("customers-prev-page")?.addEventListener("click", () => { customersPage = Math.max(1, customersPage - 1); loadCustomers(); });
$("customers-next-page")?.addEventListener("click", () => { customersPage += 1; loadCustomers(); });

$("search-payment-reference")?.addEventListener("click", () => { paymentsPage = 1; loadPayments(); });
$("payment-reference-search")?.addEventListener("keydown", event => {
if (event.key === "Enter") { event.preventDefault(); paymentsPage = 1; loadPayments(); }
});
["payment-status-filter", "payment-service-filter", "payment-date-from", "payment-date-to"].forEach(id => {
$(id)?.addEventListener("change", () => { paymentsPage = 1; loadPayments(); });
});
$("export-payments-csv")?.addEventListener("click", exportPaymentsCSV);
$("payments-prev-page")?.addEventListener("click", () => { paymentsPage = Math.max(1, paymentsPage - 1); loadPayments(); });
$("payments-next-page")?.addEventListener("click", () => { paymentsPage += 1; loadPayments(); });

$("application-service-tabs")?.addEventListener("click", event => {
const button = event.target.closest("[data-application-service-tab]");
if (!button) return;
const selectedService = button.dataset.applicationServiceTab || "";
markServiceApplicationsAsSeen(selectedService);
markServiceMessagesAsSeen(selectedService);
const filter = $("application-service-filter");
if (!filter) return;
filter.value = selectedService;
applicationsPage = 1;
$("application-service-title").textContent = selectedService + " Applications";
$("application-services-home").hidden = true;
$("application-service-detail").hidden = false;
try { sessionStorage.setItem("eis_admin_application_service", selectedService); } catch (_) {}
renderApplications();
window.scrollTo({ top: 0, behavior: "smooth" });
});
$("application-service-back")?.addEventListener("click", () => {
    // Clear the first-paint refresh override as well as the saved nested route.
    // Its !important CSS can otherwise keep the detail view open after Back.
    document.documentElement.removeAttribute("data-admin-restore-service");
    $("application-service-detail").hidden = true;
    $("application-services-home").hidden = false;
    try { sessionStorage.removeItem("eis_admin_application_service"); } catch (_) {}
    window.scrollTo({ top: 0, behavior: "smooth" });
});
["application-reference-search", "application-status-filter", "application-service-filter", "application-date-from", "application-date-to"].forEach(id => {
$(id)?.addEventListener(id === "application-reference-search" ? "input" : "change", () => {
applicationsPage = 1;
renderApplications();
});
});
$("applications-prev-page")?.addEventListener("click", () => { applicationsPage = Math.max(1, applicationsPage - 1); renderApplications(); });
$("applications-next-page")?.addEventListener("click", () => { applicationsPage += 1; renderApplications(); });
$("application-reference-search")?.addEventListener("keydown", event => {
if (event.key === "Enter") {
event.preventDefault();
applyApplicationFilters();
}
});
$("search-application-reference")?.addEventListener("click", applyApplicationFilters);
$("export-applications-csv")?.addEventListener("click", exportApplicationsCSV);

$("refresh-services")?.addEventListener(
"click",
refreshServices
);
$("refresh-service-names")?.addEventListener("click", loadServiceNameManager);
$("refresh-service-availability")?.addEventListener("click", loadServiceAvailabilityManager);
$("service-availability-list")?.addEventListener("click", event => {
  const button = event.target.closest("[data-service-availability-id]");
  if (button) toggleServiceAvailability(button);
});
document.querySelectorAll("[data-service-name-group]").forEach(button=>button.addEventListener("click",()=>selectServiceNameGroup(button.dataset.serviceNameGroup)));
$("service-names-close")?.addEventListener("click",closeServiceNameGroup);
$("save-service-names")?.addEventListener("click", saveServiceNameManager);

// Marketplace product refresh is handled by js/marketplace-admin.js.

$("refresh-conversations")?.addEventListener(
"click",
refreshConversations
);
$("chat-inbox-search")?.addEventListener("input", renderConversations);
$("chat-inbox-filter")?.addEventListener("change", renderConversations);
$("chat-inbox-sort")?.addEventListener("change", renderConversations);
$("export-chat-transcript")?.addEventListener("click", exportCurrentChatTranscript);
document.getElementById("admin-chat-back")?.addEventListener("click", () => {
    document.querySelector("#section-customer-care .admin-chat-layout")?.classList.remove("has-active-conversation");
    try { sessionStorage.removeItem("eis_admin_current_conversation"); } catch (_) {}
    currentConversation = null;
    currentChatMessages = [];
});
$("admin-chat-input")?.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        $("admin-chat-form")?.requestSubmit();
    }
});
$("add-service-form")?.addEventListener(
"submit",
addService
);

$("broadcast-form")?.addEventListener(
"submit",
sendBroadcast
);

$("admin-chat-form")?.addEventListener(
"submit",
sendChatMessage
);

// Application status is saved only when the Save Status button is pressed.

document.addEventListener("click", event => {
const customerToggle = event.target.closest("[data-toggle-customer]");
if (customerToggle) {
const expanded = customerToggle.getAttribute("aria-expanded") === "true";
customerToggle.setAttribute("aria-expanded", String(!expanded));
const details = document.getElementById(customerToggle.getAttribute("aria-controls"));
if (details) details.hidden = expanded;
return;
}
const customerActivityButton = event.target.closest("[data-view-customer-activity]");
if (customerActivityButton) {
event.preventDefault();
const panel = document.getElementById(customerActivityButton.getAttribute("aria-controls"));
if (customerActivityButton.dataset.loaded === "true") {
const expanded = customerActivityButton.getAttribute("aria-expanded") === "true";
if (panel) panel.hidden = expanded;
customerActivityButton.setAttribute("aria-expanded", String(!expanded));
customerActivityButton.textContent = expanded ? "View account activity" : "Hide account activity";
} else if (!customerActivityButton.disabled) {
loadCustomerActivity(customerActivityButton.dataset.viewCustomerActivity, panel, customerActivityButton);
}
return;
}
const customerCopyEmail = event.target.closest("[data-copy-customer-email]");
if (customerCopyEmail) {
event.preventDefault();
copyTextToClipboard(customerCopyEmail.dataset.copyCustomerEmail || "", customerCopyEmail);
return;
}
const customerCopyPhone = event.target.closest("[data-copy-customer-phone]");
if (customerCopyPhone) {
event.preventDefault();
copyTextToClipboard(customerCopyPhone.dataset.copyCustomerPhone || "", customerCopyPhone);
return;
}
const paymentToggle = event.target.closest("[data-toggle-payment]");
if (paymentToggle) {
const expanded = paymentToggle.getAttribute("aria-expanded") === "true";
paymentToggle.setAttribute("aria-expanded", String(!expanded));
const details = document.getElementById(paymentToggle.getAttribute("aria-controls"));
if (details) details.hidden = expanded;
paymentToggle.textContent = expanded ? "View details" : "Hide details";
return;
}
const paymentCopyButton = event.target.closest("[data-copy-payment-ref]");
if (paymentCopyButton) {
event.preventDefault();
copyTextToClipboard(paymentCopyButton.dataset.copyPaymentRef || "", paymentCopyButton);
return;
}
const applicationToggle = event.target.closest("[data-toggle-application]");
if (applicationToggle) {
const expanded = applicationToggle.getAttribute("aria-expanded") === "true";
applicationToggle.setAttribute("aria-expanded", String(!expanded));
const details = document.getElementById(applicationToggle.getAttribute("aria-controls"));
if (details) details.hidden = expanded;
return;
}
const copyFieldButton = event.target.closest("[data-copy-value]");
if (copyFieldButton) {
event.preventDefault();
copyTextToClipboard(
copyFieldButton.dataset.copyValue || "",
copyFieldButton
);
return;
}
const copyAllButton = event.target.closest("[data-copy-application]");
if (copyAllButton) {
event.preventDefault();
copyTextToClipboard(
getApplicationCopyText(copyAllButton.dataset.copyApplication),
copyAllButton
);
return;
}
const sendApplicationButton = event.target.closest("[data-send-application]");
if (sendApplicationButton) {
event.preventDefault();
sendApplicationToGoogleForm(sendApplicationButton.dataset.sendApplication, sendApplicationButton);
return;
}
const saveStatusButton = event.target.closest("[data-save-app-status]");
if (saveStatusButton) {
const appId = saveStatusButton.dataset.saveAppStatus;
const select = [...document.querySelectorAll("[data-app-status]")].find(item => item.dataset.appStatus === appId);
if (select) updateApplicationStatus(appId, select.value, saveStatusButton);
return;
}
const editButton = event.target.closest(
"[data-edit-service]"
);

if (editButton) {
editService(editButton.dataset.editService);
return;
}

const deleteButton = event.target.closest(
"[data-delete-service]"
);

if (deleteButton) {
deleteService(deleteButton.dataset.deleteService);
return;
}

const conversationButton = event.target.closest(
"[data-conversation-id]"
);

if (conversationButton) {
openConversation(
conversationButton.dataset.conversationId
);
}
});
}

function scheduleCustomerCareRefresh({ conversationId = null, refreshInbox = true } = {}) {
    if (refreshInbox) {
        clearTimeout(conversationReloadTimer);
        conversationReloadTimer = setTimeout(() => loadConversations({ showLoading: false }), 180);
    }
    if (conversationId) {
        clearTimeout(chatMessagesReloadTimer);
        chatMessagesReloadTimer = setTimeout(() => {
            if (currentConversation?.id === conversationId) loadChatMessages(conversationId, { showLoading: false });
        }, 120);
    }
}

function setupRealtime() {
const applicationsChannel = supabase
.channel("admin-applications-live")
.on(
"postgres_changes",
{
event: "*",
schema: "public",
table: "applications"
},
() => {
loadApplications();
}
)
.subscribe();

realtimeChannels.push(applicationsChannel);

const verificationRequestsChannel = supabase
 .channel("admin-verification-requests-live")
 .on("postgres_changes", { event: "*", schema: "public", table: "wallet_verification_requests" }, () => {
    loadOverviewAttention();
    if ($("section-partnership")?.classList.contains("active")) loadArewaVerificationQueue();
 })
 .subscribe();
realtimeChannels.push(verificationRequestsChannel);

const paymentsChannel = supabase
.channel("admin-payments-live")
.on(
"postgres_changes",
{
event: "*",
schema: "public",
table: "payments"
},
() => {
if ($("section-payments")?.classList.contains("active")) loadPayments();
}
)
.subscribe();

realtimeChannels.push(paymentsChannel);

const servicesChannel = supabase
.channel("admin-services-live")
.on(
"postgres_changes",
{
event: "*",
schema: "public",
table: "services"
},
() => {
loadServices();
}
)
.subscribe();

realtimeChannels.push(servicesChannel);

const conversationsChannel = supabase
.channel("admin-conversations-live")
.on(
"postgres_changes",
{
event: "*",
schema: "public",
table: "chat_conversations"
},
() => {
scheduleCustomerCareRefresh();
refreshServiceUnreadCounts();
}
)
.subscribe();

realtimeChannels.push(conversationsChannel);

const messagesChannel = supabase
.channel("admin-messages-live")
.on(
"postgres_changes",
{
event: "INSERT",
schema: "public",
table: "chat_messages"
},
payload => {
const changedConversationId = payload.new?.conversation_id || null;
if (changedConversationId && currentConversation?.id === changedConversationId) {
    scheduleCustomerCareRefresh({ conversationId: changedConversationId, refreshInbox: false });
}
scheduleCustomerCareRefresh({ refreshInbox: true });
refreshServiceUnreadCounts();
}
)
.subscribe();

realtimeChannels.push(messagesChannel);
}

async function removeRealtimeSubscriptions() {
clearTimeout(conversationReloadTimer);
clearTimeout(chatMessagesReloadTimer);
conversationReloadTimer = null;
chatMessagesReloadTimer = null;
for (const channel of realtimeChannels) {
try {
await supabase.removeChannel(channel);
} catch (error) {
console.warn(
"Realtime cleanup error:",
error
);
}
}

realtimeChannels = [];
}

supabase.auth.onAuthStateChange((event, session) => {
if (event === "SIGNED_OUT") {
currentUser = null;
currentProfile = null;
removeRealtimeSubscriptions();
}
});

window.EISAdmin = {
refreshDashboard,
refreshApplications,
refreshPayments,
refreshServices,
refreshConversations,
openSection,
logout: logoutAdmin,

getCurrentUser() {
return currentUser;
},

getCurrentProfile() {
return currentProfile;
},

getApplications() {
return [...applicationsCache];
},

getServices() {
return [...servicesCache];
},

getConversations() {
return [...conversationsCache];
}
};

try {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
} catch (_) {}

/* Avoid restoring a deep scroll offset beneath the sticky shared header. */
window.scrollTo({ top: 0, left: 0, behavior: "auto" });

initializeAdmin();
