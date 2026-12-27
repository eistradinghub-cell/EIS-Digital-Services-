const SUPABASE_URL = "https://mbihyrbfeatcynspzune.supabase.co";
const SUPABASE_PUBLIC_KEY = "sb_publishable_alh5WL2JbOK6yW_5z5Fq4A_kJQHWt1-";
const STATUS_ENDPOINT = SUPABASE_URL + "/rest/v1/site_runtime_status?select=maintenance_enabled,maintenance_message,expected_return_at&id=eq.true";

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
}

function maintenancePage(status) {
    const message = escapeHTML(status.maintenance_message || "We are carrying out scheduled maintenance. Please check back shortly.");
    const returnAt = status.expected_return_at ? new Date(status.expected_return_at) : null;
    const returnText = returnAt && !Number.isNaN(returnAt.getTime())
        ? returnAt.toLocaleString("en-NG", {
            day: "numeric", month: "long", year: "numeric",
            hour: "numeric", minute: "2-digit", hour12: true
        })
        : "";

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#ffffff">
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="refresh" content="60">
<title>Maintenance | EIS Digital Services</title>
<style>
:root{color-scheme:light;--navy:#14274e;--teal:#16857a;--text:#27364b;--muted:#697789;--line:#e5e9ee}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f6f8fa;color:var(--text);font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;-webkit-font-smoothing:antialiased}
main{width:min(100%,540px);padding:clamp(30px,6vw,48px);border:1px solid var(--line);border-radius:12px;background:#fff;box-shadow:0 8px 30px rgba(20,39,78,.055)}
.eyebrow{margin:0 0 22px;color:var(--teal);font-size:11px;font-weight:700;letter-spacing:.11em;text-transform:uppercase}
.status{display:flex;align-items:center;gap:9px;margin-bottom:18px;color:#80602e;font-size:12px;font-weight:600}
.dot{width:7px;height:7px;flex:0 0 7px;border-radius:50%;background:#c58a36}
h1{max-width:430px;margin:0 0 15px;color:var(--navy);font-size:clamp(27px,5vw,34px);font-weight:650;line-height:1.2;letter-spacing:-.035em}
.message{margin:0;color:var(--muted);font-size:15px;line-height:1.75;overflow-wrap:anywhere}
.return{margin-top:27px;padding:16px 18px;border:1px solid var(--line);border-left:3px solid var(--teal);border-radius:5px;background:#fafbfc}
.return-label{display:block;margin-bottom:5px;color:#788596;font-size:10px;font-weight:700;letter-spacing:.09em;text-transform:uppercase}
.return-value{display:block;color:var(--navy);font-size:14px;font-weight:600;line-height:1.5;overflow-wrap:anywhere}
.footer{margin-top:30px;padding-top:18px;border-top:1px solid #edf0f3;color:#8a95a3;font-size:11px;line-height:1.6}
@media(max-width:480px){body{padding:16px}main{padding:28px 23px;border-radius:10px}.eyebrow{margin-bottom:20px}h1{font-size:28px}.message{font-size:14px}.return{margin-top:23px;padding:14px 15px}}
</style>
</head>
<body>
<main>
    <p class="eyebrow">EIS Digital Services</p>
    <div class="status"><span class="dot" aria-hidden="true"></span><span>Maintenance in progress</span></div>
    <h1>We’ll be back soon.</h1>
    <p class="message">${message}</p>
    ${returnText ? `<div class="return"><span class="return-label">Expected return</span><span class="return-value">${escapeHTML(returnText)}</span></div>` : ""}
    <div class="footer">We appreciate your patience while we complete this work.</div>
</main>
</body>
</html>`;
}
async function readSiteLogo(request) {
    const cacheKey = new Request(new URL("/__eis-internal/site-logo-cache", request.url).toString());
    try {
        if (typeof caches !== "undefined" && caches.default) {
            const cached = await caches.default.match(cacheKey);
            if (cached) return await cached.text();
        }
    } catch (_) {}

    try {
        const response = await fetch(SUPABASE_URL + "/rest/v1/site_settings?select=setting_value&setting_key=eq.site_logo", {
            headers: { "apikey": SUPABASE_PUBLIC_KEY, "Authorization": "Bearer " + SUPABASE_PUBLIC_KEY, "Accept": "application/json" }
        });
        if (!response.ok) return "";
        const rows = await response.json();
        const value = rows?.[0]?.setting_value;
        const parsed = typeof value === "string" ? (() => { try { return JSON.parse(value); } catch (_) { return value; } })() : value;
        const logoUrl = typeof parsed === "string" ? parsed : (parsed?.url || parsed?.publicUrl || parsed?.public_url || "");
        const safeLogoUrl = String(logoUrl || "").toLowerCase().startsWith("https://") ? String(logoUrl) : "";
        if (typeof caches !== "undefined" && caches.default) {
            await caches.default.put(cacheKey, new Response(safeLogoUrl, { headers: { "Content-Type": "text/plain", "Cache-Control": "public, max-age=60" } }));
        }
        return safeLogoUrl;
    } catch (error) {
        console.warn("EIS maintenance logo could not be loaded:", error);
        return "";
    }
}

async function readMaintenanceStatus(request) {
    const cacheKey = new Request(new URL("/__eis-internal/maintenance-status-cache", request.url).toString());
    try {
        if (typeof caches !== "undefined" && caches.default) {
            const cached = await caches.default.match(cacheKey);
            if (cached) return await cached.json();
        }
    } catch (_) {}

    const response = await fetch(STATUS_ENDPOINT, {
        headers: {
            "apikey": SUPABASE_PUBLIC_KEY,
            "Authorization": "Bearer " + SUPABASE_PUBLIC_KEY,
            "Accept": "application/json"
        }
    });
    if (!response.ok) throw new Error("Maintenance status unavailable");
    const rows = await response.json();
    const status = Array.isArray(rows) ? rows[0] : null;
    if (!status) throw new Error("Maintenance status row missing");

    try {
        if (typeof caches !== "undefined" && caches.default) {
            await caches.default.put(cacheKey, new Response(JSON.stringify(status), {
                headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3" }
            }));
        }
    } catch (_) {}
    return status;
}

export async function onRequest(context) {
    const url = new URL(context.request.url);
    const path = url.pathname.toLowerCase();

    // Keep the administrator workspace and the payment provider's webhook online.
    if (path === "/admin.html" || path === "/admin" || path.startsWith("/admin/") || path === "/api/paystack/webhook") {
        return context.next();
    }

    // Allows administrators to reach the existing sign-in page during maintenance.
    if ((path === "/index.html" || path === "/") && url.searchParams.get("admin_access") === "1") {
        return context.next();
    }

    try {
        const status = await readMaintenanceStatus(context.request);
        if (status.maintenance_enabled !== true) return context.next();

        const headers = {
            "Cache-Control": "no-store, max-age=0",
            "Retry-After": "60",
            "X-Robots-Tag": "noindex, nofollow"
        };
        if (path.startsWith("/api/")) {
            return new Response(JSON.stringify({
                error: "maintenance_mode",
                message: status.maintenance_message || "The website is temporarily unavailable while maintenance is in progress."
            }), {
                status: 503,
                headers: { ...headers, "Content-Type": "application/json; charset=utf-8" }
            });
        }
        const logoUrl = await readSiteLogo(context.request);
        return new Response(maintenancePage(status, logoUrl), {
            status: 503,
            headers: { ...headers, "Content-Type": "text/html; charset=utf-8" }
        });
    } catch (error) {
        // Fail open if the status service is unreachable; never take the site offline by accident.
        console.error("EIS maintenance check failed:", error);
        return context.next();
    }
}
