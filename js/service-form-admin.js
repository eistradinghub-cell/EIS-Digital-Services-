import { supabase } from "./supabase.js";

const $ = id => document.getElementById(id);
let services = [];
let activeRole = "";

const ALLOWED_TYPES = ["text", "email", "tel", "number", "date", "textarea", "select"];

function notice(message, type = "success") {
    const box = $("service-form-builder-access");
    if (!box) return;
    box.textContent = message;
    box.className = "admin-settings-notice" + (type === "error" ? " error" : " success");
    box.hidden = false;
}

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    })[char]);
}

function makeFieldRow(field = {}) {
    const row = document.createElement("div");
    row.className = "service-form-field-row";
    row.innerHTML = `
        <div class="service-form-field-grid">
            <label>Field label<input class="admin-form-input" data-field-label maxlength="100" value="${escapeHTML(field.label || "")}" placeholder="e.g. Full name"></label>
            <label>Field key<input class="admin-form-input" data-field-key maxlength="60" value="${escapeHTML(field.name || "")}" placeholder="e.g. full_name"></label>
            <label>Input type<select class="admin-form-input" data-field-type>${ALLOWED_TYPES.map(type => `<option value="${type}" ${field.type === type ? "selected" : ""}>${type}</option>`).join("")}</select></label>
            <label class="service-form-required"><input type="checkbox" data-field-required ${field.required ? "checked" : ""}> Required</label>
        </div>
        <label class="service-form-options-label">Options (select fields only, one per line)
            <textarea class="admin-form-input" data-field-options rows="2" placeholder="Option one&#10;Option two">${escapeHTML(Array.isArray(field.options) ? field.options.join("\n") : "")}</textarea>
        </label>
        <button type="button" class="admin-small-button danger" data-remove-form-field>Remove field</button>
    `;
    row.querySelector("[data-field-type]").addEventListener("change", () => {
        row.querySelector("[data-field-options]").closest("label").hidden =
            row.querySelector("[data-field-type]").value !== "select";
    });
    row.querySelector("[data-field-options]").closest("label").hidden = (field.type || "text") !== "select";
    row.querySelector("[data-remove-form-field]").addEventListener("click", () => row.remove());
    return row;
}

function renderFields(schema) {
    const container = $("service-form-fields");
    if (!container) return;
    container.replaceChildren();
    (Array.isArray(schema) ? schema : []).forEach(field => container.append(makeFieldRow(field)));
    if (!container.children.length) {
        const empty = document.createElement("p");
        empty.className = "admin-form-help";
        empty.textContent = "No custom fields configured. The existing service form remains unchanged.";
        container.append(empty);
    }
}

function selectedService() {
    return services.find(item => item.id === $("form-builder-service")?.value) || null;
}

async function loadSelectedSchema() {
    const service = selectedService();
    if (!service) {
        renderFields([]);
        return;
    }
    const { data, error } = await supabase
        .from("services")
        .select("id,name,form_schema,form_schema_version")
        .eq("id", service.id)
        .single();
    if (error) throw error;
    service.form_schema = Array.isArray(data.form_schema) ? data.form_schema : [];
    service.form_schema_version = data.form_schema_version || 1;
    renderFields(service.form_schema);
}

function collectSchema() {
    const rows = [...($("service-form-fields")?.querySelectorAll(".service-form-field-row") || [])];
    const schema = [];
    const keys = new Set();
    for (const row of rows) {
        const label = row.querySelector("[data-field-label]").value.trim();
        const name = row.querySelector("[data-field-key]").value.trim().toLowerCase();
        const type = row.querySelector("[data-field-type]").value;
        const required = row.querySelector("[data-field-required]").checked;
        const options = row.querySelector("[data-field-options]").value
            .split(/\r?\n/).map(value => value.trim()).filter(Boolean);
        if (!label || !/^[a-z][a-z0-9_]{1,59}$/.test(name)) {
            throw new Error("Each field needs a label and a valid key (lowercase letters, numbers and underscores).");
        }
        if (!ALLOWED_TYPES.includes(type)) throw new Error("An unsupported field type was selected.");
        if (keys.has(name)) throw new Error("Field keys must be unique within a form.");
        if (type === "select" && options.length < 2) throw new Error("Select fields need at least two options.");
        if (type !== "select" && options.length) throw new Error("Options are only allowed for select fields.");
        keys.add(name);
        schema.push({ name, label, type, required, ...(type === "select" ? { options } : {}) });
    }
    if (schema.length > 40) throw new Error("A service form can contain up to 40 fields.");
    return schema;
}

async function saveSchema() {
    const service = selectedService();
    if (!service) throw new Error("Choose a service first.");
    const schema = collectSchema();
    const button = $("service-form-save");
    button.disabled = true;
    button.textContent = "Saving...";
    try {
        const { error } = await supabase
            .from("services")
            .update({
                form_schema: schema,
                form_schema_version: Number(service.form_schema_version || 1) + 1
            })
            .eq("id", service.id);
        if (error) throw error;
        service.form_schema = schema;
        service.form_schema_version = Number(service.form_schema_version || 1) + 1;
        notice("The form configuration has been saved.");
        renderFields(schema);
    } finally {
        button.disabled = false;
        button.textContent = "Save form";
    }
}

async function initialize() {
    const panel = $("service-form-builder-panel");
    if (!panel) return;
    try {
        const { data: { user }, error: authError } = await supabase.auth.getUser();
        if (authError) throw authError;
        if (!user) throw new Error("Please sign in again.");
        const { data: profile, error: profileError } = await supabase
            .from("profiles").select("role").eq("id", user.id).single();
        if (profileError) throw profileError;
        activeRole = String(profile?.role || "").toLowerCase();
        if (activeRole !== "super_admin") {
            $("service-form-builder").hidden = true;
            notice("Only the Super Admin can configure service application forms.", "error");
            return;
        }
        const { data, error } = await supabase
            .from("services")
            .select("id,name,price,form_schema,form_schema_version")
            .order("created_at", { ascending: false });
        if (error) throw error;
        services = data || [];
        const select = $("form-builder-service");
        select.replaceChildren();
        services.forEach(service => {
            const option = document.createElement("option");
            option.value = service.id;
            option.textContent = service.name;
            select.append(option);
        });
        $("service-form-builder").hidden = false;
        if (!services.length) {
            notice("Add a service before configuring its application form.", "error");
            return;
        }
        await loadSelectedSchema();
        select.addEventListener("change", async () => {
            try { await loadSelectedSchema(); }
            catch (error) { notice(error.message || "Unable to load this form.", "error"); }
        });
        $("service-form-add-field").addEventListener("click", () => {
            $("service-form-fields").querySelector("p")?.remove();
            $("service-form-fields").append(makeFieldRow());
        });
        $("service-form-save").addEventListener("click", async () => {
            try { await saveSchema(); }
            catch (error) { notice(error.message || "Unable to save the form.", "error"); }
        });
        notice("Choose a service and add the fields customers should complete.");
    } catch (error) {
        console.error("Service form builder:", error);
        notice(error.message || "Unable to load the service form builder.", "error");
    }
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
} else {
    initialize();
}
