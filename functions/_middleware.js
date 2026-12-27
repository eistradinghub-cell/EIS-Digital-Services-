const SUPABASE_URL = "https://mbihyrbfeatcynspzune.supabase.co";
const SUPABASE_PUBLIC_KEY = "sb_publishable_alh5WL2JbOK6yW_5z5Fq4A_kJQHWt1-";
const STATUS_ENDPOINT = SUPABASE_URL + "/rest/v1/site_runtime_status?select=maintenance_enabled,maintenance_message,expected_return_at&id=eq.true";

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
}

function maintenancePage(status, logoUrl = "") {
    const message = escapeHTML(status.maintenance_message || "We are carrying out scheduled maintenance. Please check back shortly.");
    const returnAt = status.expected_return_at ? new Date(status.expected_return_at) : null;
    const returnText = returnAt && !Number.isNaN(returnAt.getTime())
        ? returnAt.toLocaleString("en-NG", {
            day: "numeric", month: "long", year: "numeric",
            hour: "numeric", minute: "2-digit", hour12: true
        })
        : "";
    const safeLogoUrl = /^https:\/\//i.test(String(logoUrl || "")) ? escapeHTML(logoUrl) : "";
    const brandMark = safeLogoUrl
        ? `<img class="brand-logo" src="${safeLogoUrl}" alt="EIS Digital Services">`
        : `<span class="mark" aria-hidden="true">EIS</span>`;

    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#10233f">
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="refresh" content="60">
<title>Scheduled Maintenance | EIS Digital Services</title>
<style>
:root{color-scheme:light;--navy:#14274e;--teal:#16857a;--muted:#65758a}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:28px 18px;background:radial-gradient(ellipse at 12% 8%,rgba(22,133,122,.13),transparent 34%),radial-gradient(ellipse at 90% 92%,rgba(40,100,232,.10),transparent 36%),#f3f6fa;color:var(--navy);font-family:Inter,"Segoe UI",Arial,sans-serif}
main{position:relative;isolation:isolate;overflow:hidden;width:min(100%,620px);padding:clamp(28px,6vw,54px);border:1px solid rgba(211,222,232,.9);border-radius:26px;background:rgba(255,255,255,.96);box-shadow:0 28px 80px rgba(20,39,78,.12),0 3px 12px rgba(20,39,78,.04);text-align:center}
main:before{content:"";position:absolute;z-index:-1;top:0;left:0;right:0;height:5px;background:linear-gradient(90deg,#116b61,#16857a 48%,#62b9a9)}
.brand{display:inline-flex;align-items:center;justify-content:center;gap:12px;margin-bottom:34px;color:var(--navy);font-size:17px;font-weight:780;letter-spacing:-.025em}
.brand-logo{display:block;width:46px;height:46px;object-fit:contain;border-radius:12px}
.mark{display:grid;place-items:center;width:46px;height:46px;border-radius:14px;background:linear-gradient(145deg,#16857a,#116b61);color:#fff;font-size:15px;font-weight:850;letter-spacing:.04em;box-shadow:0 7px 18px rgba(22,133,122,.2)}
.illustration{display:grid;place-items:center;width:104px;height:104px;margin:0 auto 23px;border:1px solid #d9eee9;border-radius:30px;background:linear-gradient(145deg,#effaf7,#e7f3f4);color:var(--teal);box-shadow:inset 0 1px 0 rgba(255,255,255,.9)}
.illustration svg{width:54px;height:54px;display:block}
.status{display:inline-flex;align-items:center;gap:9px;margin-bottom:17px;padding:8px 13px;border:1px solid #f1dfc8;border-radius:30px;background:#fff8ef;color:#98602a;font-size:11px;font-weight:800;letter-spacing:.075em;text-transform:uppercase}
.dot{position:relative;width:8px;height:8px;flex:0 0 8px;border-radius:50%;background:#d99543;box-shadow:0 0 0 4px rgba(217,149,67,.13)}
h1{max-width:460px;margin:0 auto 13px;color:var(--navy);font-size:clamp(29px,5.4vw,40px);font-weight:780;line-height:1.13;letter-spacing:-.045em}
.description{max-width:440px;margin:0 auto;color:var(--muted);font-size:15px;line-height:1.8;overflow-wrap:anywhere}
.return{display:flex;align-items:center;gap:14px;margin:27px auto 0;padding:16px 18px;border:1px solid #dcece8;border-radius:15px;background:linear-gradient(135deg,#f4fbf9,#f8fbfd);text-align:left}
.return-icon{display:grid;place-items:center;width:40px;height:40px;flex:0 0 40px;border-radius:12px;background:#e3f3ef;color:#16857a}
.return-icon svg{width:20px;height:20px}
.return-copy{min-width:0;color:#536b70;font-size:13px;line-height:1.5}
.return-copy strong{display:block;margin-bottom:3px;color:var(--navy);font-size:12px;font-weight:750}
.return-copy span{overflow-wrap:anywhere}
.reassurance{display:flex;align-items:center;justify-content:center;gap:9px;margin:27px 0 0;color:#607286;font-size:12px;line-height:1.6}
.reassurance svg{width:17px;height:17px;flex:0 0 17px;color:var(--teal)}
.footer{margin-top:29px;padding-top:20px;border-top:1px solid #edf1f5;color:#98a4b1;font-size:11px;letter-spacing:.015em}
@media(max-width:480px){body{padding:16px 13px}main{padding:30px 21px 25px;border-radius:22px}.brand{margin-bottom:29px;font-size:15px}.brand-logo,.mark{width:42px;height:42px}.illustration{width:88px;height:88px;border-radius:26px;margin-bottom:20px}.illustration svg{width:47px;height:47px}.description{font-size:14px;line-height:1.75}.return{margin-top:23px;padding:14px}.reassurance{align-items:flex-start;text-align:left;margin-top:23px}}
@media(prefers-reduced-motion:no-preference){.dot{animation:status-pulse 2.2s ease-out infinite}@keyframes status-pulse{0%{box-shadow:0 0 0 0 rgba(217,149,67,.28)}70%{box-shadow:0 0 0 7px rgba(217,149,67,0)}100%{box-shadow:0 0 0 0 rgba(217,149,67,0)}}}
</style>
</head>
<body>
<main>
    <div class="brand">${brandMark}<span>EIS Digital Services</span></div>
    <div class="illustration" aria-hidden="true">
        <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M36.8 11.8a15.2 15.2 0 0 0-18.4 18.4L9.2 39.4a6.2 6.2 0 0 0 8.8 8.8l9.2-9.2a15.2 15.2 0 0 0 18.4-18.4l-9.2 9.2-8-8 8.4-8Z" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="m43 43 4 4 8-9" stroke="#16857a" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
    </div>
    <div class="status"><span class="dot"></span> Scheduled maintenance</div>
    <h1>We’re making things better.</h1>
    <p class="description">${message}</p>
    ${returnText ? `<div class="return"><span class="return-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.7"/><path d="M12 7v5l3.2 2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="return-copy"><strong>Expected return</strong><span>${escapeHTML(returnText)}</span></span></div>` : ""}
    <div class="reassurance"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3 19 6v5.2c0 4.5-2.8 7.8-7 9.8-4.2-2-7-5.3-7-9.8V6l7-3Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m9 12 2 2 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Your account and submitted information remain safe.</span></div>
    <div class="footer">Thank you for your patience · EIS Digital Services</div>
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
