import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const FIELD_MAP: Record<string, string[]> = {
  "kegow_acc_number": ["kegow acc number", "kegow account number", "kegow acc no"],
  "agent_location_state": ["agent location", "agent location state"],
  "bvn_no": ["bvn no", "bvn number", "bvn"],
  "bank_name": ["bank name"],
  "account_no": ["account no", "account number"],
  "account_name": ["account name"],
  "agent_first_name": ["agent first name", "first name"],
  "middle_name": ["middle name"],
  "last_name": ["last name", "surname"],
  "email": ["email"],
  "alternative_email": ["alternative email", "alternate email"],
  "phone": ["phone no", "phone number", "phone"],
  "alternative_phone_no": ["alternative phone no", "alternative phone number", "alternate phone"],
  "home_address": ["home address", "residential address"],
  "state_of_residence": ["state of residence", "residence state"],
  "date_of_birth": ["date of birth", "dob"],
  "local_govt": ["local govt", "local government", "lga"],
  "geo_political_zone": ["geo political zone", "geopolitical zone", "political zone"],
};

const normalize = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function htmlText(value: string) {
  return value.replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'").replace(/\s+/g, " ").trim();
}

function findEntries(html: string) {
  const entries = new Map<string, string>();
  const blocks = html.match(/<div[^>]+role=["']listitem["'][^>]*>[\s\S]*?(?=<div[^>]+role=["']listitem["']|<\/form>)/gi) || [];
  for (const block of blocks) {
    const ids = [...block.matchAll(/name=["'](entry\.\d+)["']/gi)].map(m => m[1]);
    if (!ids.length) continue;
    const title = htmlText(block).slice(0, 300);
    for (const id of ids) entries.set(normalize(title), id);
  }
  // Fallback: use input aria labels and their containing nearby markup.
  if (!entries.size) {
    const re = /<[^>]+name=["'](entry\.\d+)["'][^>]*>/gi;
    for (const match of html.matchAll(re)) {
      const start = Math.max(0, (match.index || 0) - 900);
      const snippet = html.slice(start, (match.index || 0) + 500);
      const label = snippet.match(/aria-label=["']([^"']+)["']/i)?.[1]
        || snippet.match(/<label[^>]*>([\s\S]*?)<\/label>/i)?.[1]
        || "";
      if (label) entries.set(normalize(htmlText(label)), match[1]);
    }
  }
  return entries;
}

function resolveEntry(entries: Map<string, string>, aliases: string[]) {
  for (const alias of aliases) {
    const wanted = normalize(alias);
    for (const [label, id] of entries) {
      if (label === wanted || label.startsWith(wanted + " ") || wanted.startsWith(label + " ")) return id;
    }
  }
  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { ...cors, "Content-Type": "application/json" },
  });
  if (req.method !== "POST") return json({ success: false, error: "Method not allowed." }, 405);

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ success: false, error: "Sign in is required." }, 401);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const token = authHeader.slice(7);
  const authClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !userData.user) return json({ success: false, error: "Your session is invalid or expired." }, 401);

  const admin = createClient(url, serviceKey);
  const { data: profile } = await admin.from("profiles").select("role").eq("id", userData.user.id).maybeSingle();
  if (!["admin", "super_admin"].includes(String(profile?.role || "").toLowerCase())) {
    return json({ success: false, error: "Administrator access is required." }, 403);
  }

  let body: { application_id?: string };
  try { body = await req.json(); } catch { return json({ success: false, error: "Invalid request." }, 400); }
  const appId = String(body.application_id || "");
  if (!/^[0-9a-f-]{36}$/i.test(appId)) return json({ success: false, error: "Invalid application." }, 400);

  const { data: app, error: appError } = await admin.from("applications")
    .select("id,form_data,service_name,created_at").eq("id", appId).maybeSingle();
  if (appError || !app) return json({ success: false, error: "Application not found." }, 404);
  if (!/bvn/i.test(String(app.service_name || ""))) return json({ success: false, error: "This transfer is only available for BVN applications." }, 400);

  const { data: setting } = await admin.from("site_settings").select("setting_value")
    .eq("setting_key", "google_form_url").maybeSingle();
  const formUrl = typeof setting?.setting_value === "string"
    ? setting.setting_value
    : setting?.setting_value?.url;
  if (!formUrl) return json({ success: false, error: "Add the Google Form link in Site Settings first." }, 400);

  let parsed: URL;
  try { parsed = new URL(formUrl); } catch { return json({ success: false, error: "The saved Google Form link is invalid." }, 400); }
  if (parsed.hostname !== "docs.google.com" || !parsed.pathname.includes("/forms/")) {
    return json({ success: false, error: "Use a Google Forms link from docs.google.com." }, 400);
  }

  const { data: existing } = await admin.from("google_form_transfers").select("status")
    .eq("application_id", appId).maybeSingle();
  if (existing?.status === "sent") return json({ success: false, already_sent: true, error: "This application has already been sent." }, 409);
  if (existing?.status === "sending") return json({ success: false, error: "This application is already being sent. Please wait." }, 409);

  const reference = "EIS-" + app.id.toUpperCase();
  const { error: claimError } = await admin.from("google_form_transfers").upsert({
    application_id: appId, application_reference: reference, status: "sending",
    attempted_by: userData.user.id, attempted_at: new Date().toISOString(),
    sent_at: null, response_status: null, error_message: null,
  }, { onConflict: "application_id" });
  if (claimError) return json({ success: false, error: "Could not reserve this transfer. Please retry." }, 409);

  try {
    const page = await fetch(formUrl, { redirect: "follow" });
    if (!page.ok) throw new Error("Google Form could not be opened. Check that the link is public and accepts responses.");
    const formHtml = await page.text();
    const entries = findEntries(formHtml);
    const formData = typeof app.form_data === "string" ? JSON.parse(app.form_data) : (app.form_data || {});
    const missing: string[] = [];
    const params = new URLSearchParams();
    for (const [key, aliases] of Object.entries(FIELD_MAP)) {
      const value = formData[key];
      if (value === undefined || value === null || String(value).trim() === "") {
        if (key !== "middle_name") missing.push(aliases[0]);
        continue;
      }
      const entry = resolveEntry(entries, aliases);
      if (!entry) { missing.push(aliases[0] + " (Google Form question not matched)"); continue; }
      params.append(entry, String(value));
    }
    const referenceEntry = resolveEntry(entries, ["application reference", "application reference number", "reference"]);
    if (!referenceEntry) missing.push("Application Reference (Google Form question not matched)");
    else params.append(referenceEntry, reference);

    if (missing.length) throw new Error("Google Form questions could not be matched: " + missing.join(", ") + ". Check the question titles in the form.");
    const actionMatch = formHtml.match(/<form[^>]+action=["']([^"']*formResponse[^"']*)["']/i);
    const action = actionMatch?.[1] ? new URL(actionMatch[1], page.url).toString() : page.url.replace(/\/viewform(?:\?.*)?$/, "/formResponse");
    const response = await fetch(action, {
      method: "POST", redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "Referer": page.url },
      body: params.toString(),
    });
    if (!(response.status >= 200 && response.status < 400)) throw new Error("Google Forms rejected the submission (HTTP " + response.status + ").");
    await admin.from("google_form_transfers").update({
      status: "sent", sent_at: new Date().toISOString(), response_status: response.status, error_message: null,
    }).eq("application_id", appId);
    return json({ success: true, reference, message: "Application sent to Google Forms." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Transfer failed.";
    await admin.from("google_form_transfers").update({
      status: "failed", response_status: null, error_message: message.slice(0, 500),
    }).eq("application_id", appId);
    return json({ success: false, error: message }, 422);
  }
});
