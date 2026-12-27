import { supabase } from "./supabase.js";

const STYLE_ID = "eis-customer-pin-lock-styles";
const OVERLAY_ID = "eis-customer-pin-lock";
const PIN_SESSION_PREFIX = "eis-customer-pin-session:";
let unlocked = false;
let starting = false;
let resolveUnlock = null;

function addStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
        #${OVERLAY_ID} {
            position: fixed;
            inset: 0;
            left: 0;
            right: 0;
            width: auto;
            max-width: 100%;
            min-width: 0;
            z-index: 2147483000;
            display: flex;
            align-items: center;
            justify-content: center;
            overflow-x: hidden;
            overflow-y: auto;
            padding: max(14px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) max(14px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left));
            background: rgba(12, 20, 35, .62);
            -webkit-backdrop-filter: blur(1.5px);
            backdrop-filter: blur(1.5px);
            font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
            -webkit-text-size-adjust: 100%;
        }
        #${OVERLAY_ID} * { box-sizing: border-box; }
        .eis-pin-shell {
            position: relative;
            width: 100%;
            max-width: 390px;
            min-width: 0;
            margin: auto;
            padding: 22px 24px 18px;
            border: 1px solid #e1e8e7;
            border-radius: 12px;
            background: #fff;
            box-shadow: 0 3px 14px rgba(20, 39, 78, .09);
            color: #1d3038;
            text-align: left;
        }
        .eis-pin-brand {
            display: flex;
            align-items: center;
            justify-content: flex-start;
            gap: 11px;
            min-width: 0;
            min-height: 48px;
            margin: 0 0 16px;
            padding: 0 0 12px;
            border-bottom: 1px solid #e1e8e7;
        }
        .eis-pin-brand img {
            display: block;
            flex: 0 0 auto;
            width: 34px;
            height: 34px;
            object-fit: contain;
            object-position: center;
        }
        .eis-pin-brand-name {
            display: block;
            min-width: 0;
            color: #14274e;
            font-size: 14px;
            font-weight: 750;
            line-height: 1.25;
            letter-spacing: .035em;
            overflow-wrap: anywhere;
        }
        .eis-pin-success-close {
            position: absolute;
            top: 8px;
            right: 12px;
            z-index: 2;
            display: grid;
            width: 26px;
            height: 26px;
            place-items: center;
            padding: 0;
            border: 0;
            border-radius: 5px;
            background: transparent;
            color: #c62828;
            font: 500 22px/1 Arial, sans-serif;
            cursor: pointer;
            -webkit-tap-highlight-color: transparent;
            transition: color .15s ease, background-color .15s ease;
        }
        .eis-pin-success-close:hover { color: #a31515; background: #fff0f0; }
        .eis-pin-success-close:focus-visible { outline: 2px solid rgba(198, 40, 40, .35); outline-offset: 1px; }
        .eis-pin-security-icon {
            display: flex; flex: 0 0 auto; align-items: center;
            justify-content: center; width: 30px; height: 27px; margin-left: auto; color: #71817f;
        }
        .eis-pin-security-icon svg {
            display: block;
            width: 30px;
            height: 30px;
        }
        .eis-pin-shell h1 {
            margin: 0 0 7px;
            color: #1d3038;
            font-size: 20px;
            font-weight: 650;
            letter-spacing: -.45px;
            line-height: 1.3;
        }
        .eis-pin-copy {
            max-width: 380px;
            margin: 0 0 15px;
            color: #68777d;
            font-size: 13px;
            font-weight: 400;
            line-height: 1.55;
        }
        .eis-pin-form { text-align: left; }
        .eis-pin-label {
            display: block;
            margin: 0 0 7px;
            color: #4f6067;
            font-size: 12px;
            font-weight: 600;
            line-height: 1.4;
        }
        .eis-pin-input {
            display: block;
            width: 100%;
            height: 42px;
            margin: 0 0 12px;
            padding: 10px 13px;
            border: 1px solid #cfdad8;
            border-radius: 7px;
            background: #fbfcfc;
            color: #1d3038;
            font: 600 17px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
            letter-spacing: .42em;
            text-align: center;
            outline: none;
            box-shadow: none;
            transition: border-color .14s ease, box-shadow .14s ease;
        }
        .eis-pin-input:focus,
        .eis-pin-input.is-pin-active {
            border-color: #16857a;
            box-shadow: 0 0 0 2px rgba(22, 133, 122, .10);
            caret-color: #16857a;
        }
        .eis-pin-input.eis-pin-password {
            margin-bottom: 15px;
            font-size: 14px;
            font-weight: 400;
            letter-spacing: normal;
            text-align: left;
        }
        #eis-pin-setup-form {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            column-gap: 14px;
            align-items: end;
        }
        #eis-pin-setup-form .eis-pin-keypad-wrap,
        #eis-pin-setup-form .eis-pin-primary,
        #eis-pin-setup-form .eis-pin-message {
            grid-column: 1 / -1;
        }
        .eis-pin-keypad-wrap {
            width: min(100%, 260px);
            min-width: 0;
            margin: 1px auto 0;
        }
        .eis-pin-keypad-hint {
            margin: 0 0 8px;
            color: #68777d;
            font-size: 11px;
            font-weight: 500;
            line-height: 1.4;
            text-align: center;
            text-transform: none;
            letter-spacing: 0;
        }
        .eis-pin-keypad {
            display: grid;
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 6px;
        }
        .eis-pin-key {
            min-width: 0;
            min-height: 37px;
            min-width: 0;
            padding: 3px;
            border: 1px solid #dce6e4;
            border-radius: 7px;
            background: #fff;
            color: #1d3038;
            font: 600 16px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
            box-shadow: none;
            cursor: pointer;
            touch-action: manipulation;
            -webkit-tap-highlight-color: transparent;
            transition: background-color .12s ease, border-color .12s ease;
        }
        .eis-pin-key:hover { border-color: #c7ded9; background: #f4fbf9; }
        .eis-pin-key:active { background: #eef7f5; }
        .eis-pin-key.utility {
            color: #68777d;
            font-size: 11px;
            font-weight: 600;
            letter-spacing: 0;
        }
        .eis-pin-key:focus-visible,
        .eis-pin-primary:focus-visible,
        .eis-pin-link:focus-visible,
        .eis-pin-back:focus-visible {
            outline: 2px solid rgba(22, 133, 122, .45);
            outline-offset: 2px;
        }
        .eis-pin-input[data-pin-entry] { cursor: pointer; }
        .eis-pin-primary {
            display: block;
            width: 100%;
            min-height: 42px;
            margin: 12px 0 0;
            padding: 11px 16px;
            border: 1px solid #16857a;
            border-radius: 7px;
            background: #16857a;
            color: #fff;
            font-size: 14px;
            font-weight: 650;
            cursor: pointer;
            box-shadow: none;
            transition: background-color .14s ease, border-color .14s ease;
        }
        .eis-pin-primary:hover { border-color: #116c63; background: #116c63; }
        .eis-pin-primary:disabled { opacity: .65; cursor: wait; }
        .eis-pin-link {
            display: block;
            margin: 13px auto 0;
            padding: 4px 8px;
            border: 0;
            background: transparent;
            color: #116c63;
            font-size: 12px;
            font-weight: 600;
            text-decoration: none;
            cursor: pointer;
        }
        .eis-pin-link:hover { color: #0e5a53; text-decoration: underline; }
        .eis-pin-message {
            min-height: 18px;
            margin: 10px 0 0;
            color: #b42318;
            font-size: 12px;
            line-height: 1.45;
            text-align: left;
        }
        .eis-pin-message.success { color: #28784f; }
        .eis-pin-footer {
            margin-top: 10px;
            padding-top: 10px;
            border-top: 1px solid #e1e8e7;
            color: #859197;
            font-size: 11px;
            line-height: 1.45;
            text-align: center;
        }
        .eis-pin-back {
            display: block;
            width: 100%;
            margin-top: 10px;
            border: 0;
            background: transparent;
            color: #116c63;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
        }
        #eis-pin-reset-form .eis-pin-keypad-wrap { margin-top: 2px; }
        @media (max-width: 520px) {
            #${OVERLAY_ID} {
                align-items: center;
                padding: max(10px, env(safe-area-inset-top)) max(9px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) max(9px, env(safe-area-inset-left));
            }
            .eis-pin-shell {
                width: 100%;
                max-width: 360px;
                min-width: 0;
                padding: 18px 17px 15px;
                border-radius: 10px;
                box-shadow: 0 2px 10px rgba(20, 39, 78, .08);
            }
            .eis-pin-brand { margin-bottom: 14px; padding-bottom: 10px; }
            .eis-pin-shell h1 { font-size: 19px; }
            .eis-pin-copy { margin-bottom: 13px; font-size: 12px; line-height: 1.5; }
            #eis-pin-setup-form { grid-template-columns: minmax(0, 1fr); }
            #eis-pin-setup-form .eis-pin-keypad-wrap,
            #eis-pin-setup-form .eis-pin-primary,
            #eis-pin-setup-form .eis-pin-message { grid-column: 1; }
            .eis-pin-input { height: 40px; margin-bottom: 10px; }
            .eis-pin-keypad-wrap { width: min(100%, 270px); margin-top: 1px; }
            .eis-pin-keypad { gap: 5px; }
            .eis-pin-key { min-height: 38px; font-size: 15px; }
            .eis-pin-primary { min-height: 42px; margin-top: 12px; }
        }
        @media (max-width: 360px) {
            .eis-pin-shell { padding: 16px 14px 13px; }
            .eis-pin-brand { margin-bottom: 12px; }
            .eis-pin-shell h1 { font-size: 18px; }
            .eis-pin-copy { margin-bottom: 11px; }
            .eis-pin-keypad { gap: 6px; }
            .eis-pin-key { min-height: 36px; }
        }
        @media (max-height: 700px) and (min-width: 521px) {
            #${OVERLAY_ID} { align-items: flex-start; }
            .eis-pin-shell { margin: 12px auto; padding-top: 20px; padding-bottom: 17px; }
            .eis-pin-brand { margin-bottom: 15px; padding-bottom: 10px; }
            .eis-pin-copy { margin-bottom: 13px; }
            .eis-pin-key { min-height: 36px; }
        }
        .eis-pin-success {
            position: relative;
            overflow: hidden;
            margin: 2px -8px 0;
            padding: 28px 18px 21px;
            border: 1px solid #dcebe7;
            border-radius: 13px;
            background: linear-gradient(180deg, #ffffff 0%, #f5faf8 100%);
            text-align: center;
            animation: eis-pin-success-enter .65s ease-out both;
        }
        .eis-pin-success-mark {
            display: grid; width: 62px; height: 62px; margin: 0 auto 15px;
            place-items: center; border: 1px solid #cfe4de; border-radius: 50%;
            background: #eef7f5; color: #16857a;
            animation: eis-pin-check-pop .55s cubic-bezier(.2,.8,.2,1) both;
        }
        .eis-pin-success-mark svg { display: block; width: 34px; height: 34px; overflow: visible; }
        .eis-pin-success-mark circle { stroke-dasharray: 132; stroke-dashoffset: 132; animation: eis-pin-check-circle .65s ease-out .12s forwards; }
        .eis-pin-success-mark path { stroke-dasharray: 30; stroke-dashoffset: 30; animation: eis-pin-check-draw .38s ease-out .62s forwards; }
        .eis-pin-success-title {
            margin: 0 0 7px;
            color: #14274e;
            font-size: 19px;
            font-weight: 700;
            line-height: 1.35;
            letter-spacing: -.025em;
        }
        .eis-pin-success-copy {
            max-width: 290px;
            margin: 0 auto;
            color: #68777d;
            font-size: 13px;
            line-height: 1.6;
        }
        .eis-pin-success-status {
            margin: 13px 0 0;
            color: #116c63;
            font-size: 12px;
            font-weight: 600;
        }
        @keyframes eis-pin-success-enter {
            from { opacity: 0; transform: translateY(10px); }
            to { opacity: 1; transform: translateY(0); }
        }
        @keyframes eis-pin-check-pop {
            0% { opacity: 0; transform: scale(.72); }
            65% { opacity: 1; transform: scale(1.08); }
            100% { opacity: 1; transform: scale(1); }
        }
        @keyframes eis-pin-check-circle { to { stroke-dashoffset: 0; } }
        @keyframes eis-pin-check-draw { to { stroke-dashoffset: 0; } }
        @media (prefers-reduced-motion: reduce) {
            .eis-pin-input, .eis-pin-key, .eis-pin-primary, .eis-pin-success-close { transition: none; }
            .eis-pin-success, .eis-pin-success-mark { animation: none; opacity: 1; transform: none; }
            .eis-pin-success-mark circle, .eis-pin-success-mark path { animation: none; stroke-dashoffset: 0; }
        }
    `;
    document.head.appendChild(style);
}

function getOverlay() {
    let overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) {
        overlay = document.createElement("div");
        overlay.id = OVERLAY_ID;
        overlay.setAttribute("role", "dialog");
        overlay.setAttribute("aria-modal", "true");
        overlay.setAttribute("aria-label", "EIS account PIN security");
        document.body.appendChild(overlay);
    }
    return overlay;
}

function setMessage(message, success = false) {
    const box = document.querySelector("#" + OVERLAY_ID + " .eis-pin-message");
    if (!box) return;
    box.textContent = message || "";
    box.classList.toggle("success", Boolean(success));
}

function renderShell(title, description, content, footer = "", headerAction = "") {
    const overlay = getOverlay();
    overlay.innerHTML = `
      <section class="eis-pin-shell">
        ${headerAction}
        <div class="eis-pin-brand">
          <img src="https://mbihyrbfeatcynspzune.supabase.co/storage/v1/object/public/site-assets/site-settings/logo/1796282335045-ffbc5af4-20d3-4557-9c03-cb40cd9d59bb.png" alt="EIS Digital Services logo" width="150" height="54" decoding="async">
          <span class="eis-pin-brand-name">EIS DIGITAL SERVICES</span>
          <span class="eis-pin-security-icon" role="img" aria-label="Secure PIN protection" title="Secure PIN protection">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="5.5" y="10.5" width="13" height="10" rx="1.6" stroke="currentColor" stroke-width="1.5"/>
              <path d="M8.5 10.5V7.8a3.5 3.5 0 0 1 7 0v2.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
              <circle cx="12" cy="15.2" r="1" fill="currentColor"/>
              <path d="M12 16.2v1.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
            </svg>
          </span>
        </div>
        <h1>${title}</h1>
        <p class="eis-pin-copy">${description}</p>
        ${content}
        <p class="eis-pin-message" role="alert" aria-live="polite"></p>
        ${footer ? `<div class="eis-pin-footer">${footer}</div>` : ""}
      </section>`;
}

function showPinCreationSuccess() {
    renderShell(
        "Account created successfully",
        "Welcome to EIS Digital Services. Your account is ready to use.",
        `<div class="eis-pin-success" role="status" aria-live="polite">
          <div class="eis-pin-success-mark" aria-hidden="true">
            <svg viewBox="0 0 48 48" fill="none">
              <circle cx="24" cy="24" r="21" stroke="currentColor" stroke-width="2.2" />
              <path d="M14.5 24.5 21 31l13-14" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </div>
          <h2 class="eis-pin-success-title">PIN created successfully</h2>
          <p class="eis-pin-success-copy">Your EIS account is now protected with your new 4-digit security PIN.</p>
          <p class="eis-pin-success-status">Taking you to your dashboard…</p>
        </div>`,
        "Your PIN is private. Keep it safe and do not share it.",
        '<button class="eis-pin-success-close" id="eis-pin-success-close" type="button" aria-label="Close success message" title="Close">×</button>'
    );
    return new Promise(resolve => {
        const closeButton = document.getElementById("eis-pin-success-close");
        if (!closeButton) return;
        closeButton.focus({ preventScroll: true });
        closeButton.addEventListener("click", () => resolve(), { once: true });
    });
}

function digitsOnly(input) {
    input.value = String(input.value || "").replace(/\D/g, "").slice(0, 4);
}

function setBusy(form, busy, label) {
    const button = form?.querySelector('button[type="submit"]');
    if (!button) return;
    if (busy) {
        button.dataset.label = button.textContent;
        button.textContent = label;
        button.disabled = true;
    } else {
        button.textContent = button.dataset.label || label;
        button.disabled = false;
    }
}

async function invoke(action, payload = {}) {
    const { data, error } = await supabase.functions.invoke("customer-pin-security", {
        body: { action, ...payload }
    });
    if (error) {
        let detail = data?.error;
        try {
            if (!detail && error.context?.json) {
                const body = await error.context.json();
                detail = body?.error;
            }
        } catch { /* use the SDK message below */ }
        throw new Error(detail || error.message || "Security service is temporarily unavailable.");
    }
    if (data?.error) throw new Error(data.error);
    if (data?.unlockToken && window.__eisPinUserId) {
        try {
            sessionStorage.setItem(
                PIN_SESSION_PREFIX + window.__eisPinUserId,
                data.unlockToken
            );
        } catch { /* If browser storage is unavailable, require PIN again. */ }
    }
    return data || {};
}

function getPinSessionToken() {
    try {
        return sessionStorage.getItem(
            PIN_SESSION_PREFIX + window.__eisPinUserId
        ) || "";
    } catch {
        return "";
    }
}

function clearPinSessionToken() {
    try {
        sessionStorage.removeItem(
            PIN_SESSION_PREFIX + window.__eisPinUserId
        );
    } catch { /* Storage may be unavailable or disabled. */ }
}

function unlockDashboard() {
    unlocked = true;
    document.documentElement.classList.remove("eis-pin-pending");
    document.body.classList.add("eis-pin-unlocked");
    document.getElementById(OVERLAY_ID)?.remove();
    if (resolveUnlock) { resolveUnlock(true); resolveUnlock = null; }
}

function renderSetup() {
    renderShell(
        "Create your PIN",
        "Protect your EIS dashboard with a private 4-digit PIN. You must create and confirm your PIN before continuing.",
        `<form class="eis-pin-form" id="eis-pin-setup-form" novalidate>
          <label class="eis-pin-label" for="eis-pin-new">Create 4-digit PIN</label>
          <input class="eis-pin-input" id="eis-pin-new" data-pin-entry type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" pattern="[0-9]{4}" placeholder="••••" required>
          <label class="eis-pin-label" for="eis-pin-confirm">Confirm your PIN</label>
          <input class="eis-pin-input" id="eis-pin-confirm" data-pin-entry type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" pattern="[0-9]{4}" placeholder="••••" required>
          ${pinKeypadMarkup()}
          <button class="eis-pin-primary" type="submit">Create PIN</button>
        </form>`,
        "Keep your PIN private. EIS will never ask you to share it."
    );
    bindDigits();
    document.getElementById("eis-pin-setup-form")?.addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const pin = document.getElementById("eis-pin-new").value;
        const confirm = document.getElementById("eis-pin-confirm").value;
        if (!/^\d{4}$/.test(pin) || !/^\d{4}$/.test(confirm)) return setMessage("Enter exactly four digits in both fields.");
        if (pin !== confirm) return setMessage("The PIN entries do not match. Please confirm again.");
        setBusy(form, true, "Securing your account...");
        try {
            await invoke("set", { pin });
            await showPinCreationSuccess();
            unlockDashboard();
        } catch (error) {
            setMessage(error.message);
        } finally {
            setBusy(form, false, "Create PIN");
        }
    });
    document.getElementById("eis-pin-new")?.focus();
}

function renderUnlock() {
    renderShell(
        "Welcome back",
        "Enter your 4-digit security PIN to unlock your EIS Digital Services dashboard.",
        `<form class="eis-pin-form" id="eis-pin-unlock-form" novalidate>
          <label class="eis-pin-label" for="eis-pin-entry">Your 4-digit PIN</label>
          <input class="eis-pin-input" id="eis-pin-entry" data-pin-entry type="password" inputmode="numeric" autocomplete="current-password" maxlength="4" pattern="[0-9]{4}" placeholder="••••" required>
          ${pinKeypadMarkup()}
          <button class="eis-pin-primary" type="submit">Unlock Dashboard</button>
        </form>
        <button type="button" class="eis-pin-link" id="eis-pin-forgot">Forgot PIN?</button>`,
        "Keep your PIN private. EIS will never ask you to share it."
    );
    bindDigits();
    document.getElementById("eis-pin-unlock-form")?.addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const pin = document.getElementById("eis-pin-entry").value;
        if (!/^\d{4}$/.test(pin)) return setMessage("Please enter your complete 4-digit PIN.");
        setBusy(form, true, "Checking PIN...");
        try {
            await invoke("verify", { pin });
            unlockDashboard();
        } catch (error) {
            setMessage(error.message);
            document.getElementById("eis-pin-entry").value = "";
            document.getElementById("eis-pin-entry")?.focus();
        } finally {
            setBusy(form, false, "Unlock Dashboard");
        }
    });
    document.getElementById("eis-pin-forgot")?.addEventListener("click", renderReset);
    document.getElementById("eis-pin-entry")?.focus();
}

function renderReset() {
    renderShell(
        "Reset your security PIN",
        "Confirm your existing EIS account password, then create and confirm a new 4-digit PIN.",
        `<form class="eis-pin-form" id="eis-pin-reset-form" novalidate>
          <label class="eis-pin-label" for="eis-pin-account-password">EIS account password</label>
          <input class="eis-pin-input eis-pin-password" id="eis-pin-account-password" type="password" autocomplete="current-password" placeholder="Enter your account password" required>
          <label class="eis-pin-label" for="eis-pin-reset-new">New 4-digit PIN</label>
          <input class="eis-pin-input" id="eis-pin-reset-new" data-pin-entry type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" pattern="[0-9]{4}" placeholder="••••" required>
          <label class="eis-pin-label" for="eis-pin-reset-confirm">Confirm new PIN</label>
          <input class="eis-pin-input" id="eis-pin-reset-confirm" data-pin-entry type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" pattern="[0-9]{4}" placeholder="••••" required>
          ${pinKeypadMarkup()}
          <button class="eis-pin-primary" type="submit">Verify Password &amp; Reset PIN</button>
        </form>
        <button type="button" class="eis-pin-back" id="eis-pin-back">Back to PIN entry</button>`,
        "Your password is checked securely by EIS. It is not saved by this PIN reset form."
    );
    bindDigits();
    document.getElementById("eis-pin-back")?.addEventListener("click", renderUnlock);
    document.getElementById("eis-pin-reset-form")?.addEventListener("submit", async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const password = document.getElementById("eis-pin-account-password").value;
        const pin = document.getElementById("eis-pin-reset-new").value;
        const confirm = document.getElementById("eis-pin-reset-confirm").value;
        if (!password) return setMessage("Enter your EIS account password.");
        if (!/^\d{4}$/.test(pin) || !/^\d{4}$/.test(confirm)) return setMessage("Enter exactly four digits in both new PIN fields.");
        if (pin !== confirm) return setMessage("The new PIN entries do not match.");
        setBusy(form, true, "Verifying account...");
        try {
            await invoke("reset", { password, pin });
            unlockDashboard();
        } catch (error) {
            setMessage(error.message);
        } finally {
            setBusy(form, false, "Verify Password & Reset PIN");
        }
    });
    document.getElementById("eis-pin-account-password")?.focus();
}

function pinKeypadMarkup() {
    return `<div class="eis-pin-keypad-wrap" aria-label="On-screen PIN keyboard">
      <p class="eis-pin-keypad-hint">Use the keypad to enter your PIN</p>
      <div class="eis-pin-keypad">
        <button class="eis-pin-key" type="button" data-pin-key="1" aria-label="1">1</button>
        <button class="eis-pin-key" type="button" data-pin-key="2" aria-label="2">2</button>
        <button class="eis-pin-key" type="button" data-pin-key="3" aria-label="3">3</button>
        <button class="eis-pin-key" type="button" data-pin-key="4" aria-label="4">4</button>
        <button class="eis-pin-key" type="button" data-pin-key="5" aria-label="5">5</button>
        <button class="eis-pin-key" type="button" data-pin-key="6" aria-label="6">6</button>
        <button class="eis-pin-key" type="button" data-pin-key="7" aria-label="7">7</button>
        <button class="eis-pin-key" type="button" data-pin-key="8" aria-label="8">8</button>
        <button class="eis-pin-key" type="button" data-pin-key="9" aria-label="9">9</button>
        <button class="eis-pin-key utility" type="button" data-pin-key="clear">Clear</button>
        <button class="eis-pin-key" type="button" data-pin-key="0" aria-label="0">0</button>
        <button class="eis-pin-key utility" type="button" data-pin-key="backspace" aria-label="Delete last digit">Delete</button>
      </div>
    </div>`;
}

function bindDigits() {
    const overlay = document.getElementById(OVERLAY_ID);
    if (!overlay) return;
    let activeInput = null;
    const pinInputs = [...overlay.querySelectorAll('input[data-pin-entry]')];

    const activate = input => {
        if (!input) return;
        activeInput = input;
        pinInputs.forEach(item => item.classList.toggle("is-pin-active", item === input));
    };

    pinInputs.forEach(input => {
        input.readOnly = false;
        input.setAttribute("inputmode", "none");
        input.addEventListener("keydown", event => {
            if (event.key.length === 1 || event.key === "Backspace" || event.key === "Delete") event.preventDefault();
        });
        input.setAttribute("autocomplete", "off");
        input.addEventListener("focus", () => activate(input));
        input.addEventListener("click", () => activate(input));
    });

    if (pinInputs.length) {
        activate(pinInputs[0]);
        if (!overlay.querySelector("#eis-pin-account-password")) {
            pinInputs[0].focus({ preventScroll: true });
            pinInputs[0].setSelectionRange(0, 0);
        }
    }

    overlay.querySelectorAll("[data-pin-key]").forEach(button => {
        button.addEventListener("click", () => {
            if (!activeInput || activeInput.disabled) return;
            const key = button.dataset.pinKey;
            if (/^\d$/.test(key) && activeInput.value.length < 4) {
                activeInput.value += key;
                if (
                    activeInput.id === "eis-pin-new" &&
                    activeInput.value.length === 4
                ) {
                    const confirmInput = document.getElementById("eis-pin-confirm");
                    if (confirmInput) activate(confirmInput);
                }
            } else if (key === "backspace") {
                activeInput.value = activeInput.value.slice(0, -1);
            } else if (key === "clear") {
                activeInput.value = "";
            }
            activeInput.focus({ preventScroll: true });
            setMessage("");
        });
    });

    overlay.querySelectorAll('input[inputmode="numeric"]').forEach(input => {
        input.addEventListener("input", () => digitsOnly(input));
    });
}

async function startLock() {
    if (starting || unlocked) return;
    starting = true;
    addStyles();
    document.documentElement.classList.add("eis-pin-pending");
    try {
        const { data: profile, error: profileError } = await supabase
            .from("profiles")
            .select("role")
            .eq("id", window.__eisPinUserId)
            .maybeSingle();

        if (!profileError && ["admin", "super_admin"].includes(String(profile?.role || "").toLowerCase())) {
            document.documentElement.classList.remove("eis-pin-pending");
            unlocked = true;
            return true;
        }

        const unlockToken = getPinSessionToken();
        const status = await invoke("status", { unlockToken });
        if (status.sessionUnlocked) {
            unlockDashboard();
            return true;
        }
        if (unlockToken) clearPinSessionToken();
        if (status.pinConfigured) renderUnlock();
        else renderSetup();
        return false;
    } catch (error) {
        renderShell(
            "Security check unavailable",
            "We could not verify your PIN security status. Your dashboard remains locked until the security check succeeds.",
            `<button type="button" class="eis-pin-primary" id="eis-pin-retry">Try again</button>`,
            "Your account remains protected while we reconnect."
        );
        setMessage(error.message);
        document.getElementById("eis-pin-retry")?.addEventListener("click", () => {
            starting = false;
            startLock();
        });
        return false;
    } finally {
        starting = false;
    }
}

export async function initializeCustomerPinLock(user) {
    if (!user?.id) return false;
    window.__eisPinUserId = user.id;
    unlocked = false;
    supabase.auth.onAuthStateChange(event => {
        if (event === "SIGNED_OUT") clearPinSessionToken();
    });
    addStyles();
    document.documentElement.classList.add("eis-pin-pending");
    const gate = new Promise(resolve => { resolveUnlock = resolve; });
    const alreadyUnlocked = await startLock();
    if (alreadyUnlocked) { resolveUnlock = null; return true; }

    window.addEventListener("pagehide", () => {
        if (unlocked) {
            document.documentElement.classList.add("eis-pin-pending");
            document.body.classList.remove("eis-pin-unlocked");
        }
    });

    window.addEventListener("pageshow", event => {
        if (event.persisted) {
            unlocked = false;
            startLock();
        }
    });

    return await gate;
}
