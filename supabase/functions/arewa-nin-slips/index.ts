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

    // Provider catalog includes account-specific wholesale rates; restrict it to administrators.
    const profileResponse = await fetch(
      `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role`,
      { headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` } },
    );
    if (!profileResponse.ok) {
      return json({ success: false, error: "Could not confirm administrator access." }, 500);
    }
    const profiles = await profileResponse.json();
    if (!["admin", "super_admin"].includes(String(profiles[0]?.role || ""))) {
      return json({ success: false, error: "Administrator access is required." }, 403);
    }

    let body: { action?: string };
    try {
      body = await req.json();
    } catch {
      return json({ success: false, error: "Invalid request body." }, 400);
    }

    if (body?.action !== "catalog") {
      return json({
        success: false,
        error: "This endpoint currently supports provider catalog checks only. Paid slip generation is not enabled yet.",
      }, 409);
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
