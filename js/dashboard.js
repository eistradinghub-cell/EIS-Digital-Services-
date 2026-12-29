import { supabase } from "./supabase.js";
import { initializeCustomerPinLock } from "./customer-pin-lock.js?v=17";

/* =========================================
   EIS DIGITAL SERVICES
   CUSTOMER DASHBOARD
   PAYSTACK + SUPABASE RPC INTEGRATION
========================================= */

let currentUser = null;
let walletBalanceVisible = true;
let walletBalanceValue = null;
let currentProfile = null;
let currentCustomerName = "";
let selectedService = null;
let pendingApplicationDraft = null;
let servicesCache = [];
let serviceDisplayNames = {};
let notificationsCache = [];
let notificationsLoaded = false;
let currentPaymentReference = null;
let paymentBusy = false;
let applicationModeActive = false;
let paidCardSubmitStarted = false;

const $ = id => document.getElementById(id);
function getCustomerServiceName(service){return String(serviceDisplayNames[String(service?.id??"")]||service?.name||"Service").trim();}

const CUSTOMER_SERVICE_CATEGORIES = {
    android: {
        title: "Android BVN User",
        description: "Choose a Kegow or Parkway BVN user service.",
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
    },
    cac: {
        title: "CAC Verification",
        description: "Verify registered companies and business names with CAC.",
        matches: name => isCacVerificationService(name)
    }

};
let customerCategoryDefaultLogoMarkup = null;
async function loadCustomerCategoryImages(){
    const cards=[...document.querySelectorAll(".customer-category-card[data-category-image-key]")];
    if(!cards.length)return;
    if(!customerCategoryDefaultLogoMarkup){
        customerCategoryDefaultLogoMarkup=new Map();
        cards.forEach(card=>{
            const wrap=card.querySelector(".customer-category-card-logo-wrap");
            if(wrap)customerCategoryDefaultLogoMarkup.set(card.dataset.categoryImageKey,{html:wrap.innerHTML,className:wrap.className});
        });
    }
    try{
        const {data,error}=await supabase.from("site_settings").select("setting_value").eq("setting_key","category_card_images").maybeSingle();
        if(error)throw error;
        let settings=data?.setting_value;
        if(typeof settings==="string"){try{settings=JSON.parse(settings)}catch{settings={}}}
        if(!settings||typeof settings!=="object"||Array.isArray(settings))return;
        cards.forEach(card=>{
            const key=card.dataset.categoryImageKey;
            const saved=settings[key];
            const wrap=card.querySelector(".customer-category-card-logo-wrap");
            const fallback=customerCategoryDefaultLogoMarkup.get(key);
            if(!wrap||!fallback)return;
            if(!saved?.url){
                wrap.className=fallback.className;
                wrap.innerHTML=fallback.html;
                return;
            }
            wrap.classList.remove("tin-category-logo-wrap");
            const img=document.createElement("img");
            img.className="customer-category-card-logo";
            img.src=saved.url;
            img.alt=card.querySelector(".customer-category-card-title")?.textContent.trim()+" logo";
            img.loading="lazy";
            img.decoding="async";
            img.addEventListener("error",()=>{
                wrap.className=fallback.className;
                wrap.innerHTML=fallback.html;
            },{once:true});
            wrap.replaceChildren(img);
        });
    }catch(error){
        console.warn("Could not load custom customer category images; default logos remain active.",error);
    }
}
let activeServiceCategory = null;
let verificationPageOverlay = null;
let verificationHistoryFrame = null;
let activeVerificationPageType = null;
const verificationPageFrames = {};

function preloadVerificationPages() {
    if (verificationPageOverlay) return;

    const overlay = document.createElement("section");
    overlay.id = "eis-verification-spa-overlay";
    overlay.setAttribute("aria-label", "Identity verification");
    overlay.hidden = true;
    overlay.style.cssText = [
        "position:fixed",
        "inset:0",
        "z-index:3000",
        "width:100%",
        "height:100dvh",
        "background:#f5f7f7",
        "overflow:hidden"
    ].join(";");

    const overlayStyle = document.createElement("style");
    overlayStyle.id = "eis-verification-spa-style";
    overlayStyle.textContent = [
        "#eis-verification-spa-overlay[hidden]{display:none!important}",
        "#eis-verification-spa-overlay iframe{display:none;width:100%;height:100%;height:100dvh;border:0;background:#f5f7f7}",
        "#eis-verification-spa-overlay iframe.is-active{display:block}",
        "html.eis-verification-spa-active,body.eis-verification-spa-active{overflow:hidden!important;height:100%!important;overscroll-behavior:none!important}"
    ].join("\n");
    document.head.appendChild(overlayStyle);

    ["bvn", "nin", "cac", "tin"].forEach(type => {
        const frame = document.createElement("iframe");
        frame.title = type === "bvn" ? "BVN Verifications" : type === "cac" ? "CAC Verification" : type === "tin" ? "TIN Verification" : "NIN Verifications";
        frame.loading = "eager";
        frame.src = "verification.html?type=" + type + "&embedded=1&ipe_pdf_template=20261225-7";
        frame.setAttribute("allow", "clipboard-read; clipboard-write");
        frame.addEventListener("load", () => {
            try {
                const frameDocument = frame.contentDocument;
                if (frameDocument && !frameDocument.getElementById("eis-embedded-refresh-gesture")) {
                    const refreshStyle = frameDocument.createElement("style");
                    refreshStyle.id = "eis-embedded-refresh-gesture";
                    refreshStyle.textContent = "html,body{overscroll-behavior-y:auto!important;touch-action:pan-y pinch-zoom!important}";
                    frameDocument.head?.appendChild(refreshStyle);
                }
                if (!frameDocument || frameDocument.__eisBackNavigationReady) return;
                frameDocument.__eisBackNavigationReady = true;
                frameDocument.addEventListener("click", event => {
                    const historyLink = event.target.closest("a.requests-access-link");
                    if (historyLink) {
                        event.preventDefault();
                        event.stopPropagation();
                        const requestedUrl = new URL(historyLink.href, frame.contentWindow.location.href);
                        const requestedType = ["bvn", "nin", "cac", "tin"].includes(requestedUrl.searchParams.get("type"))
                            ? requestedUrl.searchParams.get("type")
                            : type;
                        activeVerificationPageType = requestedType;
                        openVerificationHistoryPage(requestedUrl.href, requestedType);
                        return;
                    }

                    const link = event.target.closest("a.customer-category-back, a.brand[href]");
                    if (!link) return;
                    const href = link.getAttribute("href") || "";
                    if (!link.classList.contains("customer-category-back") && !/dashboard\.html(?:$|[?#])/.test(href)) return;

                    event.preventDefault();
                    event.stopPropagation();
                    try {
                        const dashboard = window.EISDashboard;
                        if (typeof dashboard?.closeVerificationPage === "function") {
                            dashboard.closeVerificationPage();
                            return;
                        }
                    } catch (error) {
                        console.warn("Dashboard Back action is not ready; using direct navigation.", error);
                    }
                    window.location.assign(new URL("dashboard.html", window.location.href).href);
                });
            } catch (error) {
                console.warn("Verification page navigation could not be connected to the dashboard.", error);
            }
        });
        verificationPageFrames[type] = frame;
        overlay.appendChild(frame);
    });

    document.body.appendChild(overlay);
    verificationPageOverlay = overlay;

    // History lives in its own iframe. The original verification iframe remains
    // mounted and untouched, so returning from History never reruns its startup work.
    const historyFrame = document.createElement("iframe");
    historyFrame.id = "eis-verification-history-frame";
    historyFrame.title = "Verification history";
    historyFrame.loading = "eager";
    historyFrame.setAttribute("allow", "clipboard-read; clipboard-write");
    historyFrame.addEventListener("load", () => {
        const loadedUrl = historyFrame.dataset.loadedUrl || historyFrame.src;
        historyFrame.dataset.readyUrl = loadedUrl;
        if (historyFrame.dataset.pendingUrl === loadedUrl) activateVerificationHistoryFrame(loadedUrl);
        try {
            const historyDocument = historyFrame.contentDocument;
            if (!historyDocument || historyDocument.__eisHistoryBackReady) return;
            historyDocument.__eisHistoryBackReady = true;
            historyDocument.addEventListener("click", event => {
                const backLink = event.target.closest("a.customer-category-back");
                if (backLink) {
                    event.preventDefault();
                    event.stopPropagation();
                    closeVerificationHistoryPage();
                    return;
                }
                const brandLink = event.target.closest("a.brand[href]");
                if (brandLink && /dashboard\.html(?:$|[?#])/.test(brandLink.getAttribute("href") || "")) {
                    event.preventDefault();
                    event.stopPropagation();
                    closeVerificationPage();
                }
            });
        } catch (error) {
            console.warn("Verification history navigation could not be connected.", error);
        }
    });
    overlay.appendChild(historyFrame);
    verificationHistoryFrame = historyFrame;
}

function activateVerificationHistoryFrame(targetUrl) {
    if (!verificationHistoryFrame || verificationHistoryFrame.dataset.readyUrl !== targetUrl) return false;
    Object.values(verificationPageFrames).forEach(frame => frame.classList.remove("is-active"));
    verificationHistoryFrame.classList.add("is-active");
    verificationHistoryFrame.dataset.pendingUrl = "";
    return true;
}

function preloadVerificationHistoryForType(type) {
    if (!verificationHistoryFrame || !["bvn","nin","cac","tin"].includes(type)) return;
    const targetUrl = new URL("verification-history.html?type=" + encodeURIComponent(type) + "&ipe_pdf_template=20261225-7", window.location.href).href;
    if (verificationHistoryFrame.dataset.loadedUrl !== targetUrl) {
        verificationHistoryFrame.dataset.loadedUrl = targetUrl;
        verificationHistoryFrame.dataset.readyUrl = "";
        verificationHistoryFrame.src = targetUrl;
    }
}

function openVerificationHistoryPage(url, type) {
    if (!verificationPageOverlay || !verificationHistoryFrame) return;
    activeVerificationPageType = type;
    const nextUrl = new URL(url, window.location.href);
    nextUrl.searchParams.set("ipe_pdf_template", "20261225-7");
    const targetUrl = nextUrl.href;
    if (verificationHistoryFrame.dataset.loadedUrl !== targetUrl) {
        verificationHistoryFrame.dataset.loadedUrl = targetUrl;
        verificationHistoryFrame.dataset.readyUrl = "";
        verificationHistoryFrame.src = targetUrl;
    }
    verificationHistoryFrame.dataset.pendingUrl = targetUrl;
    activateVerificationHistoryFrame(targetUrl);
}

function closeVerificationHistoryPage() {
    if (verificationHistoryFrame) verificationHistoryFrame.classList.remove("is-active");
    const type = activeVerificationPageType;
    const verificationFrame = verificationPageFrames[type];
    if (verificationFrame) verificationFrame.classList.add("is-active");
}

function openVerificationPage(type, updateHistory = true) {
    if (!["bvn", "nin", "cac", "tin"].includes(type)) return;
    rememberCustomerRoute({ verificationType: type });
    preloadVerificationPages();

    if (updateHistory) {
        const nextUrl = new URL(window.location.href);
        nextUrl.hash = "verification/" + type;
        window.history.pushState({ customerRoute: "verification", verificationType: type }, "", nextUrl);
    }

    document.documentElement.classList.remove("eis-restoring-customer-page");
    document.body.classList.remove(
        "customer-category-home-state",
        "customer-category-active",
        "customer-category-full-page",
        "customer-category-android-full-page",
        "wallet-history-active"
    );
    document.documentElement.classList.add("eis-verification-spa-active");
    document.body.classList.add("eis-verification-spa-active");
    if (verificationPageOverlay) verificationPageOverlay.hidden = false;
    activeVerificationPageType = type;
    if (verificationHistoryFrame) {
        verificationHistoryFrame.classList.remove("is-active");
        verificationHistoryFrame.dataset.pendingUrl = "";
        preloadVerificationHistoryForType(type);
    }
    Object.entries(verificationPageFrames).forEach(([frameType, frame]) => {
        frame.classList.toggle("is-active", frameType === type);
    });
    window.scrollTo(0, 0);
}

function closeVerificationPage(updateHistory = true) {
    if (verificationPageOverlay) verificationPageOverlay.hidden = true;
    Object.values(verificationPageFrames).forEach(frame => frame.classList.remove("is-active"));
    if (verificationHistoryFrame) verificationHistoryFrame.classList.remove("is-active");
    document.body.classList.remove("eis-verification-spa-active");
    document.documentElement.classList.remove("eis-verification-spa-active");

    if (updateHistory) {
        const nextUrl = new URL(window.location.href);
        nextUrl.hash = "";
        window.history.replaceState({ customerCategory: null, customerRoute: "home" }, "", nextUrl);
    }
    returnToCustomerCategories(false);
}

const DRAFT_PREFIX = "eis_application_draft_";
const SESSION_DRAFT_PREFIX = "eis_application_session_draft_";
const PAYMENT_PREFIX = "eis_verified_payment_";

const PAYSTACK_INITIALIZE_URL = "/api/paystack/initialize";
const PAYSTACK_VERIFY_URL = "/api/paystack/verify";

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

function setWalletStatus(message, type = "") {
    const status = $("eis-wallet-status");
    if (!status) return;
    status.textContent = message || "";
    status.className = "eis-wallet-status" + (type ? " " + type : "");
}

function renderWalletBalance() {
    const balanceNode = $("eis-wallet-balance");
    const toggle = $("eis-wallet-visibility-toggle");
    const valueNode = balanceNode?.querySelector(".eis-wallet-balance-value");

    if (balanceNode && valueNode) {
        valueNode.textContent = walletBalanceValue ?? "—";
        balanceNode.classList.toggle("is-hidden", !walletBalanceVisible);
        balanceNode.setAttribute(
            "aria-label",
            walletBalanceVisible && walletBalanceValue !== null
                ? "Wallet balance: " + walletBalanceValue
                : "Wallet balance hidden"
        );
    }

    if (toggle) {
        const label = walletBalanceVisible ? "Hide wallet balance" : "Show wallet balance";
        toggle.setAttribute("aria-label", label);
        toggle.setAttribute("title", label);
        toggle.classList.toggle("is-hidden", !walletBalanceVisible);
    }
}

function setupWalletBalanceVisibility() {
    const toggle = $("eis-wallet-visibility-toggle");
    // Privacy-first default: every page load starts masked. A customer may
    // reveal the amount for the current session with the visibility control.
    walletBalanceVisible = false;
    renderWalletBalance();
    toggle?.addEventListener("click", () => {
        walletBalanceVisible = !walletBalanceVisible;
        renderWalletBalance();
        const announcement = $("eis-wallet-visibility-announcement");
        if (announcement) {
            announcement.textContent = walletBalanceVisible
                ? "Wallet balance is visible."
                : "Wallet balance is hidden.";
        }
    });
}

function setWalletTopupMessage(message, type = "") {
    const box = $("eis-wallet-topup-message");
    if (!box) return;
    box.textContent = message || "";
    box.className = "eis-wallet-dialog-message" + (type ? " " + type : "");
}

let walletTopupLogoLoaded = false;
let walletTopupLogoLoading = false;
let walletTransactionsLoaded = false;

async function loadWalletTopupLogo() {
    const logo = $("eis-wallet-site-logo");
    const fallback = $("eis-wallet-brand-fallback");
    if (!logo || walletTopupLogoLoaded || walletTopupLogoLoading) return;
    walletTopupLogoLoading = true;
    try {
        const { data, error } = await supabase
            .from("site_settings")
            .select("setting_value")
            .eq("setting_key", "site_logo")
            .maybeSingle();
        if (error) throw error;
        const logoUrl = data?.setting_value?.url || "";
        if (logoUrl) {
            logo.src = logoUrl;
            logo.hidden = false;
            if (fallback) fallback.hidden = true;
            logo.addEventListener("error", () => {
                logo.hidden = true;
                if (fallback) fallback.hidden = false;
            }, { once: true });
        }
        walletTopupLogoLoaded = true;
    } catch (error) {
        console.warn("Could not load the configured website logo for wallet top-up.", error);
    } finally {
        walletTopupLogoLoading = false;
    }
}

async function getWalletAccessToken() {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data?.session?.access_token) throw new Error("Please sign in again.");
    return data.session.access_token;
}

async function loadWalletBalance() {
    const balanceNode = $("eis-wallet-balance");
    if (!balanceNode || !currentUser) return;
    try {
        const token = await getWalletAccessToken();
        const response = await fetch("/api/wallet/balance", {
            headers: { Authorization: "Bearer " + token },
            cache: "no-store"
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || "Wallet is not available yet.");
        walletBalanceValue = formatCurrency(result.balance);
        // Keep the balance masked only while it is loading; reveal the
        // confirmed wallet amount as soon as the API response succeeds.
        walletBalanceVisible = true;
        renderWalletBalance();
        const addButton = $("eis-wallet-add-button");
        if (addButton) {
            addButton.disabled = !result.topups_enabled;
            addButton.setAttribute("aria-disabled", String(!result.topups_enabled));
            addButton.title = result.topups_enabled ? "Add funds to your wallet" : "Wallet deposits are currently unavailable for this account";
        }
        setWalletStatus(result.topups_enabled
            ? "No Deposit Fee: ₦0"
            : "Your wallet is connected. Deposits are temporarily unavailable.");
    } catch (error) {
        walletBalanceValue = "—";
        renderWalletBalance();
        setWalletStatus(error.message || "Wallet service is temporarily unavailable.", "error");
    }
}

async function loadWalletTransactions() {
    const list = $("eis-wallet-transactions-list");
    if (!list || !currentUser) return;
    if (!walletTransactionsLoaded) list.textContent = "Loading transactions…";
    try {
        const token = await getWalletAccessToken();
        const response = await fetch("/api/wallet/transactions", {
            headers: { Authorization: "Bearer " + token },
            cache: "no-store"
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || "Could not load wallet transactions.");

        const rows = Array.isArray(result.transactions) ? result.transactions : [];
        walletTransactionsLoaded = true;
        list.replaceChildren();
        if (!rows.length) {
            const empty = document.createElement("p");
            empty.className = "eis-wallet-empty";
            empty.textContent = "No wallet transactions yet.";
            list.appendChild(empty);
            return;
        }

        rows.forEach(item => {
            const row = document.createElement("article");
            row.className = "eis-wallet-transaction";
            const details = document.createElement("div");
            details.className = "eis-wallet-transaction-details";
            const title = document.createElement("strong");
            const rawDescription = String(item.description || "").trim();
            const normalizedDescription = rawDescription.toLowerCase().replace(/\s+/g, " ");
            const displayDescription = normalizedDescription.includes("demo wallet deposit")
                ? "Wallet top-up"
                : normalizedDescription.includes("demo wallet balance reduction")
                    ? "Wallet adjustment"
                    : rawDescription || item.entry_type || "Wallet transaction";
            title.textContent = displayDescription;
            const date = document.createElement("time");
            date.dateTime = item.created_at || "";
            date.textContent = item.created_at ? formatDateTime(item.created_at) : "";
            details.append(title, date);

            if (item.verification_status) {
                const status = document.createElement("small");
                status.className = "eis-wallet-transaction-status";
                status.textContent = "Verification: " + String(item.verification_status).replaceAll("_", " ");
                details.appendChild(status);
            }

            const amount = document.createElement("strong");
            const credit = item.direction === "credit";
            amount.className = "eis-wallet-transaction-amount " + (credit ? "credit" : "debit");
            amount.textContent = (credit ? "+" : "−") + formatCurrency(item.amount);
            row.append(details, amount);
            list.appendChild(row);
        });
    } catch (error) {
        if (!walletTransactionsLoaded) list.textContent = error.message || "Could not load wallet transactions.";
    }
}

function formatWalletTopupAmount(input) {
    if (!input) return;
    const raw = input.value;
    const cursor = input.selectionStart ?? raw.length;
    const digitsBeforeCursor = raw.slice(0, cursor).replace(/\D/g, "").length;
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    const formatted = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    input.value = formatted;

    let nextCursor = 0;
    let digitCount = 0;
    while (nextCursor < formatted.length && digitCount < digitsBeforeCursor) {
        if (/\d/.test(formatted[nextCursor])) digitCount++;
        nextCursor++;
    }
    if (digitsBeforeCursor === 0) nextCursor = 0;
    input.setSelectionRange(nextCursor, nextCursor);
}

function setupWallet() {
    setupWalletBalanceVisibility();
    const addButton = $("eis-wallet-add-button");
    const dialog = $("eis-wallet-topup-dialog");
    const form = $("eis-wallet-topup-form");
    const closeButton = $("eis-wallet-topup-close");
    const amountInput = $("eis-wallet-topup-amount");
    const submitButton = $("eis-wallet-topup-submit");

    amountInput?.addEventListener("input", () => formatWalletTopupAmount(amountInput));

    $("eis-wallet-refresh-transactions")?.addEventListener("click", loadWalletTransactions);
    $("eis-wallet-history-button")?.addEventListener("click", () => showWalletHistoryPage(true, true));
    $("eis-wallet-history-back")?.addEventListener("click", () => closeWalletHistoryPage(true));

    addButton?.addEventListener("click", () => {
        setWalletTopupMessage("");
        if (dialog && !dialog.open) dialog.showModal();
        loadWalletTopupLogo();
    });
    closeButton?.addEventListener("click", () => dialog?.close());
    dialog?.addEventListener("click", event => {
        if (event.target === dialog) dialog.close();
    });

    form?.addEventListener("submit", async event => {
        event.preventDefault();
        const amount = Number((amountInput?.value || "").replace(/,/g, ""));
        if (!Number.isSafeInteger(amount) || amount < 100 || amount > 500000) {
            setWalletTopupMessage("Enter an amount between ₦100 and ₦500,000.", "error");
            return;
        }

        if (submitButton) submitButton.disabled = true;
        setWalletTopupMessage("Preparing secure payment…");
        try {
            const token = await getWalletAccessToken();
            const response = await fetch("/api/wallet/topup/initialize", {
                method: "POST",
                headers: {
                    Authorization: "Bearer " + token,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ amount })
            });
            const result = await response.json();
            if (!response.ok || !result.success || !result.authorization_url || !result.reference) {
                throw new Error(result.error || "Could not start wallet payment.");
            }
            sessionStorage.setItem("eis_wallet_topup_reference", result.reference);
            window.location.href = result.authorization_url;
        } catch (error) {
            setWalletTopupMessage(error.message || "Could not start wallet payment. Please try again.", "error");
            if (submitButton) submitButton.disabled = false;
        }
    });

    loadWalletBalance();
}

async function handleWalletTopupReturn() {
    const url = new URL(window.location.href);
    if (url.searchParams.get("wallet_topup") !== "1") return false;

    const reference = url.searchParams.get("reference") ||
        url.searchParams.get("trxref") ||
        sessionStorage.getItem("eis_wallet_topup_reference");

    try {
        if (!reference) throw new Error("The payment reference was not found.");
        const token = await getWalletAccessToken();
        const response = await fetch("/api/wallet/topup/verify", {
            method: "POST",
            headers: {
                Authorization: "Bearer " + token,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ reference })
        });
        const result = await response.json();
        if (!response.ok || !result.success || !result.verified) {
            throw new Error(result.error || "Payment could not be confirmed.");
        }
        sessionStorage.removeItem("eis_wallet_topup_reference");
        await loadWalletBalance();
        await loadWalletTransactions();
        setWalletStatus("Wallet top-up successful.", "success");
        ["wallet_topup", "reference", "trxref"].forEach(key => url.searchParams.delete(key));
        history.replaceState(history.state, "", url.pathname + url.search + url.hash);
    } catch (error) {
        // Keep the reference and callback URL so the customer can refresh and
        // retry verification if Paystack/Supabase is temporarily unavailable.
        setWalletStatus(
            (error.message || "Payment is not confirmed yet.") +
            " Your payment reference has been kept. Refresh this page to check again.",
            "error"
        );
    }
    return true;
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
        timeStyle: "short",
        hour12: true
    }).replace(/\b(am|pm)\b/i, part => part.toUpperCase());
}

function getDraftKey() {
    return currentUser
        ? `${DRAFT_PREFIX}${currentUser.id}`
        : null;
}

function getPaymentKey() {
    return currentUser
        ? `${PAYMENT_PREFIX}${currentUser.id}`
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

function savePaymentReference(reference) {
    const key = getPaymentKey();

    if (!key || !reference) return;

    try {
        // A transaction reference is not an authentication credential.
        // Persist it so an unfinished paid application can resume after reload.
        localStorage.setItem(key, reference);
    } catch (error) {
        console.warn("Payment reference storage error:", error);
    }
}

function getSavedPaymentReference() {
    const key = getPaymentKey();

    if (!key) return null;

    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function clearPaymentReference() {
    const key = getPaymentKey();

    if (!key) return;

    try {
        localStorage.removeItem(key);
    } catch (error) {
        console.warn("Payment reference clearing error:", error);
    }

    currentPaymentReference = null;
}
function removeVerifiedPaymentCard(form) {
    if (!form) return;
    const card = form.querySelector(".eis-payment-success-card");
    const button = card?.querySelector('button[type="submit"]');
    const marker = form.querySelector("[data-eis-submit-placeholder]");
    if (button && marker?.parentNode) marker.parentNode.insertBefore(button, marker);
    marker?.remove();
    card?.remove();
}

async function showVerifiedPaymentCard(form, payment) {
    if (!form || !payment) throw new Error("The verified payment confirmation could not be displayed.");
    const submitButton = form.querySelector('button[type="submit"]');
    if (!submitButton) throw new Error("The application submit button is unavailable.");

    // Keep the completed form in the DOM for the existing secure submission
    // handler, but never expose it after payment has been confirmed.
    form.style.display = "none";
    submitButton.textContent = "Submit application";

    let page = $("eis-paid-submission-page");
    if (!page) {
        page = document.createElement("main");
        page.id = "eis-paid-submission-page";
        page.setAttribute("aria-labelledby", "eis-paid-submission-title");
        const dashboard = document.querySelector(".dashboard-main");
        if (!dashboard) throw new Error("The submission page could not be opened.");
        dashboard.prepend(page);
    }

    page.innerHTML = "";
    let siteLogoUrl = "";
    try {
        const { data, error } = await supabase.from("site_settings").select("setting_value").eq("setting_key", "site_logo").maybeSingle();
        if (error) throw error;
        siteLogoUrl = data?.setting_value?.url || "";
    } catch (error) {
        console.warn("Could not load the current website logo for the payment confirmation card.", error);
    }
    const card = document.createElement("section");
    card.className = "eis-paid-submission-card";
    card.innerHTML = `
        <header class="eis-paid-card-brand" aria-label="EIS Digital Services">
            <img class="eis-paid-card-logo" alt="EIS website logo" />
            <span class="eis-paid-card-brand-copy">
                <strong>EIS</strong>
                <small>Digital Services</small>
            </span>
        </header>
        <h1 id="eis-paid-submission-title">
            <span class="eis-paid-submission-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none"><path d="m6.5 12.5 3.6 3.6 7.5-8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </span>
            <span>Payment successful</span>
        </h1>
        <p class="eis-paid-submission-copy">Your payment has been received. Submit your application to complete the process.</p>
        <div class="eis-paid-submission-details">
            <div><span>Service</span><strong data-payment-service></strong></div>
            <div><span>Amount paid</span><strong data-payment-amount></strong></div>
            <div><span>Payment reference</span><strong data-payment-reference></strong></div>
        </div>
        <p class="eis-paid-submission-error" id="eis-paid-submission-error" role="alert" aria-live="polite"></p>
        <button type="button" class="eis-paid-submission-button" id="eis-paid-submit-button">Submit application</button>
        <p class="eis-paid-submission-footnote">Please submit your application to proceed.</p>
    `;
    const logoElement = card.querySelector(".eis-paid-card-logo");
    if (siteLogoUrl) {
        logoElement.src = siteLogoUrl;
        logoElement.addEventListener("error", () => logoElement.remove(), { once: true });
    } else {
        logoElement.remove();
    }
    card.querySelector("[data-payment-service]").textContent = String(payment.service_name || selectedService?.name || "Service");
    card.querySelector("[data-payment-amount]").textContent = formatCurrency(payment.amount);
    card.querySelector("[data-payment-reference]").textContent = String(payment.reference || "");
    page.appendChild(card);

    if (!$("eis-paid-submission-page-style")) {
        const style = document.createElement("style");
        style.id = "eis-paid-submission-page-style";
        style.textContent = `
            
            body.eis-paid-submission-loading .dashboard-main>:not(#eis-paid-submission-page){visibility:hidden!important}
            body.eis-paid-submission-page{background:#f4f7f8}
            
            body.eis-paid-submission-page .dashboard-main{width:100%;max-width:100%;min-height:100dvh;margin:0;padding:24px 16px;display:grid;place-items:center}
            body.eis-paid-submission-page .dashboard-main>:not(#eis-paid-submission-page){display:none!important}
            body.eis-paid-submission-page #app-form,body.eis-paid-submission-page #generic-service-form{display:none!important}
            #eis-paid-submission-page{width:100%;min-height:calc(100dvh - 48px);display:grid;place-items:center}
            .eis-paid-submission-card{box-sizing:border-box;width:min(100%,470px);padding:28px 28px 24px;border:1px solid #e6ece9;border-radius:14px;background:#fff;box-shadow:0 10px 32px rgba(22,45,38,.065);text-align:center}
            .eis-paid-card-brand{display:flex;align-items:center;justify-content:center;gap:13px;margin:0 0 25px;padding:0 0 21px;border-bottom:1px solid #edf1ef;text-align:left}
            .eis-paid-card-logo{display:block;flex:0 1 auto;width:auto;max-width:150px;height:52px;object-fit:contain}
            .eis-paid-card-brand-copy{display:flex;flex-direction:column;align-items:flex-start;gap:2px}
            .eis-paid-card-brand-copy strong{color:#263b36;font-size:23px;font-weight:800;line-height:1.05;letter-spacing:-.65px}
            .eis-paid-card-brand-copy small{color:#687b73;font-size:11px;font-weight:650;line-height:1.25;letter-spacing:.015em;text-transform:none}
            .eis-paid-submission-card h1{display:flex;align-items:center;justify-content:center;gap:10px;margin:0;color:#253a33;font-size:22px;font-weight:700;line-height:1.35;letter-spacing:-.45px}
            .eis-paid-submission-icon{width:25px;height:25px;flex:0 0 25px;display:grid;place-items:center;border-radius:50%;background:#eaf5ef;color:#238052}
            .eis-paid-submission-icon svg{width:15px;height:15px}
            .eis-paid-submission-copy{margin:8px 0 21px;color:#6c7973;font-size:13px;line-height:1.6}
            .eis-paid-submission-footnote{margin:13px 0 0;color:#89938e;font-size:10px;line-height:1.4}
            .eis-paid-submission-details{margin:0 0 18px;padding:10px 14px;border:1px solid #edf1ee;border-radius:10px;background:#fbfcfb;text-align:left}
            .eis-paid-submission-details>div{display:flex;justify-content:space-between;gap:14px;padding:9px 0;font-size:12px;line-height:1.5}
            .eis-paid-submission-details>div+div{border-top:1px solid #edf1ee}
            .eis-paid-submission-details span{color:#78857e;flex:0 0 auto}
            .eis-paid-submission-details strong{max-width:65%;color:#263b31;text-align:right;overflow-wrap:anywhere;font-weight:650}
            .eis-paid-submission-details>div:last-child{align-items:center}
            .eis-paid-submission-details [data-payment-reference]{display:block;min-width:0;max-width:68%;white-space:nowrap;word-break:normal;overflow-wrap:normal;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none;font-size:11px;line-height:1.4;letter-spacing:-.18px;font-variant-numeric:tabular-nums}
            .eis-paid-submission-details [data-payment-reference]::-webkit-scrollbar{display:none}
            .eis-paid-submission-error{display:none;margin:0 0 12px;color:#b42318;font-size:12px;line-height:1.5;text-align:left}
            .eis-paid-submission-error:not(:empty){display:block}
            .eis-paid-submission-button{width:100%;min-height:48px;padding:13px 18px;border:0;border-radius:9px;background:#176b58;color:#fff;font-family:inherit;font-size:14px;font-weight:700;cursor:pointer}
            .eis-paid-submission-button:disabled{opacity:.65;cursor:wait}
            @media(max-width:480px){body.eis-paid-submission-page .dashboard-main{padding:14px 12px}.eis-paid-submission-card{padding:22px 17px 20px;border-radius:12px}.eis-paid-card-brand{margin-bottom:21px;padding-bottom:17px}.eis-paid-card-logo{max-width:125px;height:43px}.eis-paid-card-brand-copy strong{font-size:21px}.eis-paid-card-brand-copy small{font-size:10px}.eis-paid-submission-card h1{font-size:19px}.eis-paid-submission-details>div{font-size:11px;gap:8px}.eis-paid-submission-details [data-payment-reference]{max-width:70%;font-size:10px;letter-spacing:-.25px}}
        `;
        document.head.appendChild(style);
    }

    document.body.classList.remove("eis-application-page", "eis-application-mode", "eis-payment-verification-pending");
    document.body.classList.add("eis-paid-submission-page");
    [ $("app-form"), $("generic-service-form") ].filter(Boolean).forEach(candidate => {
        candidate.style.display = "none";
        candidate.classList.remove("eis-application-active", "eis-selected-application-form");
    });
    applicationModeActive = true;

    const visibleSubmit = $("eis-paid-submit-button");
    visibleSubmit.addEventListener("click", () => {
        const errorBox = $("eis-paid-submission-error");
        if (errorBox) errorBox.textContent = "";
        paidCardSubmitStarted = false;
        visibleSubmit.disabled = true;
        visibleSubmit.textContent = "Submitting application...";
        try {
            form.requestSubmit(submitButton);
            // requestSubmit() may be blocked by browser validation or by a
            // hidden invalid field. Restore the card button unless the secure
            // application submission actually reached its RPC.
            if (!paidCardSubmitStarted) {
                visibleSubmit.disabled = false;
                visibleSubmit.textContent = "Submit application";
            }
        } catch (error) {
            visibleSubmit.disabled = false;
            visibleSubmit.textContent = "Submit application";
            if (errorBox) errorBox.textContent = error.message || "Unable to submit right now. Please try again.";
        }
    });

    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.delete("reference");
    nextUrl.searchParams.delete("trxref");
    nextUrl.hash = "application-submit";
    window.history.replaceState({ eisPaidSubmission: true }, "", nextUrl);
    window.scrollTo({ top: 0, behavior: "instant" });
}


function enterApplicationPage(form, paymentConfirmed = false) {
    if (!form) return;
    let style = $("eis-application-page-styles");
    if (!style) {
        style = document.createElement("style");
        style.id = "eis-application-page-styles";
        style.textContent = `
            body.eis-application-page { background:#f4f7f8; }
            body.eis-application-page .eis-application-form-title {
                margin:0 0 17px !important; color:#172b3a !important;
                font-size:25px !important; line-height:1.3 !important;
                font-weight:700 !important; letter-spacing:-.45px !important;
            }
            body.eis-application-page .eis-prepayment-form-notice {
                display:flex; flex-direction:column; gap:6px;
                margin:0 0 22px; padding:15px 17px;
                border:1px solid #dce9e6; border-left:3px solid #168477;
                border-radius:9px; background:#f7faf9; color:#53636b;
                font-size:13px; line-height:1.6;
            }
            body.eis-application-page .eis-prepayment-form-notice strong {
                display:block; margin:0; color:#203b3a;
                font-size:14px; line-height:1.4; font-weight:700;
            }
            body.eis-application-page .eis-prepayment-form-notice span { display:block; }
            
            body.eis-application-page .dashboard-main { width:100%; max-width:100%; margin:0; padding:18px 16px 32px; }
            body.eis-application-page .dashboard-main > :not(#app-form):not(#generic-service-form) { display:none !important; }
            body.eis-application-page.eis-application-mode::before { display:none !important; }
            body.eis-application-page.eis-application-mode #app-form.eis-application-active,
            body.eis-application-page.eis-application-mode #generic-service-form.eis-application-active {
                position:relative !important; top:auto !important; left:auto !important; z-index:auto !important;
                width:min(100%,920px) !important; max-height:none !important; margin:0 auto !important;
                overflow:visible !important; transform:none !important; border:1px solid #e2e8ee !important;
                border-radius:14px !important; background:#fff !important; box-shadow:0 8px 28px rgba(20,35,50,.06) !important;
                padding:24px !important;
            }
            body.eis-application-page #app-form:not(.eis-selected-application-form),
            body.eis-application-page #generic-service-form:not(.eis-selected-application-form) {
                display:none !important;
            }
            body.eis-application-page .eis-selected-application-form {
                display:block !important; width:min(100%,920px); max-width:920px;
                min-height:calc(100dvh - 50px); margin:0 auto; padding:24px;
                border:1px solid #e2e8ee; border-radius:14px; box-shadow:0 8px 28px rgba(20,35,50,.06);
                background:#fff; position:relative; overflow:visible;
            }
            .eis-application-page-back { display:inline-flex; align-items:center; gap:8px; border:0; background:transparent; color:#263746; padding:7px 0; margin:0 0 16px; font-family:inherit; font-size:14px; font-weight:600; cursor:pointer; }
            .eis-application-page-back svg { width:17px; height:17px; }
            @media(max-width:600px) {
                body.eis-application-page .dashboard-main { padding:8px 8px 18px; }
                body.eis-application-page #app-form,
                body.eis-application-page #generic-service-form { min-height:calc(100dvh - 26px); padding:17px 14px; border-radius:12px; }
            }
        `;
        document.head.appendChild(style);
    }
    // Only the form selected for this service may be visible on the application page.
    [ $("app-form"), $("generic-service-form") ].filter(Boolean).forEach(candidate => {
        candidate.classList.toggle("eis-selected-application-form", candidate === form);
        if (candidate !== form) candidate.style.display = "none";
    });
    document.body.classList.add("eis-application-page");
    form.dataset.paymentConfirmed = paymentConfirmed ? "true" : "false";
    let back = form.querySelector(".eis-application-page-back");
    if (!back) {
        back = document.createElement("button");
        back.type = "button";
        back.className = "eis-application-page-back";
        back.innerHTML = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M12.5 4.5 7 10l5.5 5.5M7.5 10H17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Back to services</span>';
        form.prepend(back);
        back.addEventListener("click", () => {
            if (form.dataset.paymentConfirmed === "true" || currentPaymentReference || paymentBusy) {
                showMessage("Your payment is confirmed. Please complete and submit this application.", "err", form.id === "app-form" ? "form-msg" : "generic-service-form-msg");
                return;
            }

            // Save first, then release the application-mode navigation lock.
            // Previously this button only hid the form; applicationModeActive
            // stayed true and all subsequent customer Back actions were blocked
            // until a full page refresh.
            saveApplicationDraft();
            const category = activeServiceCategory;
            deactivateApplicationMode();
            form.style.display = "none";

            const nextUrl = new URL(window.location.href);
            nextUrl.hash = category ? `category/${category}` : "";
            history.replaceState({ customerCategory: category || null }, "", nextUrl);

            if (category) showCustomerServiceCategory(category, false, true);
            else returnToCustomerCategories(false);
        });
    }
    form.style.display = "block";
    window.scrollTo({ top:0, behavior:"instant" });
}

function selectService(service) {
    if (!service || service.is_enabled === false || paymentBusy || applicationModeActive || currentPaymentReference) return;
    const different = selectedService && String(selectedService.id) !== String(service.id);
    if (different) {
        removeVerifiedPaymentCard($("app-form"));
        removeVerifiedPaymentCard($("generic-service-form"));
        clearApplicationDraft();
        $("app-form")?.reset();
        $("generic-service-form")?.reset();
    }
    selectedService = service;
    if (pendingApplicationDraft && String(pendingApplicationDraft.service_id) !== String(service.id)) pendingApplicationDraft = null;
    document.querySelectorAll("#services-container .service-card").forEach(card => {
        const active = card.dataset.serviceId === String(service.id);
        card.classList.toggle("is-selected", active);
        card.setAttribute("aria-current", active ? "true" : "false");
    });
    updateServiceAccountFieldLabel();
    clearPaymentReference();
    const paymentSection = $("pay-section");
    if (paymentSection) { paymentSection.hidden = true; paymentSection.style.display = "none"; paymentSection.replaceChildren(); }
    const workspace = $("service-workspace");
    if (workspace) {
        workspace.hidden = true; workspace.replaceChildren();
        workspace.removeAttribute("role"); workspace.removeAttribute("aria-modal"); workspace.removeAttribute("aria-labelledby");
    }
    const { formData, hasTransient } = getSavedFormDraftForService(service);
    const isSuperAdmin = String(currentProfile?.role || "").trim().toLowerCase() === "super_admin";
    const form = isLegacyBvnService(service) ? $("app-form") : $("generic-service-form");
    if (isLegacyBvnService(service)) {
        const legacyForm = $("app-form");
        if (!legacyForm) return;
        legacyForm.reset();
        const heading = legacyForm.querySelector("h2");
        if (heading) heading.textContent = getCustomerServiceName(service) + " application";
        restoreApplicationFormData(formData, hasTransient);
        legacyForm.style.display = "block";
    } else {
        $("generic-service-form")?.reset();
        if (!renderGenericServiceForm(service, formData, hasTransient)) return;
    }
    if (form) {
        // Apply the same heading and application-details treatment to the
        // selected form, whether it is the legacy BVN form or a schema form.
        const formHeading = form.querySelector("#generic-service-form-title, h2");
        if (formHeading) formHeading.classList.add("eis-application-form-title");

        const submitButton = form.querySelector('button[type="submit"]');
        if (submitButton) submitButton.textContent = isSuperAdmin ? "Submit application" : "Continue to payment";

        const message = form.querySelector(".msg");
        if (message) {
            message.textContent = "";
            message.style.display = "none";
            message.className = "msg";
        }

        // Keep exactly one notice on every customer form and place it directly
        // below that form's own service title. Super Admin bypasses checkout.
        form.querySelectorAll(".eis-prepayment-form-notice").forEach((item, index) => {
            if (index > 0 || isSuperAdmin) item.remove();
        });
        if (!isSuperAdmin) {
            let notice = form.querySelector(".eis-prepayment-form-notice");
            if (!notice) {
                notice = document.createElement("div");
                notice.className = "eis-prepayment-form-notice";
                notice.setAttribute("role", "note");

                const noticeTitle = document.createElement("strong");
                noticeTitle.textContent = "Application details";
                const noticeDescription = document.createElement("span");
                noticeDescription.textContent = "Enter your details to proceed with secure payment and submit your application. Your progress is saved temporarily during checkout.";
                notice.append(noticeTitle, noticeDescription);
            }
            if (formHeading) formHeading.insertAdjacentElement("afterend", notice);
            else form.prepend(notice);
        }
    }
    saveApplicationDraft();
    if (form) {
        enterApplicationPage(form, false);
    }
}
/* =========================================
   PAYMENT REVIEW
========================================= */

function renderPaymentReview() {
    const section = $("pay-section");

    if (!section || !selectedService) return;

    section.hidden = false;
    section.style.display = "block";

    if (String(currentProfile?.role || "").trim().toLowerCase() === "super_admin") {
        section.innerHTML = `
            <h3>Application</h3>
            <div class="eis-payment-box">
                <div class="eis-payment-label">SERVICE</div>
                <h4 style="margin:0 0 15px;">${escapeHTML(getCustomerServiceName(selectedService) || "Service")}</h4>
                <div class="eis-payment-note">Super Admin applications can be submitted without payment.</div>
            </div>
            <button id="btn-start-superadmin-application" type="button" class="btn btn-primary">Continue to application</button>
        `;

        $("btn-start-superadmin-application")?.addEventListener("click", () => {
            section.style.display = "none";
            if (isLegacyBvnService(selectedService)) {
                const form = $("app-form");
                if (!form) return;
                applicationModeActive = true;
                updateServiceAccountFieldLabel();
                form.style.display = "block";
                form.scrollIntoView({ behavior: "smooth", block: "start" });
            } else if (renderGenericServiceForm(selectedService)) {
                activateGenericApplicationMode();
                $("generic-service-form").scrollIntoView({ behavior: "smooth", block: "start" });
            }
        });
        return;
    }

    section.innerHTML = `
        <h3>Payment summary</h3>
        <div class="eis-payment-box">
            <div class="eis-payment-label">SERVICE</div>
            <h4 style="margin:0 0 15px;">${escapeHTML(selectedService.name || "Service")}</h4>
            <div class="eis-payment-label">AMOUNT DUE</div>
            <div class="eis-payment-price">${formatCurrency(selectedService.price)}</div>
        </div>
        <div class="eis-payment-note">
            You'll be taken to Paystack to complete your payment securely. Once your payment is confirmed, your application form will open here.
        </div>
        <button id="btn-pay" type="button" class="btn btn-primary">Pay securely with Paystack</button>
        <p id="pay-msg" class="msg" aria-live="polite"></p>
    `;

    $("btn-pay")?.addEventListener("click", initializePayment);
}

/* =========================================
   INITIALIZE PAYSTACK PAYMENT
========================================= */

async function showBrandedPaymentHandoff() {
    let logoUrl = '';
    try {
        const { data, error } = await supabase.from('site_settings').select('setting_value').eq('setting_key', 'site_logo').maybeSingle();
        if (error) throw error;
        logoUrl = data?.setting_value?.url || '';
    } catch (error) { console.warn('Could not load the current site logo for checkout.', error); }
    document.getElementById('eis-checkout-handoff')?.remove();
    if (!document.getElementById('eis-checkout-handoff-style')) {
        const style = document.createElement('style');
        style.id = 'eis-checkout-handoff-style';
        style.textContent = '#eis-checkout-handoff{position:fixed;top:0;right:0;bottom:0;left:0;width:100vw;min-width:100vw;max-width:none;height:100vh;height:100dvh;box-sizing:border-box;margin:0;z-index:100000;display:grid;place-items:center;padding:22px;background:rgba(13,27,43,.58);backdrop-filter:blur(7px);-webkit-backdrop-filter:blur(7px);font-family:Inter,Arial,sans-serif}#eis-checkout-handoff .eis-checkout-panel{width:min(100%,460px);padding:34px 32px 28px;background:#fff;border:1px solid #e5eaf0;border-radius:20px;box-shadow:0 24px 80px rgba(10,25,45,.24);text-align:center}#eis-checkout-handoff .eis-checkout-brand{height:66px;max-width:190px;max-height:66px;object-fit:contain;margin:0 auto 22px;display:block}#eis-checkout-handoff .eis-checkout-brand-fallback{width:58px;height:58px;margin:0 auto 18px;border-radius:16px;display:grid;place-items:center;background:#e8f5f2;color:#087e70;font-size:21px;font-weight:800;letter-spacing:-1px}#eis-checkout-handoff .eis-checkout-kicker{margin:0 0 17px;color:#087e70;font-size:18px;line-height:1.3;font-weight:750;letter-spacing:-.25px;text-transform:none}#eis-checkout-handoff h2{margin:0;color:#172b3a;font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-.6px}#eis-checkout-handoff .eis-checkout-desc{box-sizing:border-box;display:block;width:100%;max-width:360px;margin:16px auto 22px;padding:12px 15px;border:1px solid #f0dfb8;border-left:3px solid #d6a23a;border-radius:8px;background:#fffaf0;color:#805b18;font-size:13px;font-weight:500;line-height:1.6;text-align:left}#eis-checkout-handoff .eis-checkout-detail{display:flex;justify-content:space-between;gap:14px;padding:13px 0;border-top:1px solid #edf0f2;text-align:left;font-size:13px}#eis-checkout-handoff .eis-checkout-detail span{color:#71808c}#eis-checkout-handoff .eis-checkout-detail strong{max-width:60%;color:#233746;text-align:right;overflow-wrap:anywhere}#eis-checkout-handoff .eis-checkout-total{margin:0 0 20px;padding:15px 16px;border-radius:12px;background:#f4f8f7;text-align:left}#eis-checkout-handoff .eis-checkout-total span{display:block;color:#71808c;font-size:12px}#eis-checkout-handoff .eis-checkout-total strong{display:block;margin-top:4px;color:#087e70;font-size:25px;font-weight:750}#eis-checkout-handoff .eis-checkout-continue{width:100%;min-height:50px;border:0;border-radius:10px;background:#087e70;color:#fff;font-size:14px;font-weight:700;cursor:pointer;transition:background .18s,transform .18s}#eis-checkout-handoff .eis-checkout-continue:hover{background:#06695e;transform:translateY(-1px)}#eis-checkout-handoff .eis-checkout-back{margin:15px 0 0;padding:7px 12px;border:0;background:transparent;color:#687784;font-size:13px;font-weight:600;cursor:pointer}#eis-checkout-handoff .eis-checkout-secure{display:flex;justify-content:center;align-items:center;gap:7px;margin:22px 0 0;color:#89959e;font-size:11px}#eis-checkout-handoff .eis-checkout-error{margin:12px 0 0;color:#b42318;font-size:12px;line-height:1.5}@media(max-width:480px){#eis-checkout-handoff{padding:12px}#eis-checkout-handoff .eis-checkout-panel{padding:20px 19px 16px;border-radius:16px}#eis-checkout-handoff .eis-checkout-brand{height:52px;max-height:52px;margin-bottom:14px}#eis-checkout-handoff .eis-checkout-brand-fallback{width:50px;height:50px;margin-bottom:12px}#eis-checkout-handoff .eis-checkout-kicker{margin-bottom:11px;font-size:16px}#eis-checkout-handoff h2{font-size:21px}#eis-checkout-handoff .eis-checkout-desc{margin:11px auto 15px;padding:9px 11px;font-size:12px;line-height:1.4;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}#eis-checkout-handoff .eis-checkout-detail{padding:10px 0}#eis-checkout-handoff .eis-checkout-total{margin-bottom:14px;padding:12px 14px}#eis-checkout-handoff .eis-checkout-total strong{font-size:23px}#eis-checkout-handoff .eis-checkout-continue{min-height:46px}#eis-checkout-handoff .eis-checkout-back{margin-top:10px;padding:5px 10px}#eis-checkout-handoff .eis-checkout-secure{margin-top:14px}}';
        document.head.append(style);
    }
    const overlay = document.createElement('div');
    overlay.id = 'eis-checkout-handoff';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'eis-checkout-title');
    const panel = document.createElement('div'); panel.className = 'eis-checkout-panel';
    if (logoUrl) {
        const logo = document.createElement('img'); logo.className = 'eis-checkout-brand'; logo.src = logoUrl; logo.alt = 'EIS Digital Services';
        logo.onerror = () => { logo.remove(); const fallback = document.createElement('div'); fallback.className = 'eis-checkout-brand-fallback'; fallback.textContent = 'EIS'; panel.insertBefore(fallback, panel.firstChild); };
        panel.append(logo);
    } else { const fallback = document.createElement('div'); fallback.className = 'eis-checkout-brand-fallback'; fallback.textContent = 'EIS'; panel.append(fallback); }
    const kicker = document.createElement('p'); kicker.className = 'eis-checkout-kicker'; kicker.textContent = 'EIS Digital Services';
    const title = document.createElement('h2'); title.id = 'eis-checkout-title'; title.textContent = 'Online payment';
    const description = document.createElement('p'); description.className = 'eis-checkout-desc'; description.textContent = 'Your payment will be confirmed immediately after a successful transaction.';
    const serviceRow = document.createElement('div'); serviceRow.className = 'eis-checkout-detail';
    const serviceLabel = document.createElement('span'); serviceLabel.textContent = 'Service';
    const serviceName = document.createElement('strong'); serviceName.textContent = getCustomerServiceName(selectedService) || 'Selected service'; serviceRow.append(serviceLabel, serviceName);
    const amountBox = document.createElement('div'); amountBox.className = 'eis-checkout-total';
    const amountLabel = document.createElement('span'); amountLabel.textContent = 'Total amount';
    const amountValue = document.createElement('strong'); amountValue.textContent = formatCurrency(selectedService?.price); amountBox.append(amountLabel, amountValue);
    const continueButton = document.createElement('button'); continueButton.type = 'button'; continueButton.id = 'eis-checkout-continue'; continueButton.className = 'eis-checkout-continue'; continueButton.textContent = 'Pay Now'; continueButton.addEventListener('click', initializePayment);
    const error = document.createElement('p'); error.id = 'eis-checkout-error'; error.className = 'eis-checkout-error'; error.hidden = true;
    const backButton = document.createElement('button'); backButton.type = 'button'; backButton.className = 'eis-checkout-back'; backButton.textContent = 'Back to services'; backButton.addEventListener('click', () => { overlay.remove(); $('start-service-application')?.focus(); });
    const secure = document.createElement('div'); secure.className = 'eis-checkout-secure'; secure.textContent = '🔒 Secure checkout powered by Paystack';
    panel.append(kicker, title, description, serviceRow, amountBox, continueButton, error, backButton, secure); overlay.append(panel); document.body.append(overlay); continueButton.focus();
}
async function initializePayment() {
    if (selectedService?.is_enabled === false) {
        const checkoutError = $("eis-checkout-error");
        if (checkoutError) { checkoutError.textContent = "Temporarily Unavailable from EIS"; checkoutError.hidden = false; }
        return;
    }
    if (paymentBusy || !currentUser || !selectedService) {
        return;
    }

    const button = $("eis-checkout-continue") || $("btn-pay") || $("start-service-application");

    paymentBusy = true;

    if (button) {
        button.disabled = true;
        if (button.id === "btn-pay") {
            button.textContent = "Opening secure checkout...";
        } else {
            button.setAttribute("aria-busy", "true");
        }
    }

    try {
        const {
            data: { session },
            error: sessionError
        } = await supabase.auth.getSession();

        if (sessionError) throw sessionError;

        const accessToken = session?.access_token;

        if (!accessToken) {
            throw new Error("Your session has expired. Please sign in again.");
        }

        const response = await fetch(PAYSTACK_INITIALIZE_URL, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${accessToken}`
            },
            body: JSON.stringify({
                service_id: selectedService.id
            })
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(
                result.error || "Unable to initialize payment."
            );
        }

        if (
            typeof result.authorization_url !== "string" ||
            !result.authorization_url.startsWith("https://")
        ) {
            throw new Error("Invalid payment checkout address.");
        }

        window.location.assign(result.authorization_url);

    } catch (error) {
        console.error("Payment initialization error:", error);

        const checkoutError = $("eis-checkout-error");
        if (checkoutError) {
            checkoutError.textContent = error.message || "We could not start the payment. Check your connection and try again.";
            checkoutError.hidden = false;
        } else {
            showMessage(error.message || "We could not start the payment. Check your connection and try again.", "err");
        }

        if (button) {
            button.disabled = false;
            button.removeAttribute("aria-busy");
            if (button.id === "btn-pay" || button.id === "eis-checkout-continue") button.textContent = "Try again";
        }

    } finally {
        paymentBusy = false;
    }
}

/* =========================================
   VERIFY PAYSTACK PAYMENT
========================================= */

async function verifyPayment(reference) {
    if (
        typeof reference !== "string" ||
        !/^EIS[-_][a-f0-9]{32}$/i.test(reference)
    ) {
        throw new Error("Invalid payment reference.");
    }

    const {
        data: { session },
        error: sessionError
    } = await supabase.auth.getSession();

    if (sessionError) throw sessionError;

    const accessToken = session?.access_token;

    if (!accessToken) {
        throw new Error("Please sign in again to verify your payment.");
    }

    const response = await fetch(PAYSTACK_VERIFY_URL, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({
            reference
        })
    });

    const result = await response.json();

    if (
        !response.ok ||
        !result.success ||
        result.verified !== true
    ) {
        throw new Error(
            result.error || "Payment verification was unsuccessful."
        );
    }

    if (
        result.reference !== reference ||
        typeof result.service_name !== "string"
    ) {
        throw new Error("Payment verification response is invalid.");
    }

    return result;
}

/* =========================================
   RESTORE VERIFIED PAYMENT
========================================= */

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
        notice.innerHTML = '<span><strong>Payment confirmed</strong>Your payment has been received. Complete the form below to submit your application.</span>';
        const heading = form.querySelector("h2");
        if (heading) heading.insertAdjacentElement("afterend", notice);
        else form.prepend(notice);
    }

    form.classList.add("eis-application-active");
    form.setAttribute("role", "dialog");
    form.setAttribute("aria-modal", "true");
    form.setAttribute("aria-label", "Complete your paid service application");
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

// Persist safe application fields when the browser backgrounds or leaves the page.
// Do not cancel beforeunload: customers must be able to refresh or close the page normally.
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && applicationModeActive) {
        saveApplicationDraft();
    }
});

window.addEventListener("pagehide", () => {
    if (applicationModeActive) saveApplicationDraft();
    // Preserve the current customer view for Android tab suspension/reload.
    const route = getCustomerRouteFromHash();
    if (route) rememberCustomerRoute(route);
});

window.addEventListener("popstate", () => {
    if (!applicationModeActive) return;

    const activeForm = $("app-form")?.classList.contains("eis-application-active")
        ? $("app-form")
        : $("generic-service-form")?.classList.contains("eis-application-active")
            ? $("generic-service-form")
            : null;
    const paymentProtected = activeForm?.dataset.paymentConfirmed === "true"
        || Boolean(currentPaymentReference)
        || paymentBusy;

    // Paid applications must remain protected from accidental navigation.
    if (paymentProtected) {
        window.history.pushState(
            { ...(window.history.state || {}), eisApplicationForm: true },
            "",
            window.location.href
        );
        return;
    }

    // For unpaid/Super Admin forms, allow browser and Android Back to leave
    // the form. The customer-route popstate handler restores the previous
    // category/service view after this handler releases the mode lock.
    saveApplicationDraft();
    deactivateApplicationMode();
    [ $("app-form"), $("generic-service-form") ].filter(Boolean).forEach(form => {
        form.style.display = "none";
    });
});

function isLegacyBvnService(service) {
    const name = String(service?.name || "");
    return isBvnUserService(name);
}

let nigeriaLgasPromise = null;

async function loadNigeriaLgas() {
    if (!nigeriaLgasPromise) {
        nigeriaLgasPromise = fetch("./data/nigeria-lgas.json", { cache: "force-cache" })
            .then(response => {
                if (!response.ok) throw new Error("Unable to load Nigeria's local government list.");
                return response.json();
            })
            .then(items => {
                if (!Array.isArray(items) || items.length !== 774) {
                    throw new Error("The local government directory is incomplete.");
                }
                return items;
            })
            .catch(error => {
                nigeriaLgasPromise = null;
                throw error;
            });
    }
    return nigeriaLgasPromise;
}

async function populateLgaSelect(select, selectedValue = "", selectedState = "") {
    if (!select) return;
    const previousValue = String(selectedValue || select.value || "");
    const stateName = String(selectedState || "").trim();
    select.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = stateName ? "Loading local governments…" : "Select state first";
    select.appendChild(placeholder);
    select.disabled = true;
    if (!stateName) return;
    try {
        const records = await loadNigeriaLgas();
        const matches = records.filter(record =>
            record?.name && record?.state &&
            record.state.toLowerCase() === stateName.toLowerCase()
        );
        select.replaceChildren();
        const prompt = document.createElement("option");
        prompt.value = "";
        prompt.textContent = "Select local government";
        select.appendChild(prompt);
        matches.sort((a, b) => a.name.localeCompare(b.name)).forEach(record => {
            select.add(new Option(record.name, record.name));
        });
        select.value = matches.some(record => record.name === previousValue) ? previousValue : "";
        select.disabled = matches.length === 0;
    } catch (error) {
        console.error("Nigeria LGA directory could not be loaded:", error);
        select.replaceChildren(new Option("Local government list unavailable — refresh and try again", ""));
        select.disabled = true;
    }
}

async function populateLegacyLgaSelect() {
    const lgaSelect = $("f-local-govt");
    const stateSelect = $("f-residence-state") || $("f-state") || $("f-state-of-origin") || $("f-state-of-residence");
    await populateLgaSelect(lgaSelect, lgaSelect?.value || "", stateSelect?.value || "");
    stateSelect?.addEventListener("change", () => populateLgaSelect(lgaSelect, "", stateSelect.value));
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
    const stateFieldSelects = [];
    const lgaFieldSelects = [];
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
        const normalizedFieldIdentity = (fieldKey + " " + fieldLabel).toLowerCase().replace(/[^a-z]/g, "");
        const isLgaField = normalizedFieldIdentity.startsWith("lga") ||
            normalizedFieldIdentity.includes("localgovernment") ||
            normalizedFieldIdentity.includes("localgovt");
        const isStateField = !isLgaField && (
            normalizedFieldIdentity === "state" ||
            normalizedFieldIdentity.startsWith("stateof") ||
            normalizedFieldIdentity.includes("stateoforigin") ||
            normalizedFieldIdentity.includes("stateofresidence")
        );
        if (isLgaField || isStateField) {
            input = document.createElement("select");
            const placeholder = document.createElement("option");
            placeholder.value = "";
            placeholder.textContent = isStateField ? "Loading states…" : "Select state first";
            input.appendChild(placeholder);
            if (isStateField) stateFieldSelects.push({ key: fieldKey, select: input });
            if (isLgaField) lgaFieldSelects.push({ key: fieldKey, select: input, savedValue: formData[fieldKey] || "" });
        } else if (field.type === "select") {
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
        if (!isLgaField && !isStateField && formData[fieldKey] !== undefined && (includeSensitive || !/(bvn|nin|otp|password|passcode|account|card|pin|secret|token)/i.test(fieldKey))) input.value = String(formData[fieldKey]);
        if (isStateField && formData[fieldKey] !== undefined) input.dataset.savedState = String(formData[fieldKey]);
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
    if (stateFieldSelects.length) {
        loadNigeriaLgas().then(records => {
            const states = [...new Set(records.map(record => record?.state).filter(Boolean))]
                .sort((a, b) => a.localeCompare(b));
            stateFieldSelects.forEach(({ select }) => {
                const savedState = select.dataset.savedState || "";
                select.replaceChildren(new Option("Select state", ""));
                states.forEach(stateName => select.add(new Option(stateName, stateName)));
                select.value = states.find(name => name.toLowerCase() === savedState.toLowerCase()) || "";
                select.disabled = false;
            });
            lgaFieldSelects.forEach(({ select, savedValue }) => {
                const stateControl = stateFieldSelects[0]?.select;
                populateLgaSelect(select, savedValue, stateControl?.value || "");
                stateControl?.addEventListener("change", () => populateLgaSelect(select, "", stateControl.value));
            });
        }).catch(error => {
            console.error("Nigeria state directory could not be loaded:", error);
            stateFieldSelects.forEach(({ select }) => {
                select.replaceChildren(new Option("State list unavailable — refresh and try again", ""));
                select.disabled = true;
            });
        });
    } else if (lgaFieldSelects.length) {
        lgaFieldSelects.forEach(({ select }) => populateLgaSelect(select, "", ""));
    }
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


async function showApplicationSubmittedCard(serviceName, receiptEmailSent, returnCategory) {
    const dashboard = document.querySelector(".dashboard-main");
    if (!dashboard) return;
    let page = $("eis-application-submitted-page");
    if (!page) {
        page = document.createElement("main");
        page.id = "eis-application-submitted-page";
        dashboard.prepend(page);
    }
    let logoUrl = "";
    try {
        const result = await supabase.from("site_settings").select("setting_value").eq("setting_key", "site_logo").maybeSingle();
        if (result.error) throw result.error;
        logoUrl = result.data?.setting_value?.url || "";
    } catch (error) {
        console.warn("Could not load the website logo for the submission confirmation.", error);
    }
    page.innerHTML = '<section class="eis-application-submitted-card" role="status" aria-live="polite"><header class="eis-submitted-brand"><img class="eis-submitted-logo" alt="EIS website logo"><span><strong>EIS</strong><small>Digital Services</small></span></header><div class="eis-submitted-check" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m6.5 12.5 3.6 3.6 7.5-8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></div><h1>Submitted Successfully</h1><p class="eis-submitted-copy">Your application has been submitted successfully. You can track its progress from your applications dashboard.</p><div class="eis-submitted-service"><span>Service submitted</span><strong></strong></div><p class="eis-submitted-email"></p><button type="button" class="eis-submitted-continue">Continue to Dashboard</button></section>';
    const logo = page.querySelector(".eis-submitted-logo");
    if (logoUrl) { logo.src = logoUrl; logo.addEventListener("error", () => logo.remove(), { once:true }); }
    else logo.remove();
    page.querySelector(".eis-submitted-service strong").textContent = String(serviceName || "Selected service");
    const emailNotice = page.querySelector(".eis-submitted-email");
    emailNotice.textContent = receiptEmailSent ? "A confirmation email has also been sent to your email address." : "";
    emailNotice.hidden = !receiptEmailSent;
    if (!$("eis-application-submitted-style")) {
        const style = document.createElement("style");
        style.id = "eis-application-submitted-style";
        style.textContent = 'body.eis-application-submitted-page{background:#f4f7f8}body.eis-application-submitted-page .dashboard-main{width:100%;max-width:100%;min-height:100dvh;margin:0;padding:22px 14px;display:grid;place-items:center}body.eis-application-submitted-page .dashboard-main>:not(#eis-application-submitted-page){display:none!important}#eis-application-submitted-page{width:100%;min-height:calc(100dvh - 44px);display:grid;place-items:center}.eis-application-submitted-card{box-sizing:border-box;width:min(100%,480px);padding:30px 28px 26px;border:1px solid #e5ebe8;border-radius:14px;background:#fff;box-shadow:0 12px 34px rgba(25,55,45,.07);text-align:center}.eis-submitted-brand{display:flex;align-items:center;justify-content:center;gap:12px;margin:0 0 26px;padding:0 0 20px;border-bottom:1px solid #edf1ef;text-align:left}.eis-submitted-logo{width:auto;max-width:145px;height:48px;object-fit:contain}.eis-submitted-brand span{display:flex;flex-direction:column;gap:2px}.eis-submitted-brand strong{color:#263b36;font-size:22px;font-weight:800}.eis-submitted-brand small{color:#687b73;font-size:11px}.eis-submitted-check{width:66px;height:66px;margin:0 auto 17px;display:grid;place-items:center;border-radius:50%;background:#eaf5ef;color:#218052}.eis-submitted-check svg{width:34px;height:34px}.eis-submitted-eyebrow{margin:0 0 8px;color:#238052;font-size:10px;font-weight:750;letter-spacing:1.15px}.eis-application-submitted-card h1{margin:0;color:#176b58;font-size:25px;font-weight:750;letter-spacing:-.55px;line-height:1.3}.eis-submitted-copy{max-width:365px;margin:11px auto 21px;color:#697770;font-size:13px;line-height:1.7}.eis-submitted-service{display:flex;justify-content:space-between;gap:12px;margin:0 0 13px;padding:14px;border:1px solid #e9efeb;border-radius:9px;background:#fafcfb;text-align:left;font-size:12px}.eis-submitted-service span{color:#748078}.eis-submitted-service strong{max-width:65%;color:#2e4037;text-align:right;overflow-wrap:anywhere}.eis-submitted-email{margin:0 0 20px;color:#718078;font-size:11px;line-height:1.55}.eis-submitted-continue{width:100%;min-height:47px;padding:12px 18px;border:0;border-radius:8px;background:#176b58;color:#fff;font:600 13px Arial,sans-serif;cursor:pointer}.eis-submitted-continue:hover{background:#145a4a}@media(max-width:480px){.eis-application-submitted-card{padding:23px 17px 20px;border-radius:12px}.eis-application-submitted-card h1{font-size:22px}.eis-submitted-check{width:60px;height:60px}}';
        document.head.appendChild(style);
    }
    document.body.classList.remove("eis-paid-submission-page","eis-paid-submission-loading","eis-payment-verification-pending");
    document.body.classList.add("eis-application-submitted-page");
    window.history.replaceState({eisApplicationSubmitted:true},"",window.location.pathname+window.location.search+"#submitted-successfully");
    page.querySelector(".eis-submitted-continue").addEventListener("click", () => {
        document.body.classList.remove("eis-application-submitted-page");
        page.remove();
        showCustomerServiceCategory(returnCategory || "bvn",false,false);
        window.history.replaceState({},"",window.location.pathname+window.location.search+"#category/"+(returnCategory || "bvn"));
        window.scrollTo({top:0,behavior:"instant"});
    });
    window.scrollTo({top:0,behavior:"instant"});
}

async function submitGenericServiceApplication(event) {
    event.preventDefault();
    const form = $("generic-service-form");
    const messageId = "generic-service-form-msg";
    if (!currentUser || !selectedService) return showMessage("Choose a service before submitting.", "err", messageId);
    const isSuperAdmin = String(currentProfile?.role || "").trim().toLowerCase() === "super_admin";
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const formData = getGenericServiceFormData();
    if (!isSuperAdmin && !currentPaymentReference) {
        saveApplicationDraft();
        saveTransientFormDraft(formData);
        showBrandedPaymentHandoff();
        return;
    }
    const button = form.querySelector('button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = "Submitting application..."; }
    try {
        paidCardSubmitStarted = true;
        const { data, error } = isSuperAdmin
            ? await supabase.rpc("submit_application_without_payment", { p_service_id: selectedService.id, p_form_data: formData })
            : await supabase.rpc("submit_application_with_payment", { p_payment_reference: currentPaymentReference, p_form_data: formData });
        if (error) throw error;
        if (!data) throw new Error("We could not confirm your application submission. Please try again.");
        let receiptSent = false;
        try { receiptSent = await sendApplicationReceipt(data); } catch (e) { console.warn("Receipt email failed:", e); }
        const completedServiceName = getCustomerServiceName(selectedService) || "Selected service";
        removeVerifiedPaymentCard(form);
        clearApplicationDraft();
        clearPaymentReference();
        currentPaymentReference = null;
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
        await showApplicationSubmittedCard(completedServiceName, receiptSent, completedCategory);
    } catch (error) {
        console.error("Generic application submission error:", error);
        const paidError = $("eis-paid-submission-error");
        if (paidError) paidError.textContent = error.message || "Unable to submit your application. Please try again.";
        else showMessage(error.message || "Unable to submit your application. Please try again.", "err", messageId);
    } finally {
        paidCardSubmitStarted = false;
        if (button) { button.disabled = false; button.textContent = "Submit application"; }
        const visibleButton = $("eis-paid-submit-button");
        if (visibleButton) { visibleButton.disabled = false; visibleButton.textContent = "Submit application"; }
    }
}

async function showPaymentVerificationPendingCard(reference, message) {
    let page = $("eis-paid-submission-page");
    if (!page) {
        page = document.createElement("main");
        page.id = "eis-paid-submission-page";
        page.setAttribute("aria-labelledby", "eis-payment-pending-title");
        const dashboard = document.querySelector(".dashboard-main");
        if (!dashboard) throw new Error("The payment status page could not be opened.");
        dashboard.prepend(page);
    }
    page.innerHTML = "";
    let logoUrl = "";
    try {
        const { data, error } = await supabase.from("site_settings").select("setting_value").eq("setting_key", "site_logo").maybeSingle();
        if (error) throw error;
        logoUrl = data?.setting_value?.url || "";
    } catch (error) { console.warn("Could not load the website logo for payment verification.", error); }
    const card = document.createElement("section");
    card.className = "eis-paid-submission-card eis-payment-pending-card";
    card.innerHTML = `
        <header class="eis-paid-card-brand" aria-label="EIS Digital Services">
            <img class="eis-paid-card-logo" alt="EIS website logo" />
            <span class="eis-paid-card-brand-copy"><strong>EIS</strong><small>Digital Services</small></span>
        </header>
        <h1 id="eis-payment-pending-title">Confirming payment</h1>
        <p class="eis-paid-submission-copy">Your payment status is being checked. Keep this page open and retry if the confirmation is delayed.</p>
        <div class="eis-paid-submission-details"><div><span>Payment reference</span><strong data-pending-reference></strong></div></div>
        <p class="eis-paid-submission-error" id="eis-payment-pending-error" role="alert" aria-live="polite"></p>
        <button type="button" class="eis-paid-submission-button" id="eis-payment-pending-retry">Retry verification</button>
    `;
    const logo = card.querySelector(".eis-paid-card-logo");
    if (logoUrl) { logo.src = logoUrl; logo.addEventListener("error", () => logo.remove(), { once: true }); }
    else logo.remove();
    card.querySelector("[data-pending-reference]").textContent = String(reference || "");
    const errorBox = card.querySelector("#eis-payment-pending-error");
    if (message) errorBox.textContent = String(message);
    page.appendChild(card);
    if (!$("eis-payment-pending-style")) {
        const style = document.createElement("style");
        style.id = "eis-payment-pending-style";
        style.textContent = `
            body.eis-payment-verification-pending{background:#f4f7f8}
            
            body.eis-payment-verification-pending .dashboard-main{width:100%;max-width:100%;min-height:100dvh;margin:0;padding:24px 16px;display:grid;place-items:center}
            body.eis-payment-verification-pending .dashboard-main>:not(#eis-paid-submission-page){display:none!important}
            body.eis-payment-verification-pending #eis-paid-submission-page{width:100%;min-height:calc(100dvh - 48px);display:grid;place-items:center}
            .eis-payment-pending-card{box-sizing:border-box;width:min(100%,470px);padding:28px 28px 24px;border:1px solid #e6ece9;border-radius:14px;background:#fff;box-shadow:0 10px 32px rgba(22,45,38,.065);text-align:center}
            .eis-payment-pending-card .eis-paid-card-brand{display:flex;align-items:center;justify-content:center;gap:13px;margin:0 0 25px;padding:0 0 21px;border-bottom:1px solid #edf1ef}
            .eis-payment-pending-card .eis-paid-card-logo{width:auto;max-width:145px;height:48px;object-fit:contain}
            .eis-payment-pending-card .eis-paid-card-brand-copy{display:flex;flex-direction:column;align-items:flex-start;gap:2px}
            .eis-payment-pending-card .eis-paid-card-brand-copy strong{color:#263b36;font-size:23px;font-weight:800;line-height:1.05}
            .eis-payment-pending-card .eis-paid-card-brand-copy small{color:#687b73;font-size:11px;font-weight:650}
            .eis-payment-pending-card h1{margin:0;color:#253a33;font-size:22px;font-weight:700;line-height:1.35;letter-spacing:-.45px}
            .eis-payment-pending-card .eis-paid-submission-copy{margin:9px 0 21px;color:#6c7973;font-size:13px;line-height:1.6}
            .eis-payment-pending-card .eis-paid-submission-details{margin:0 0 18px;padding:10px 14px;border:1px solid #edf1ee;border-radius:10px;background:#fbfcfb;text-align:left}
            .eis-payment-pending-card .eis-paid-submission-details>div{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 0;font-size:11px;line-height:1.5}
            .eis-payment-pending-card .eis-paid-submission-details span{color:#78857e;flex:0 0 auto}
            .eis-payment-pending-card .eis-paid-submission-details strong{color:#263b31;text-align:right;font-weight:650}
            .eis-payment-pending-card .eis-paid-submission-error{margin:0 0 12px;color:#b42318;font-size:12px;line-height:1.5;text-align:left}
            .eis-payment-pending-card .eis-paid-submission-button{width:100%;min-height:48px;padding:13px 18px;border:0;border-radius:9px;background:#176b58;color:#fff;font-family:inherit;font-size:14px;font-weight:700;cursor:pointer}
            .eis-payment-pending-card .eis-paid-submission-button:disabled{opacity:.65;cursor:wait}
            .eis-payment-pending-card .eis-paid-submission-details [data-pending-reference]{display:block;max-width:70%;min-width:0;white-space:nowrap;overflow-x:auto;scrollbar-width:none;font-size:10px;letter-spacing:-.2px}
            @media(max-width:480px){body.eis-payment-verification-pending .dashboard-main{padding:14px 12px}.eis-payment-pending-card{padding:22px 17px 20px}.eis-payment-pending-card .eis-paid-card-logo{max-width:120px;height:42px}}
        `;
        document.head.appendChild(style);
    }
    document.body.classList.remove("eis-paid-submission-page", "eis-application-page", "eis-application-mode", "eis-paid-submission-loading");
    document.body.classList.add("eis-payment-verification-pending");
    const retry = card.querySelector("#eis-payment-pending-retry");
    retry.addEventListener("click", async () => {
        retry.disabled = true;
        retry.textContent = "Checking payment...";
        if (errorBox) errorBox.textContent = "";
        const restored = await restoreVerifiedPayment(reference);
        if (!restored) { retry.disabled = false; retry.textContent = "Retry verification"; }
    });
}

async function restoreVerifiedPayment(reference) {
    const section = $("pay-section");
    if (section) {
        section.style.display = "block";
        section.innerHTML = '<h3>Confirming your payment</h3><p id="pay-msg" class="msg info" style="display:block;">This usually takes a few moments. Please keep this page open while we check your payment.</p>';
    }
    try {
        const result = await verifyPayment(reference);
        currentPaymentReference = result.reference;
        savePaymentReference(result.reference);
        document.body.classList.remove("eis-payment-verification-pending");
        const matchingService = servicesCache.find(service => String(service.name).trim() === String(result.service_name).trim());
        selectedService = matchingService || { id: null, name: result.service_name, price: result.amount, form_schema: [] };
        updateServiceAccountFieldLabel();
        if (section) {
            section.hidden = true;
            section.style.display = "none";
            section.replaceChildren();
        }
        let safeFormData = {};
        try {
            const safeDraft = JSON.parse(localStorage.getItem(getDraftKey()) || "{}");
            if (matchingService && String(safeDraft.service_id) === String(matchingService.id)) {
                safeFormData = safeDraft.form_data || {};
            }
        } catch (error) { console.warn("Saved application draft could not be read:", error); }
        const transientDraft = getTransientFormDraft();
        const transientMatchesService = Boolean(transientDraft && matchingService && String(transientDraft.service_id) === String(matchingService.id));
        if (transientDraft && !transientMatchesService) clearTransientFormDraft();
        const savedFormData = { ...safeFormData, ...(transientMatchesService ? transientDraft.form_data : {}) };
        if (isLegacyBvnService(selectedService)) {
            const form = $("app-form");
            if (!form) throw new Error("The application form is unavailable. Please contact support.");
            const heading = form.querySelector("h2");
            if (heading) heading.textContent = String(selectedService.name || "Service") + " application";
            restoreApplicationFormData(savedFormData, transientMatchesService);
            form.querySelector(".eis-prepayment-form-notice")?.remove();
            await showVerifiedPaymentCard(form, result);
        } else {
            if (!renderGenericServiceForm(selectedService, savedFormData, transientMatchesService)) throw new Error("This service's application form has not been configured yet. Please contact support.");
            $("generic-service-form")?.querySelector(".eis-prepayment-form-notice")?.remove();
            await showVerifiedPaymentCard($("generic-service-form"), result);
        }
        saveApplicationDraft();
        if (isLegacyBvnService(selectedService)) showMessage("After you submit your application, processing typically takes 24 to 48 hours. Network or service delays from NIBSS may extend this timeframe.", "ok", "form-msg");
        return true;
    } catch (error) {
        console.error("Payment verification or form loading error:", error);
        // Keep the transaction reference and draft intact. A temporary network
        // or verification failure must not send a paid customer back to Services.
        if ($("app-form")) $("app-form").style.display = "none";
        if ($("generic-service-form")) $("generic-service-form").style.display = "none";
        await showPaymentVerificationPendingCard(reference, error.message || "Payment confirmation is delayed. Please retry shortly.");
        return true;
    }
}

/* =========================================
   HANDLE PAYSTACK CALLBACK
========================================= */

async function handlePaymentReturn() {
    const url = new URL(window.location.href);

    const urlReference =
        url.searchParams.get("reference") ||
        url.searchParams.get("trxref");

    const savedReference = getSavedPaymentReference();

    const reference = urlReference || savedReference;

    if (!reference) return;

    if (urlReference) {
        savePaymentReference(urlReference);

        url.searchParams.delete("reference");
        url.searchParams.delete("trxref");

        window.history.replaceState(
            {},
            document.title,
            url.pathname + url.search + url.hash
        );
    }

    const restored = await restoreVerifiedPayment(reference);
    document.body.classList.remove("eis-paid-submission-loading");
    if (!restored) {
        document.body.classList.remove("eis-paid-submission-page");
        if (activeServiceCategory) showCustomerServiceCategory(activeServiceCategory, false, false);
    }
}

/* =========================================
   APPLICATION FORM DATA
========================================= */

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
        completed: 0,
        attention: 0
    };

    applications.forEach(application => {
        const status = String(application.status || "").trim().toLowerCase().replace(/[ -]+/g, "_");

        // Keep the customer-facing groups explicit so a new or failed status
        // is never accidentally presented as completed or still processing.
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
        } else if ([
            "failed", "rejected", "declined", "cancelled", "canceled",
            "error", "unknown", "needs_attention", "action_required",
            "requires_action", "on_hold"
        ].includes(status)) {
            counts.attention += 1;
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

async function loadPaymentHistory() {
    const container = $("payments-list");
    if (!currentUser || !container) return;

    // Fetch first, then replace the rows in one pass. This preserves the
    // current layout while preventing duplicate rows after a refresh or retry.
    try {
        const { data, error } = await supabase
            .from("payments")
            .select("id,reference,service_name,amount,status,created_at")
            .eq("user_id", currentUser.id)
            .order("created_at", { ascending: false });

        if (error) throw error;

        const visiblePayments = activeServiceCategory
            ? (data || []).filter(payment => CUSTOMER_SERVICE_CATEGORIES[activeServiceCategory].matches(String(payment.service_name || "")))
            : (data || []);

        container.replaceChildren();

        if (!visiblePayments.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");
            cell.colSpan = 6;
            cell.className = "table-message";
            cell.textContent = "No payments found.";
            row.appendChild(cell);
            container.appendChild(row);
            return;
        }

        visiblePayments.forEach(payment => {
            const row = document.createElement("tr");

            const reference = document.createElement("td");
            reference.textContent = payment.reference || "—";

            const service = document.createElement("td");
            service.textContent = payment.service_name || "—";

            const date = document.createElement("td");
            date.textContent = formatDate(payment.created_at);

            const amount = document.createElement("td");
            amount.textContent = formatCurrency(payment.amount);

            const status = document.createElement("td");
            const badge = document.createElement("span");
            const rawStatus = String(payment.status || "pending").trim().toLowerCase();
            const paid = ["successful", "success", "used", "paid"].includes(rawStatus);
            const displayStatus = paid
                ? "Paid"
                : rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1);
            badge.className = "status-badge " + (paid ? "completed" : rawStatus.replace(/\s+/g, "_"));
            badge.textContent = displayStatus;
            status.appendChild(badge);

            const receipt = document.createElement("td");
            if (paid) {
                const receiptButton = document.createElement("button");
                receiptButton.type = "button";
                receiptButton.className = "payment-receipt-button";
                receiptButton.textContent = "Download receipt";
                receiptButton.setAttribute("aria-label", "Download receipt for payment " + (payment.reference || ""));
                receiptButton.addEventListener("click", () => downloadPaymentReceipt(payment));
                receipt.appendChild(receiptButton);
            } else {
                const unavailable = document.createElement("span");
                unavailable.className = "receipt-unavailable";
                unavailable.textContent = "Available when paid";
                receipt.appendChild(unavailable);
            }

            row.append(reference, service, date, amount, status, receipt);
            container.appendChild(row);
        });
    } catch (error) {
        console.error("Payment history loading error:", error);
        // Do not erase previously displayed payment records when a background
        // refresh fails. The existing rows remain usable until the next retry.
        if (!container.children.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");
            cell.colSpan = 6;
            cell.className = "table-message";
            cell.textContent = "Payment history is temporarily unavailable. Please try again.";
            row.appendChild(cell);
            container.appendChild(row);
        }
    }
}

/* =========================================
   PRINTABLE PAYMENT RECEIPT
   Only successful/paid payment records qualify.
========================================= */

function downloadPaymentReceipt(payment) {
    const paidStatuses = ["successful", "success", "used", "paid"];
    const status = String(payment?.status || "").trim().toLowerCase();

    if (!payment || !paidStatuses.includes(status)) {
        alert("A receipt is available only after payment has been confirmed.");
        return;
    }

    const receiptWindow = window.open("", "_blank");
    if (!receiptWindow) {
        alert("Please allow pop-ups for this website, then try again.");
        return;
    }

    const escapeHtml = value => String(value ?? "—").replace(/[&<>"']/g, character => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);

    const reference = escapeHtml(payment.reference);
    const service = escapeHtml(payment.service_name);
    const date = escapeHtml(formatDate(payment.created_at));
    const amount = escapeHtml(formatCurrency(payment.amount));
    const issuedAt = escapeHtml(formatDateTime(new Date()));

    receiptWindow.document.open();
    receiptWindow.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Payment receipt | EIS Digital Services</title>
<style>
*{box-sizing:border-box}
body{margin:0;padding:32px;background:#f4f6f6;color:#26343d;font-family:Arial,Helvetica,sans-serif}
.receipt{max-width:680px;margin:24px auto;padding:42px;background:#fff;border:1px solid #e1e6e8}
.brand{font-size:20px;font-weight:700;letter-spacing:.2px}
.brand span{display:block;margin-top:5px;color:#6a777e;font-size:11px;font-weight:400;letter-spacing:1px;text-transform:uppercase}
.rule{height:3px;margin:28px 0;background:#287b70}
h1{margin:0 0 8px;font-size:25px}
.intro{margin:0;color:#697780;font-size:13px;line-height:1.6}
.paid{display:inline-block;margin:25px 0 8px;padding:7px 12px;border:1px solid #cce5d8;border-radius:4px;background:#eff8f2;color:#246b43;font-size:12px;font-weight:700;letter-spacing:.5px}
dl{margin:18px 0 0}
dl div{display:flex;justify-content:space-between;gap:20px;padding:15px 0;border-bottom:1px solid #edf0f1}
dt{color:#6b7880;font-size:13px}
dd{margin:0;color:#26343d;font-size:13px;font-weight:600;text-align:right;overflow-wrap:anywhere}
.total{margin-top:22px;padding:18px;background:#f6f8f8}
.total span{display:block;color:#68757c;font-size:12px}
.total strong{display:block;margin-top:7px;font-size:25px}
.footer{margin-top:30px;padding-top:17px;border-top:1px solid #e6eaeb;color:#748087;font-size:11px;line-height:1.7}
.actions{max-width:680px;margin:0 auto;text-align:right}
button{padding:11px 18px;border:0;border-radius:5px;background:#287b70;color:#fff;font-weight:600;cursor:pointer}
@media(max-width:560px){body{padding:12px}.receipt{margin:8px auto;padding:24px 19px}.actions{padding:0 4px}}
@media print{body{padding:0;background:#fff}.receipt{max-width:none;margin:0;padding:32px;border:0}.actions{display:none}}
</style>
</head>
<body>
<main class="receipt">
<div class="brand">EIS Digital Services<span>Payment confirmation</span></div>
<div class="rule"></div>
<h1>Payment receipt</h1>
<p class="intro">This receipt confirms a payment recorded by EIS Digital Services.</p>
<div class="paid">PAYMENT CONFIRMED</div>
<dl>
<div><dt>Payment reference</dt><dd>${reference}</dd></div>
<div><dt>Service</dt><dd>${service}</dd></div>
<div><dt>Payment date</dt><dd>${date}</dd></div>
<div><dt>Status</dt><dd>Paid</dd></div>
</dl>
<div class="total"><span>Amount paid</span><strong>${amount}</strong></div>
<div class="footer">Keep this receipt for your records. If you need help with this payment, contact EIS Digital Services and quote the payment reference above.<br>Receipt prepared: ${issuedAt}</div>
</main>
<div class="actions"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>
<script>window.addEventListener("load",()=>setTimeout(()=>window.print(),300));<\/script>
</body>
</html>`);
    receiptWindow.document.close();
}

/* =========================================
   LOAD APPLICATIONS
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

    // Keep the last rendered applications visible while fresh records load.
    // The result replaces these rows atomically after the query completes.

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
        const serviceFilteredApplications = selectedServiceName === "all"
            ? categoryVisibleApplications
            : categoryVisibleApplications.filter(application => String(application.service_name || "").trim() === selectedServiceName);
        const referenceSearch = $("customer-application-reference-search")?.value.trim().toLowerCase() || "";
        const normalizedReferenceSearch = referenceSearch.replace(/^eis[\s-]*/, "");
        const visibleApplications = referenceSearch
            ? serviceFilteredApplications.filter(application => {
                const applicationId = String(application.id || "").trim().toLowerCase();
                const displayReference = applicationId.startsWith("eis-") ? applicationId : "eis-" + applicationId;
                const paymentReference = String(application.payment_reference || "").trim().toLowerCase();
                return displayReference.includes(referenceSearch) ||
                    applicationId.includes(normalizedReferenceSearch) ||
                    paymentReference.includes(referenceSearch);
            })
            : serviceFilteredApplications;
        updateApplicationOverview(visibleApplications);
        if (selectedService && !$("service-workspace")?.hidden) openServiceWorkspace(selectedService, false);
        container.replaceChildren();

        if (!visibleApplications.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");

            cell.colSpan = 6;
            cell.textContent = referenceSearch ? "No applications match this reference." : "No applications yet.";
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
        // Preserve the last successful application list if a refresh fails.
        if (!container.children.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");

            cell.colSpan = 6;
            cell.textContent = "Applications are temporarily unavailable. Please try again.";
            cell.style.textAlign = "center";

            row.appendChild(cell);
            container.appendChild(row);
        }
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

    if (list && !notificationsLoaded) {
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
        notificationsLoaded = true;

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

        if (list && !notificationsLoaded) {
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
        item.classList.toggle("is-unread", !notification.is_read);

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
    const closeButton = $("notification-dropdown-close");

    if (!button || !dropdown) return;

    button.setAttribute("aria-expanded", "false");

    closeButton?.addEventListener("click", () => {
        dropdown.classList.remove("open");
        button.setAttribute("aria-expanded", "false");
        button.focus();
    });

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

    if (!isSuperAdmin && !currentPaymentReference) {
        saveApplicationDraft();
        saveTransientFormDraft(formData);
        showBrandedPaymentHandoff();
        return;
    }

    const button = form?.querySelector(
        'button[type="submit"]'
    );

    if (button) {
        button.disabled = true;
        button.textContent = "Submitting application...";
    }

    try {
        paidCardSubmitStarted = true;
        const { data, error } = isSuperAdmin
            ? await supabase.rpc("submit_application_without_payment", {
                p_service_id: selectedService.id,
                p_form_data: formData
            })
            : await supabase.rpc("submit_application_with_payment", {
                p_payment_reference: currentPaymentReference,
                p_form_data: formData
            });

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
        const completedServiceName = selectedService.name || "Selected service";

        removeVerifiedPaymentCard(form);
        clearApplicationDraft();
        clearPaymentReference();

        currentPaymentReference = null;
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
        await showApplicationSubmittedCard(completedServiceName, receiptEmailSent, completedCategory);

    } catch (error) {
        console.error("Application submission error:", error);

        const paidError = $("eis-paid-submission-error");
        if (paidError) paidError.textContent = error.message || "We could not submit your application. Check your connection and try again.";
        else showMessage(error.message || "We could not submit your application. Check your connection and try again.", "err", "form-msg");

    } finally {
        paidCardSubmitStarted = false;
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
    const pendingPaidApplication = Boolean(currentPaymentReference || getSavedPaymentReference());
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
    const pendingPaidApplication = Boolean(currentPaymentReference || getSavedPaymentReference());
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

    // Only verified administrator accounts use the Admin Page header layout.
    document.body.classList.remove("admin-account-navigation");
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

    if (["admin", "super_admin"].includes(verifiedRole)) {
        document.body.classList.add("admin-account-navigation");
        if (adminButton) {
            adminButton.hidden = false;
            adminButton.classList.add("is-admin-nav");
        }
    }

    // Release the reserved navigation slot only after the authoritative
    // profile role check has completed (including the error/fallback path).
    document.documentElement.classList.remove("eis-dashboard-role-pending");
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

function isCacVerificationService(name = "") {
    return /\bCAC\b/i.test(String(name || ""));
}

function showCustomerServiceCategory(categoryKey, updateHistory = true, loadData = true) {
    const category = CUSTOMER_SERVICE_CATEGORIES[categoryKey];
    if (!category) return;
    activeServiceCategory = categoryKey;
    rememberCustomerRoute({ category: categoryKey, serviceId: null });
    try { sessionStorage.setItem("eis_customer_active_category", categoryKey); } catch (error) {}
    if (updateHistory) {
        const nextUrl = new URL(window.location.href);
        nextUrl.hash = `category/${categoryKey}`;
        window.history.pushState({ customerCategory: categoryKey }, "", nextUrl);
    }
    document.body.classList.remove("customer-category-home-state", "customer-category-android-full-page", "customer-category-full-page");
    document.body.classList.add("customer-category-active", "customer-category-full-page");
    $("customer-category-page-title").textContent = category.title;
    $("customer-category-page-description").textContent = category.description;
    const categoryPage = $("customer-category-page");
    if (categoryPage) categoryPage.hidden = false;
    const categoryHome = document.querySelector(".customer-category-home");
    if (categoryHome) categoryHome.hidden = true;
    const workspace = $("service-workspace");
    if (workspace) { workspace.hidden = true; workspace.replaceChildren(); }
    if ($("pay-section")) { $("pay-section").hidden = true; $("pay-section").style.display = "none"; }
    if ($("app-form")) $("app-form").style.display = "none";
    if ($("generic-service-form")) $("generic-service-form").style.display = "none";
    if (selectedService && !category.matches(selectedService.name || "")) {
        selectedService = null;
        clearPaymentReference();
    }
    if (loadData) {
        // Services and application records load in parallel. Cached services
        // are painted synchronously by loadServices before the refresh starts.
        Promise.all([loadServices(), loadApplications()])
            .catch(error => console.error("Customer category loading error:", error));
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function returnToCustomerCategories(updateHistory = true) {
    const legacyForm = $("app-form");
    const genericForm = $("generic-service-form");
    const activeForm = legacyForm?.classList.contains("eis-application-active")
        ? legacyForm
        : genericForm?.classList.contains("eis-application-active")
            ? genericForm
            : null;

    // Only keep the Back navigation locked while a paid application is
    // actively being protected. A stale mode flag must never trap the user
    // in a category page until they refresh.
    if (paymentBusy || (activeForm && (
        activeForm.dataset.paymentConfirmed === "true" || Boolean(currentPaymentReference)
    ))) return;

    forgetCustomerRoute();
    if (applicationModeActive) {
        if (activeForm) saveApplicationDraft();
        deactivateApplicationMode();
    }
    if (updateHistory) {
        const nextUrl = new URL(window.location.href);
        nextUrl.hash = "";
        window.history.replaceState({ customerCategory: null, customerRoute: "home" }, "", nextUrl);
    }

    activeServiceCategory = null;
    try { sessionStorage.removeItem("eis_customer_active_category"); } catch (error) {}
    selectedService = null;
    clearPaymentReference();
    [legacyForm, genericForm].filter(Boolean).forEach(form => {
        form.style.display = "none";
        form.classList.remove("eis-application-active", "eis-selected-application-form");
    });
    // The head-level refresh restoration class uses !important display rules.
    // Remove it when leaving the restored category, otherwise it keeps the
    // category shell visible and the Back button appears not to respond.
    document.documentElement.classList.remove("eis-restoring-customer-page");

    const categoryPage = $("customer-category-page");
    if (categoryPage) categoryPage.hidden = true;
    const categoryHome = document.querySelector(".customer-category-home");
    if (categoryHome) categoryHome.hidden = false;
    if ($("pay-section")) { $("pay-section").hidden = true; $("pay-section").style.display = "none"; }
    if ($("service-workspace")) { $("service-workspace").hidden = true; $("service-workspace").replaceChildren(); }
    document.body.classList.remove("customer-category-active", "customer-category-android-full-page", "customer-category-full-page");
    document.body.classList.add("customer-category-home-state");
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function showWalletHistoryPage(updateHistory = true, loadData = true) {
    closeVerificationPage(false);
    rememberCustomerRoute({ walletHistory: true });
    const page = $("wallet-history-page");
    if (!page) return;

    if (updateHistory) {
        const nextUrl = new URL(window.location.href);
        nextUrl.hash = "wallet-history";
        window.history.pushState({ customerRoute: "wallet-history" }, "", nextUrl);
    }

    document.documentElement.classList.remove("eis-restoring-customer-page", "eis-restoring-wallet-history");
    document.body.classList.remove("customer-category-home-state", "customer-category-active", "customer-category-full-page", "customer-category-android-full-page");
    document.body.classList.add("wallet-history-active");
    page.hidden = false;

    const workspace = $("service-workspace");
    if (workspace) { workspace.hidden = true; workspace.replaceChildren(); }
    if ($("pay-section")) { $("pay-section").hidden = true; $("pay-section").style.display = "none"; }
    if ($("app-form")) $("app-form").style.display = "none";
    if ($("generic-service-form")) $("generic-service-form").style.display = "none";

    if (loadData) loadWalletTransactions();
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function closeWalletHistoryPage(updateHistory = true) {
    document.body.classList.remove("wallet-history-active");
    const page = $("wallet-history-page");
    if (page) page.hidden = true;

    if (updateHistory) {
        const nextUrl = new URL(window.location.href);
        nextUrl.hash = "";
        window.history.replaceState({ customerCategory: null, customerRoute: "home" }, "", nextUrl);
    }
    returnToCustomerCategories(false);
}

const CUSTOMER_ROUTE_STORAGE_KEY = "eis_customer_active_route";

function rememberCustomerRoute(route) {
    try {
        sessionStorage.setItem(CUSTOMER_ROUTE_STORAGE_KEY, JSON.stringify(route));
    } catch (error) {}
}

function forgetCustomerRoute() {
    try {
        sessionStorage.removeItem(CUSTOMER_ROUTE_STORAGE_KEY);
        sessionStorage.removeItem("eis_customer_active_category");
    } catch (error) {}
}

function getCustomerRouteFromHash() {
    const hash = window.location.hash;
    // Some Android browsers lose URL fragments when restoring a tab or
    // switching Desktop-site mode. Keep the complete last route in this tab.
    if (!hash || hash === "#") {
        try {
            const savedRoute = JSON.parse(sessionStorage.getItem(CUSTOMER_ROUTE_STORAGE_KEY) || "null");
            if (savedRoute && (
                (savedRoute.category && CUSTOMER_SERVICE_CATEGORIES[savedRoute.category]) ||
                ["bvn", "nin", "cac", "tin"].includes(savedRoute.verificationType) ||
                savedRoute.walletHistory === true
            )) return savedRoute;
            const savedCategory = sessionStorage.getItem("eis_customer_active_category");
            if (savedCategory && CUSTOMER_SERVICE_CATEGORIES[savedCategory]) {
                return { category: savedCategory, serviceId: null };
            }
        } catch (error) {}
    }
    const verificationMatch = hash.match(/^#verification\/(bvn|nin|cac|tin)$/);
    if (verificationMatch) return { verificationType: verificationMatch[1] };
    if (hash === "#wallet-history") return { walletHistory: true };
    const serviceMatch = hash.match(/^#service\/(android|bvn|nin|cac)\/([a-zA-Z0-9_-]+)$/);
    if (serviceMatch) {
        return { category: serviceMatch[1], serviceId: serviceMatch[2] };
    }
    const categoryMatch = hash.match(/^#category\/(android|bvn|nin|cac)$/);
    return categoryMatch ? { category: categoryMatch[1], serviceId: null } : null;
}

async function restoreCustomerRoute(route) {
    if (route?.verificationType) {
        openVerificationPage(route.verificationType, false);
        return;
    }
    if (route?.walletHistory) {
        closeVerificationPage(false);
        showWalletHistoryPage(false, true);
        return;
    }
    if (!route) {
        closeVerificationPage(false);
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
    document.querySelectorAll(".customer-category-card[href^='verification.html']").forEach(card => {
        card.addEventListener("click", event => {
            event.preventDefault();
            const target = new URL(card.href, window.location.href);
            const requestedType = target.searchParams.get("type");
            const type = ["bvn", "nin", "cac", "tin"].includes(requestedType) ? requestedType : "nin";
            openVerificationPage(type);
        });
    });
    $("customer-category-back")?.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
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

function renderCustomerServices(services) {
    const container = $("services-container");
    if (!container) return;

    const visibleServices = activeServiceCategory
        ? services.filter(service => CUSTOMER_SERVICE_CATEGORIES[activeServiceCategory].matches(String(service.name || "")))
        : [];

    container.replaceChildren();

    if (!visibleServices.length) {
        container.textContent = "No services are currently available in this category.";
        return;
    }

    visibleServices.forEach(service => {
        const card = document.createElement("article");
        card.className = "service-card";
        card.dataset.serviceId = String(service.id);
        card.classList.toggle("is-parkway-service", /parkway/i.test(String(service.name || "")));

        const title = document.createElement("h3");
        title.textContent = getCustomerServiceName(service);
        title.style.setProperty("color", "#0f8f83", "important");

        const enabled = service.is_enabled !== false;
        const description = document.createElement("div");
        description.className = "service-description";
        description.textContent = enabled ? getServiceDescription() : "Temporarily Unavailable from EIS";

        const price = document.createElement("p");
        price.textContent = formatCurrency(service.price);

        let providerLogo = null;
        if (activeServiceCategory === "android") {
            const isParkwayService = /parkway/i.test(String(service.name || ""));
            card.classList.add("has-provider-logo");
            providerLogo = document.createElement("img");
            providerLogo.className = "service-provider-logo";
            providerLogo.src = isParkwayService
                ? "/assets/parkway-logo.svg"
                : "https://cdn.jsdelivr.net/gh/Nigerian-Bank-Logos/ng-bank-logos@main/logos/ngn/svg/mobile-money/Kegow.svg";
            providerLogo.alt = isParkwayService ? "Parkway logo" : "Kegow logo";
            providerLogo.loading = "lazy";
            providerLogo.decoding = "async";
            providerLogo.referrerPolicy = "no-referrer";
        } else if (["bvn", "nin"].includes(activeServiceCategory)) {
            card.classList.add("has-nibss-logo");
            if (activeServiceCategory === "nin") card.classList.add("has-nimc-logo");
            providerLogo = document.createElement("img");
            providerLogo.className = "service-nibss-logo";
            providerLogo.src = activeServiceCategory === "nin"
                ? "/assets/nimc-national-identity-logo.webp"
                : "https://nibss-plc.com.ng/wp-content/uploads/2023/08/NIBSS-logo.png";
            providerLogo.alt = activeServiceCategory === "nin" ? "NIMC" : "NIBSS";
            providerLogo.loading = "lazy";
            providerLogo.decoding = "async";
        }

        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "View service";

        card.tabIndex = enabled ? 0 : -1;
        card.setAttribute("aria-label", enabled ? `Select ${getCustomerServiceName(service)}` : `${getCustomerServiceName(service)}: Temporarily Unavailable from EIS`);
        if (enabled) {
            card.addEventListener("click", event => {
                if (event.target.closest("button")) return;
                openServiceWorkspace(service);
            });
            card.addEventListener("keydown", event => {
                if (event.target !== card || !["Enter", " "].includes(event.key)) return;
                event.preventDefault();
                openServiceWorkspace(service);
            });
            button.addEventListener("click", () => openServiceWorkspace(service));
        } else {
            card.classList.add("is-service-unavailable");
            card.setAttribute("aria-disabled", "true");
            card.style.opacity = "0.78";
            card.style.cursor = "not-allowed";
            button.disabled = true;
            button.textContent = "Temporarily Unavailable from EIS";
        }

        if (providerLogo && activeServiceCategory === "android") {
            // Keep Kegow and Parkway pricing directly below their provider logos.
            card.append(title, description, providerLogo, price, button);
        } else if (activeServiceCategory === "nin" && providerLogo) {
            card.append(title, description, providerLogo, price, button);
        } else {
            card.append(title, description, price, ...(providerLogo ? [providerLogo] : []), button);
        }
        container.appendChild(card);
    });
}

let servicesLoadPromise = null;

async function loadServices({ forceRefresh = false } = {}) {
    const container = $("services-container");
    if (!container) return;

    const servicesHeading = $("available-services-heading");
    if (servicesHeading) {
        const category = activeServiceCategory
            ? CUSTOMER_SERVICE_CATEGORIES[activeServiceCategory]
            : null;
        servicesHeading.textContent = category?.title || "Available Services";
    }

    // Repaint from the in-memory cache immediately when customers switch
    // between categories. The network request below refreshes prices/details
    // without making the page wait or showing a loading-only screen.
    if (servicesCache.length) {
        renderCustomerServices(servicesCache);
        updateCustomerApplicationServiceFilter();
        if (!forceRefresh) {
            // Refresh quietly in the background so the visible page is usable
            // immediately while keeping service information current.
            if (servicesLoadPromise) return servicesLoadPromise;
        }
    } else {
        container.textContent = "Loading services...";
    }

    if (servicesLoadPromise) return servicesLoadPromise;

    servicesLoadPromise = (async () => {
        try {
            const [{ data, error }, { data: nameSetting, error: nameError }] = await Promise.all([
                supabase.from("services").select("id,name,price,is_enabled,form_schema,form_schema_version").order("created_at", { ascending: false }),
                supabase.from("site_settings").select("setting_value").eq("setting_key", "service_display_names").maybeSingle()
            ]);
            if (error) throw error;
            if (nameError) console.warn("Service display names unavailable:", nameError);
            let nameValue=nameSetting?.setting_value;if(typeof nameValue==="string"){try{nameValue=JSON.parse(nameValue)}catch(_){nameValue={}}}
            serviceDisplayNames=nameValue&&typeof nameValue==="object"&&!Array.isArray(nameValue)?nameValue:{};
            servicesCache = data || [];
            updateCustomerApplicationServiceFilter();
            renderCustomerServices(servicesCache);
        } catch (error) {
            console.error("Services loading error:", error);
            if (!servicesCache.length) {
                container.textContent = "We could not load the services. Refresh the page to try again.";
            }
        } finally {
            servicesLoadPromise = null;
        }
    })();

    return servicesLoadPromise;
}

function openServiceWorkspace(service, shouldScroll = true, updateHistory = true) {
    if (!service || service.is_enabled === false || paymentBusy || applicationModeActive || currentPaymentReference) return;
    selectedService = service;
    if (activeServiceCategory) {
        rememberCustomerRoute({ category: activeServiceCategory, serviceId: String(service.id) });
    }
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
    const workspaceTitle = getCustomerServiceName(service);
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
        const category = activeServiceCategory;
        if (!category) {
            returnToCustomerCategories(false);
            return;
        }

        // Restore the category through the same renderer used by browser Back,
        // instead of only hiding the workspace and leaving stale route state.
        const categoryUrl = new URL(window.location.href);
        categoryUrl.hash = `category/${category}`;
        history.replaceState({ customerCategory: category }, "", categoryUrl);
        selectedService = null;
        clearPaymentReference();
        showCustomerServiceCategory(category, false, true);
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

    // Resolve the account role before the header is painted. This is a lightweight
    // profile-only request and does not start protected dashboard data loading.
    const profileLoad = loadUserProfile();

    // Do not initialize or fetch customer dashboard data until the mandatory PIN gate is passed.
    const pinUnlocked = await initializeCustomerPinLock(currentUser);
    if (!pinUnlocked) return;

    loadCustomerCategoryImages();

    const initialCustomerRoute = window.__eisInitialCustomerRoute || null;
    preloadVerificationPages();
    delete window.__eisInitialCustomerRoute;
    delete window.__eisInitialCustomerCategory;
    const callbackUrl = new URL(window.location.href);
    const isWalletTopupReturn = callbackUrl.searchParams.get("wallet_topup") === "1";
    const hasPaymentReturn = !isWalletTopupReturn && Boolean(callbackUrl.searchParams.get("reference") || callbackUrl.searchParams.get("trxref") || getSavedPaymentReference());
    if (hasPaymentReturn) {
        if (initialCustomerRoute?.category) activeServiceCategory = initialCustomerRoute.category;
        document.body.classList.add("eis-paid-submission-loading");
        if (!$("eis-paid-submission-loading-style")) {
            const loadingStyle = document.createElement("style");
            loadingStyle.id = "eis-paid-submission-loading-style";
            loadingStyle.textContent = "body.eis-paid-submission-loading .dashboard-main{min-height:100dvh;display:grid;place-items:center}body.eis-paid-submission-loading .dashboard-main>*{visibility:hidden!important}";
            document.head.appendChild(loadingStyle);
        }
    }
    if (initialCustomerRoute?.verificationType && !hasPaymentReturn) {
        openVerificationPage(initialCustomerRoute.verificationType, false);
    } else if (initialCustomerRoute?.walletHistory && !hasPaymentReturn) {
        showWalletHistoryPage(false, false);
    } else if (initialCustomerRoute?.category && !hasPaymentReturn) {
        // Restore the category shell before loading data; the selected service
        // workspace is restored after the service list has been fetched.
        showCustomerServiceCategory(initialCustomerRoute.category, false, false);
    }

    setupNotificationDropdown();

    await populateLegacyLgaSelect();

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

    // Start independent dashboard data requests together. Previously the
    // customer waited for the profile query and then the services query before
    // payment history and notifications even began loading. That serialized
    // startup made several dashboard sections appear empty for longer than
    // necessary, even though their data does not depend on the profile.
    setupWallet();

    const servicesLoad = loadServices();
    const paymentHistoryLoad = loadPaymentHistory();
    const notificationsLoad = loadNotifications();
    const walletHistoryLoad = initialCustomerRoute?.walletHistory
        ? loadWalletTransactions()
        : Promise.resolve();

    await profileLoad;
    populateProfileSettings();
    if (new URLSearchParams(window.location.search).get("open_profile_settings") === "1") {
        const profileDialog = $("profile-settings-dialog");
        if (profileDialog && !profileDialog.open) profileDialog.showModal();
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("open_profile_settings");
        window.history.replaceState({}, "", cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
    }
    $("customer-application-service-filter")?.addEventListener("change", loadApplications);
    $("customer-applications-filter-form")?.addEventListener("submit", event => {
        event.preventDefault();
        loadApplications();
    });
    $("customer-application-search-clear")?.addEventListener("click", () => {
        const search = $("customer-application-reference-search");
        if (!search) return;
        search.value = "";
        loadApplications();
        search.focus();
    });

    // Applications Overview depends on the category's service list when a
    // category URL is opened directly. Wait only for services before filtering
    // applications; payments, notifications and profile have already loaded
    // concurrently in the background.
    await servicesLoad;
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
        paymentHistoryLoad,
        notificationsLoad,
        walletHistoryLoad
    ]);

    restoreApplicationDraft();

    // Wallet callbacks are verified separately so they never enter the application-payment flow.
    const walletTopupHandled = await handleWalletTopupReturn();
    if (!walletTopupHandled) await handlePaymentReturn();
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
    loadPaymentHistory,
    loadNotifications,
    loadUserProfile,
    selectService,
    openServiceWorkspace,
    logoutUser,
    saveApplicationDraft,
    clearApplicationDraft,
    formatCurrency,
    formatDate,
    verifyPayment,
    showWalletHistoryPage,
    closeWalletHistoryPage,
    loadWalletTransactions,
    openVerificationPage,
    closeVerificationPage
};
