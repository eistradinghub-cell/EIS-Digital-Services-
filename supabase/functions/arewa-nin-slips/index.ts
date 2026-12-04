import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed." }, 405);

  try {
    const authHeader = req.headers.get("Authorization") || "";
    const accessToken = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    if (!accessToken) return json({ success: false, error: "Authentication required." }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const apiToken = Deno.env.get("AREWASMART_API_TOKEN");
    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return json({ success: false, error: "Supabase server configuration is incomplete." }, 500);
    }
    if (!apiToken) {
      return json({ success: false, error: "Arewa Smart provider secret is not configured." }, 503);
    }

    const authResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
    });
    if (!authResponse.ok) return json({ success: false, error: "Please sign in again." }, 401);
    const user = await authResponse.json();

    // Provider catalog and wallet diagnostics expose account-specific wholesale data; restrict them to super administrators.
    const profileResponse = await fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`,
      { headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` } },
    );
    if (!profileResponse.ok) {
      return json({ success: false, error: "Could not confirm administrator access." }, 500);
    }
    const profiles = await profileResponse.json();
    if (String(profiles[0]?.role || "").toLowerCase() !== "super_admin") {
      return json({ success: false, error: "Super administrator access is required." }, 403);
    }

    let body: { action?: string };
    try {
      body = await req.json();
    } catch {
      return json({ success: false, error: "Invalid request body." }, 400);
    }

    if (body?.action === "account_check") {
      // Safe, read-only diagnostics: these endpoints never debit the provider wallet.
      // Keep the response admin-only because it contains wholesale prices and account balance.
      const endpoints = [
        { key: "wallet", url: "https://api.arewasmart.com.ng/api/v1/wallet/balance" },
        { key: "prices", url: "https://api.arewasmart.com.ng/api/v1/prices" },
      ] as const;

      const checks = await Promise.all(endpoints.map(async (endpoint) => {
        try {
          const response = await fetch(endpoint.url, {
            method: "GET",
            headers: { Authorization: `Bearer ${apiToken}`, Accept: "application/json" },
            signal: AbortSignal.timeout(15000),
          });
          const text = await response.text();
          let data: unknown;
          try {
            data = JSON.parse(text);
          } catch {
            return { endpoint: endpoint.key, ok: false, http_status: response.status, error: "Provider returned an unreadable response." };
          }
          const payload = data && typeof data === "object" ? data as Record<string, unknown> : {};
          return {
            endpoint: endpoint.key,
            ok: response.ok && (payload.status === "success" || payload.status === true),
            http_status: response.status,
            data: response.ok ? data : undefined,
            error: response.ok ? undefined : String(payload.message || "Provider request failed.").slice(0, 240),
          };
        } catch (error) {
          return {
            endpoint: endpoint.key,
            ok: false,
            error: error instanceof Error && error.name === "TimeoutError"
              ? "Provider request timed out."
              : "Provider endpoint could not be reached.",
          };
        }
      }));

      return json({
        success: checks.every((check) => check.ok),
        provider: "Arewa Smart",
        checked_at: new Date().toISOString(),
        checks,
        note: "Read-only account and pricing checks. No provider transaction was submitted.",
      });
    }

    if (body?.action !== "catalog") {
      return json({
        success: false,
        error: "Supported actions are account_check and catalog. Paid customer fulfilment is not enabled.",
      }, 400);
    }

    const providerResponse = await fetch("https://api.arewasmart.com.ng/api/v1/slips", {
      method: "GET",
      headers: { Authorization: `Bearer ${apiToken}`, Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });

    const providerText = await providerResponse.text();
    let providerData: unknown;
    try {
      providerData = JSON.parse(providerText);
    } catch {
      return json({
        success: false,
        error: "Arewa Smart returned an unreadable response.",
        provider_http_status: providerResponse.status,
      }, 502);
    }

    if (!providerResponse.ok) {
      const message = typeof providerData === "object" && providerData !== null
        ? String((providerData as Record<string, unknown>).message || "Provider catalog request failed.")
        : "Provider catalog request failed.";
      return json({
        success: false,
        error: message.slice(0, 240),
        provider_http_status: providerResponse.status,
      }, 502);
    }

    return json({ success: true, provider: "Arewa Smart", catalog: providerData });
  } catch (error) {
    const message = error instanceof Error && error.name === "TimeoutError"
      ? "Arewa Smart did not respond in time."
      : "The provider catalog could not be loaded.";
    return json({ success: false, error: message }, 502);
  }
});
