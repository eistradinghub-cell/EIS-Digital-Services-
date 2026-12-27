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
        ? returnAt.toLocaleString("en-NG", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" })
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
<meta name="theme-color" content="#142d4e">
<meta name="robots" content="noindex,nofollow">
<meta http-equiv="refresh" content="60">
<title>Scheduled Maintenance | EIS Digital Services</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f4f7f8;color:#142d4e;font-family:Inter,Segoe UI,Arial,sans-serif}
main{width:min(100%,560px);padding:clamp(28px,6vw,48px);border:1px solid #e1e8eb;border-radius:18px;background:#fff;box-shadow:0 18px 55px rgba(20,45,78,.08);text-align:center}
.brand{display:inline-flex;align-items:center;gap:10px;margin-bottom:34px;font-size:17px;font-weight:750;letter-spacing:.01em}.mark{display:grid;place-items:center;width:38px;height:38px;border-radius:11px;background:#168477;color:white;font-weight:800}.brand-logo{display:block;width:42px;height:42px;object-fit:contain;border-radius:9px}
.status{display:inline-flex;align-items:center;gap:8px;margin-bottom:18px;padding:7px 11px;border-radius:20px;background:#fff5e9;color:#945318;font-size:11px;font-weight:750;letter-spacing:.07em;text-transform:uppercase}.dot{width:7px;height:7px;border-radius:50%;background:#d18a31}
h1{margin:0 0 14px;font-size:clamp(27px,5vw,36px);line-height:1.15;letter-spacing:-.035em}p{margin:0;color:#61717f;font-size:15px;line-height:1.75}
.return{margin-top:22px;padding:14px;border-radius:10px;background:#f4f8f7;color:#536c68;font-size:13px;line-height:1.5}.return strong{display:block;margin-bottom:3px;color:#142d4e}
.footer{margin-top:30px;padding-top:20px;border-top:1px solid #edf0f2;color:#89959e;font-size:12px}.admin{display:inline-block;margin-top:17px;color:#61717f;font-size:12px;text-decoration:none}.admin:hover{color:#168477}
</style>
</head>
<body>
<main>
<div class="brand">${brandMark}<span>EIS Digital Services</span></div>
<div class="status"><span class="dot"></span> Scheduled maintenance</div>
<h1>We’ll be back shortly.</h1>
<p>${message}</p>
${returnText ? `<div class="return"><strong>Expected return</strong>${escapeHTML(returnText)}</div>` : ""}
<div class="footer">Your submitted information remains safe. Thank you for your patience.</div>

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

const MAINTENANCE_SESSION_COOKIE = "__Host-eis-customer-session";

function getCookie(request, name) {
    const header = request.headers.get("Cookie") || "";
    const match = header.split(";").map(part => part.trim()).find(part => part.startsWith(name + "="));
    return match ? match.slice(name.length + 1) : "";
}

function cookieExpiry(accessToken) {
    try {
        const payload = accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        const claims = JSON.parse(atob(payload));
        const remaining = Number(claims.exp) - Math.floor(Date.now() / 1000);
        return Number.isFinite(remaining) ? Math.max(0, Math.min(remaining, 86400)) : 0;
    } catch (_) {
        return 0;
    }
}

async function getAuthenticatedRole(accessToken) {
    if (!accessToken || accessToken.length > 8192) {
        return { authenticated: false, role: "" };
    }

    try {
        const userResponse = await fetch(SUPABASE_URL + "/auth/v1/user", {
            headers: {
                "apikey": SUPABASE_PUBLIC_KEY,
                "Authorization": "Bearer " + accessToken,
                "Accept": "application/json"
            },
            cache: "no-store"
        });

        if (!userResponse.ok) return { authenticated: false, role: "" };

        const user = await userResponse.json();
        if (!user || !user.id || user.aud !== "authenticated" || user.is_anonymous === true) {
            return { authenticated: false, role: "" };
        }

        // Read the role from the protected profiles row using this verified user's
        // access token. Never trust URL parameters, local storage, or user metadata.
        const profileUrl = SUPABASE_URL + "/rest/v1/profiles?select=role&id=eq." + encodeURIComponent(user.id);
        const profileResponse = await fetch(profileUrl, {
            headers: {
                "apikey": SUPABASE_PUBLIC_KEY,
                "Authorization": "Bearer " + accessToken,
                "Accept": "application/json"
            },
            cache: "no-store"
        });

        if (!profileResponse.ok) {
            console.warn("EIS maintenance role lookup failed:", profileResponse.status);
            return { authenticated: true, role: "" };
        }

        const profiles = await profileResponse.json();
        const role = Array.isArray(profiles) && profiles[0]
            ? String(profiles[0].role || "").trim().toLowerCase()
            : "";

        return { authenticated: true, role };
    } catch (error) {
        console.warn("EIS maintenance authentication check failed:", error);
        return { authenticated: false, role: "" };
    }
}

async function handleMaintenanceSession(request) {
    const headers = {
        "Cache-Control": "no-store",
        "Vary": "Cookie"
    };

    if (request.method === "DELETE") {
        return new Response(null, {
            status: 204,
            headers: {
                ...headers,
                "Set-Cookie": MAINTENANCE_SESSION_COOKIE + "=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"
            }
        });
    }

    if (request.method !== "POST") {
        return new Response("Method Not Allowed", {
            status: 405,
            headers: { ...headers, "Allow": "POST, DELETE" }
        });
    }

    let body;
    try {
        body = await request.json();
    } catch (_) {
        return new Response("Invalid session payload", { status: 400, headers });
    }

    const accessToken = String(body?.access_token || "");
    const authContext = await getAuthenticatedRole(accessToken);
    if (!authContext.authenticated) {
        return new Response("Invalid session", { status: 401, headers });
    }

    const maxAge = cookieExpiry(accessToken);
    if (!maxAge) {
        return new Response("Expired session", { status: 401, headers });
    }

    return new Response(null, {
        status: 204,
        headers: {
            ...headers,
            "Set-Cookie": MAINTENANCE_SESSION_COOKIE + "=" + encodeURIComponent(accessToken) + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" + maxAge
        }
    });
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

    // Session bridge is available before the maintenance gate so login/logout can
    // establish or clear the server-verified customer session cookie.
    if (path === "/api/auth/session") {
        return handleMaintenanceSession(context.request);
    }

    // Keep the administrator workspace and the payment provider's webhook online.
    if (path === "/admin.html" || path === "/admin" || path.startsWith("/admin/") || path === "/api/paystack/webhook") {
        return context.next();
    }

    // Allow the explicit administrator sign-in route during maintenance.
    if ((path === "/index.html" || path === "/") && url.searchParams.get("admin_access") === "1") {
        return context.next();
    }

    // Static assets are never replaced by the maintenance document.
    if (/\.(?:css|js|mjs|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|otf|map)$/i.test(path)) return context.next();

    // Public visitors must always be able to reach the homepage and sign-in flow.
    const accessToken = getCookie(context.request, MAINTENANCE_SESSION_COOKIE);
    let verifiedAccessToken = "";
    try { verifiedAccessToken = decodeURIComponent(accessToken); } catch (_) {}
    if (!verifiedAccessToken) return context.next();

    const authContext = await getAuthenticatedRole(verifiedAccessToken);
    if (!authContext.authenticated) return context.next();

    // Super Admin must retain full access to the site and its APIs during maintenance.
    // This decision is based on the authenticated profiles row, never a client flag.
    if (authContext.role === "super_admin") return context.next();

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
