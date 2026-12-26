import { supabase } from "./supabase.js";

const STYLE_ID = "eis-customer-pin-lock-styles";
const OVERLAY_ID = "eis-customer-pin-lock";
let unlocked = false;
let starting = false;
let resolveUnlock = null;

function addStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
        html.eis-pin-pending body.dashboard-page .site-header,
        html.eis-pin-pending body.dashboard-page .dashboard-main,
        html.eis-pin-pending body.dashboard-page footer {
            visibility: hidden !important;
        }
        #${OVERLAY_ID} {
            position: fixed; inset: 0; z-index: 2147483000;
            display: grid; place-items: center; overflow-y: auto;
            padding: 22px 15px;
            background:
              radial-gradient(circle at 12% 12%, rgba(22,133,122,.28), transparent 34%),
              radial-gradient(circle at 90% 85%, rgba(37,83,142,.34), transparent 35%),
              linear-gradient(145deg,#0e1d36 0%,#142b4c 58%,#10243e 100%);
            font-family: Inter,Arial,sans-serif;
        }
        #${OVERLAY_ID} * { box-sizing: border-box; }
        .eis-pin-shell {
            width: min(100%, 440px); margin: auto; padding: 30px 27px 25px;
            border: 1px solid rgba(255,255,255,.72); border-radius: 23px;
            background: rgba(255,255,255,.98);
            box-shadow: 0 28px 90px rgba(0,0,0,.32);
            text-align: center; animation: eisPinEnter .32s ease both;
        }
        @keyframes eisPinEnter { from { opacity:0; transform:translateY(12px) scale(.985) } to { opacity:1; transform:none } }
        .eis-pin-brand { display:flex; justify-content:center; align-items:center; gap:10px; margin-bottom:24px; }
        .eis-pin-brand-mark {
            width:38px;height:38px;display:grid;place-items:center;border-radius:12px;
            background:linear-gradient(145deg,#16857a,#0f655d);color:#fff;font-size:18px;font-weight:800;
            box-shadow:0 6px 15px rgba(22,133,122,.23);
        }
        .eis-pin-brand-copy { text-align:left; line-height:1.12; }
        .eis-pin-brand-copy strong { display:block;color:#14274e;font-size:15px;letter-spacing:.015em; }
        .eis-pin-brand-copy span { display:block;margin-top:4px;color:#788697;font-size:10px;font-weight:700;letter-spacing:.13em;text-transform:uppercase; }
        .eis-pin-shield {
            width:66px;height:66px;margin:0 auto 17px;display:grid;place-items:center;
            border:1px solid #d7ece8;border-radius:20px;background:linear-gradient(145deg,#eff9f7,#e5f2ef);
            color:#16857a;
        }
        .eis-pin-shield svg { width:31px;height:31px; }
        .eis-pin-shell h1 { margin:0 0 9px;color:#14274e;font-size:25px;font-weight:800;letter-spacing:-.035em;line-height:1.2; }
        .eis-pin-copy { max-width:340px;margin:0 auto 22px;color:#718096;font-size:13px;line-height:1.7; }
        .eis-pin-form { text-align:left; }
        .eis-pin-label { display:block;margin:14px 0 7px;color:#34445a;font-size:11px;font-weight:800;letter-spacing:.055em;text-transform:uppercase; }
        .eis-pin-input {
            display:block;width:100%;height:52px;padding:12px 14px;border:1.5px solid #dce4eb;border-radius:11px;
            background:#fbfcfd;color:#14274e;font:700 20px Inter,Arial,sans-serif;letter-spacing:.42em;text-align:center;
            outline:none;transition:border-color .18s,box-shadow .18s,background .18s;
        }
        .eis-pin-input:focus { border-color:#16857a;background:#fff;box-shadow:0 0 0 4px rgba(22,133,122,.11); }
        .eis-pin-input.eis-pin-password { text-align:left;letter-spacing:normal;font-size:15px;font-weight:500; }
        .eis-pin-primary {
            width:100%;min-height:49px;margin-top:19px;padding:12px 16px;border:0;border-radius:11px;
            background:linear-gradient(105deg,#16857a,#116b63);color:#fff;font-size:14px;font-weight:800;
            box-shadow:0 8px 18px rgba(22,133,122,.2);cursor:pointer;transition:transform .18s,filter .18s;
        }
        .eis-pin-primary:hover { filter:brightness(1.05);transform:translateY(-1px); }
        .eis-pin-primary:disabled { opacity:.62;cursor:wait;transform:none; }
        .eis-pin-link {
            display:inline-block;margin-top:18px;padding:5px 8px;border:0;background:transparent;
            color:#16857a;font-size:13px;font-weight:800;text-decoration:none;cursor:pointer;
        }
        .eis-pin-link:hover { color:#105d57;text-decoration:underline; }
        .eis-pin-message { min-height:19px;margin:12px 0 0;color:#b42318;font-size:12px;line-height:1.55;text-align:center; }
        .eis-pin-message.success { color:#14734f; }
        .eis-pin-footer { margin-top:19px;padding-top:15px;border-top:1px solid #edf0f3;color:#98a3b1;font-size:10px;letter-spacing:.035em; }
        .eis-pin-back { display:block;width:100%;margin-top:8px;border:0;background:transparent;color:#738196;font-size:12px;font-weight:700;cursor:pointer; }
        @media(max-width:420px) {
            .eis-pin-shell { padding:25px 19px 21px;border-radius:19px; }
            .eis-pin-shell h1 { font-size:23px; }
            .eis-pin-copy { font-size:12px; }
        }
        @media(prefers-reduced-motion:reduce) { .eis-pin-shell { animation:none; } }
    `;
    document.head.appendChild(style);
}

function shieldMarkup() {
    return `<div class="eis-pin-shield" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 3 19 6v5.2c0 4.6-2.9 7.7-7 9.8-4.1-2.1-7-5.2-7-9.8V6l7-3Z"/>
        <path d="m9 12 2 2 4-4"/>
      </svg>
    </div>`;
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

function renderShell(title, description, content, footer = "") {
    const overlay = getOverlay();
    overlay.innerHTML = `
      <section class="eis-pin-shell">
        <div class="eis-pin-brand">
          <div class="eis-pin-brand-mark">E</div>
          <div class="eis-pin-brand-copy"><strong>EIS DIGITAL SERVICES</strong><span>Secure customer access</span></div>
        </div>
        ${shieldMarkup()}
        <h1>${title}</h1>
        <p class="eis-pin-copy">${description}</p>
        ${content}
        <p class="eis-pin-message" role="alert" aria-live="polite"></p>
        ${footer ? `<div class="eis-pin-footer">${footer}</div>` : ""}
      </section>`;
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
    return data || {};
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
        "Create your security PIN",
        "Protect your EIS dashboard with a private 4-digit PIN. You must create and confirm your PIN before continuing.",
        `<form class="eis-pin-form" id="eis-pin-setup-form" novalidate>
          <label class="eis-pin-label" for="eis-pin-new">Create 4-digit PIN</label>
          <input class="eis-pin-input" id="eis-pin-new" type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" pattern="[0-9]{4}" placeholder="••••" required>
          <label class="eis-pin-label" for="eis-pin-confirm">Confirm your PIN</label>
          <input class="eis-pin-input" id="eis-pin-confirm" type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" pattern="[0-9]{4}" placeholder="••••" required>
          <button class="eis-pin-primary" type="submit">Create Secure PIN</button>
        </form>`,
        "Your PIN is encrypted before it is stored. Never share it with anyone."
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
            unlockDashboard();
        } catch (error) {
            setMessage(error.message);
        } finally {
            setBusy(form, false, "Create Secure PIN");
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
          <input class="eis-pin-input" id="eis-pin-entry" type="password" inputmode="numeric" autocomplete="current-password" maxlength="4" pattern="[0-9]{4}" placeholder="••••" required>
          <button class="eis-pin-primary" type="submit">Unlock Dashboard</button>
        </form>
        <button type="button" class="eis-pin-link" id="eis-pin-forgot">Forgot PIN?</button>`,
        "EIS account protection"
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
          <input class="eis-pin-input" id="eis-pin-reset-new" type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" pattern="[0-9]{4}" placeholder="••••" required>
          <label class="eis-pin-label" for="eis-pin-reset-confirm">Confirm new PIN</label>
          <input class="eis-pin-input" id="eis-pin-reset-confirm" type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" pattern="[0-9]{4}" placeholder="••••" required>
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

function bindDigits() {
    document.querySelectorAll("#" + OVERLAY_ID + ' input[inputmode="numeric"]').forEach(input => {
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

        const status = await invoke("status");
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
