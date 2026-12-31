import { supabase } from "../../supabase.js";

const BUCKET = "verification-templates";
const SETTINGS_KEY = "nin_slip_template_library";
const SERVICES = [
  { code: "S701", key: "S701", name: "Regular NIN Slip", description: "Regular verification slip" },
  { code: "S702", key: "S702", name: "Standard NIN Slip", description: "Standard identity slip" },
  { code: "S703", key: "S703", name: "Premium NIN Slip", description: "Premium identity slip" },
  { code: "S704", key: "S704", name: "VNIN Slip", description: "Virtual NIN slip" }
];
const root = document.getElementById("nin-template-library-root");
if (root) initialise();

let currentUser = null;
let templates = {};
let busy = false;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}
function status(message, isError = false) {
  const node = document.getElementById("nin-template-library-status");
  if (!node) return;
  node.textContent = message;
  node.dataset.state = isError ? "error" : "success";
}
function formatDate(value) {
  if (!value) return "Date not available";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date not available" :
    date.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
}
function fileKind(mime) {
  return mime === "application/pdf" ? "PDF reference" : "Image template";
}
async function readSettings() {
  const { data, error } = await supabase.from("site_settings")
    .select("setting_value").eq("setting_key", SETTINGS_KEY).maybeSingle();
  if (error) throw error;
  let value = data?.setting_value;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { value = {}; }
  }
  templates = value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
async function initialise() {
  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    currentUser = sessionData?.session?.user;
    if (!currentUser) throw new Error("Sign in as the Super Admin to manage templates.");
    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("role").eq("id", currentUser.id).single();
    if (profileError) throw profileError;
    if (String(profile?.role || "").toLowerCase() !== "super_admin") {
      root.innerHTML = '<p class="ntl-denied">Only the Super Admin can manage NIN slip templates.</p>';
      return;
    }
    await readSettings();
    render();
    document.getElementById("nin-template-refresh")?.addEventListener("click", refresh);
  } catch (error) {
    root.innerHTML = '<p class="ntl-error">Template library could not be opened. Refresh this section or sign in again.</p>';
    console.error("NIN template library initialisation failed:", error);
  }
}
async function refresh() {
  const button = document.getElementById("nin-template-refresh");
  if (button) { button.disabled = true; button.textContent = "Refreshing…"; }
  try { await readSettings(); await render(); status("Template library refreshed."); }
  catch (error) { status(error.message || "Could not refresh templates.", true); }
  finally { if (button) { button.disabled = false; button.textContent = "Refresh"; } }
}
async function render() {
  if (!root) return;
  const cards = await Promise.all(SERVICES.map(async service => {
    const saved = templates[service.key];
    const accept = ["S701", "S702", "S703"].includes(service.code)
      ? ".png,.jpg,.jpeg,image/png,image/jpeg"
      : ".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp";
    let previewUrl = "";
    if (saved?.path) {
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(saved.path, 600);
      if (!error) previewUrl = data?.signedUrl || "";
    }
    const preview = saved?.mimeType?.startsWith("image/")
      ? (previewUrl ? '<img class="ntl-thumb" src="' + escapeHtml(previewUrl) + '" alt="' + service.name + ' template preview">' : '<span class="ntl-file-icon">IMG</span>')
      : '<span class="ntl-file-icon ntl-file-icon--pdf">PDF</span>';
    return `
      <article class="ntl-card" data-template-code="${service.code}">
        <div class="ntl-card-top">
          <span class="ntl-code">${service.code}</span>
          <span class="ntl-state ${saved?.path ? "is-ready" : "is-empty"}">${saved?.path ? "Template saved" : "Awaiting template"}</span>
        </div>
        <div class="ntl-card-preview">${preview}</div>
        <div class="ntl-card-copy">
          <h3>${service.name}</h3>
          <p>${service.description}</p>
          ${saved?.path ? `<div class="ntl-file-meta"><strong>${escapeHtml(saved.filename || "Uploaded file")}</strong><small>${fileKind(saved.mimeType)} · ${(Number(saved.sizeBytes || 0) / 1024 / 1024).toFixed(2)} MB</small><small>Uploaded ${escapeHtml(formatDate(saved.uploadedAt))}</small></div>` : '<div class="ntl-file-meta"><small>No template has been uploaded for this slip yet.</small></div>'}
        </div>
        <div class="ntl-card-actions">
          <label class="ntl-upload-button" for="ntl-file-${service.code}">${saved?.path ? "Replace template" : "Choose template"}</label>
          <input id="ntl-file-${service.code}" data-upload-code="${service.code}" type="file" accept="${accept}" hidden>
          ${previewUrl ? '<a class="ntl-view-link" href="' + escapeHtml(previewUrl) + '" target="_blank" rel="noopener noreferrer">View file</a>' : ""}
          ${saved?.path ? '<button type="button" class="ntl-remove-button" data-remove-code="' + service.code + '">Remove</button>' : ""}
        </div>
      </article>`;
  }));
  root.innerHTML = cards.join("");
  root.querySelectorAll("[data-upload-code]").forEach(input => input.addEventListener("change", event => {
    const code = event.currentTarget.dataset.uploadCode;
    const file = event.currentTarget.files?.[0];
    if (file) uploadTemplate(code, file);
  }));
  root.querySelectorAll("[data-remove-code]").forEach(button => button.addEventListener("click", () => removeTemplate(button.dataset.removeCode, button)));
}
async function validateFile(file) {
  const allowed = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
  if (!allowed.includes(file.type)) throw new Error("Choose a PDF, PNG, JPG or WebP file.");
  if (!file.size || file.size > 15 * 1024 * 1024) throw new Error("File must be smaller than 15 MB.");
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const ascii = (...values) => values.every((value, index) => bytes[index] === value);
  const valid = file.type === "application/pdf" ? ascii(37,80,68,70,45) :
    file.type === "image/png" ? ascii(137,80,78,71,13,10,26,10) :
    file.type === "image/jpeg" ? ascii(255,216,255) :
    file.type === "image/webp" ? ascii(82,73,70,70) && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80 : false;
  if (!valid) throw new Error("The file contents do not match the selected file type.");
}
async function uploadTemplate(code, file) {
  if (busy) return;
  const service = SERVICES.find(item => item.code === code);
  if (!service) return;
  busy = true;
  try {
    if (["S701", "S702", "S703"].includes(code) && !["image/png", "image/jpeg"].includes(file.type)) {
      throw new Error("S701, S702 and S703 require a JPG or PNG image so the active PDF renderer can use the artwork.");
    }
    await validateFile(file);
    status("Uploading " + service.name + "…");
    const extension = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : file.type === "image/jpeg" ? "jpg" : "webp";
    const path = "nin/" + code.toLowerCase() + "/" + Date.now() + "-" + crypto.randomUUID() + "." + extension;
    const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, file, {
      contentType: file.type, upsert: false, cacheControl: "3600"
    });
    if (uploadError) throw uploadError;
    const previous = templates[code];
    const next = {
      ...templates,
      [code]: {
        path, filename: file.name, mimeType: file.type, sizeBytes: file.size,
        uploadedAt: new Date().toISOString(), uploadedBy: currentUser.id
      }
    };
    const { error: saveError } = await supabase.from("site_settings").upsert({
      setting_key: SETTINGS_KEY, setting_value: next,
      updated_at: new Date().toISOString(), updated_by: currentUser.id
    }, { onConflict: "setting_key" });
    if (saveError) {
      await supabase.storage.from(BUCKET).remove([path]).catch(() => null);
      throw saveError;
    }
    templates = next;
    if (previous?.path && previous.path.startsWith("nin/")) {
      await supabase.storage.from(BUCKET).remove([previous.path]);
    }
    await render();
    status(service.name + " template uploaded and saved securely.");
  } catch (error) {
    console.error("NIN template upload failed:", error);
    status(error.message || "Template upload failed.", true);
    await render();
  } finally { busy = false; }
}
async function removeTemplate(code, button) {
  if (busy || !templates[code]?.path) return;
  const service = SERVICES.find(item => item.code === code);
  if (!window.confirm("Remove the saved " + (service?.name || code) + " template?")) return;
  busy = true;
  if (button) { button.disabled = true; button.textContent = "Removing…"; }
  const saved = templates[code];
  try {
    const next = { ...templates };
    delete next[code];
    const { error } = await supabase.from("site_settings").upsert({
      setting_key: SETTINGS_KEY, setting_value: next,
      updated_at: new Date().toISOString(), updated_by: currentUser.id
    }, { onConflict: "setting_key" });
    if (error) throw error;
    templates = next;
    const { error: removeError } = await supabase.storage.from(BUCKET).remove([saved.path]);
    await render();
    status(removeError ? "Template assignment removed. The old file could not be deleted from storage." : (service?.name || code) + " template removed.");
  } catch (error) {
    status(error.message || "Could not remove template.", true);
    await render();
  } finally { busy = false; }
}
