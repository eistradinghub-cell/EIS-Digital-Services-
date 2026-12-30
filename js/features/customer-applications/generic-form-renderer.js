/**
 * Customer application form renderer.
 *
 * This module owns only schema-driven form presentation. Payment, submission,
 * persistence, and provider workflows remain in the dashboard/application layer.
 */
export function renderGenericServiceForm(service, formData = {}, includeSensitive = false, dependencies = {}) {
    const {
        documentRef = globalThis.document,
        OptionCtor = globalThis.Option,
        showMessage = () => {},
        isBvnModificationService = () => false,
        isNinModificationService = () => false,
        loadNigeriaLgas = async () => [],
        populateLgaSelect = () => {},
        logger = console
    } = dependencies;
    const $ = id => documentRef?.getElementById(id) || null;
    const serviceName = String(service?.name || "");
    const form = $("generic-service-form");
    const grid = $("generic-service-form-grid");
    const title = $("generic-service-form-title");
    if (!form || !grid || !service) return false;
    const schema = Array.isArray(service.form_schema) ? service.form_schema : [];
    if (!schema.length) {
        showMessage("This service's application form has not been configured yet. Please contact support.", "err", "generic-service-form-msg");
        return false;
    }
    grid.replaceChildren();
    const isBvnModificationTitle = isBvnModificationService(serviceName);
    const isNinModificationTitle = isNinModificationService(serviceName);
    const isIdentityModificationTitle = isBvnModificationTitle || isNinModificationTitle;
    const isDobModificationTitle = /(?:date\s*of\s*birth|\bdob\b)/i.test(serviceName);
    const modificationTypeLabel = isDobModificationTitle ? "DOB" : "Name";
    title.textContent = isBvnModificationTitle
        ? "BVN " + modificationTypeLabel + " Mod. application"
        : isNinModificationTitle
            ? "NIN " + modificationTypeLabel + " Mod. application"
            : service.name + " application";
    title.classList.toggle("bvn-modification-form-title", isIdentityModificationTitle);
    form.querySelector(".bvn-modification-intro")?.remove();
    if (isIdentityModificationTitle) {
        const intro = documentRef.createElement("div");
        intro.className = "bvn-modification-intro";
        intro.setAttribute("role", "note");
        const identityName = isBvnModificationTitle ? "BVN" : "NIN";
        const guidance = isDobModificationTitle
            ? "Enter your current " + identityName + " details under Old Records, then provide the correct date of birth under New Records."
            : "Enter your current " + identityName + " details under Old Records, then provide the correct name under New Records.";
        intro.innerHTML = '<span class="bvn-modification-intro-label">PLEASE READ</span><p>' + guidance + ' Please check that all information is accurate before submitting.</p>';
        title.insertAdjacentElement("afterend", intro);
    }
    let activeGroup = "";
    const stateFieldSelects = [];
    const lgaFieldSelects = [];
    schema.forEach((field, index) => {
        const fieldKey = String(field?.key || field?.name || "").trim();
        const isBvnModificationForm = isBvnModificationService(serviceName);
        const isNinModificationForm = isNinModificationService(serviceName);
        const isIdentityModificationForm = isBvnModificationForm || isNinModificationForm;
        const group = String(field?.group || "").trim();
        if (group && group !== activeGroup) {
            activeGroup = group;
            const heading = documentRef.createElement("h3");
            heading.className = "generic-form-group-heading full";
            if (isIdentityModificationForm) {
                if (/^old records?$/i.test(group)) heading.classList.add("bvn-record-heading", "bvn-old-record-heading");
                if (/^new records?$/i.test(group)) heading.classList.add("bvn-record-heading", "bvn-new-record-heading");
            }
            heading.textContent = group;
            grid.appendChild(heading);
        }
        if (!field || !/^[a-z][a-z0-9_]{1,59}$/i.test(fieldKey)) return;
        const wrap = documentRef.createElement("div");
        if (field.type === "textarea") wrap.className = "full";
        const label = documentRef.createElement("label");
        const id = "generic-field-" + index;
        label.htmlFor = id;
        const fieldLabel = isIdentityModificationForm
            ? String(field.label || fieldKey)
                .replace(/^\s*(?:old|new)\s+records?\s*[:\-–—]?\s*/i, "")
                .replace(/\*/g, "")
                .trim()
            : String(field.label || fieldKey);
        label.textContent = isIdentityModificationForm
            ? fieldLabel
            : fieldLabel + (field.required ? " *" : "");
        let input;
        const normalizedFieldIdentity = (fieldKey + " " + fieldLabel).toLowerCase().replace(/[^a-z]/g, "");
        const isLgaField = normalizedFieldIdentity.startsWith("lga") ||
            normalizedFieldIdentity.includes("localgovernment") ||
            normalizedFieldIdentity.includes("localgovt");
        const isStateField = !isLgaField && (
            normalizedFieldIdentity === "state" ||
            normalizedFieldIdentity.startsWith("stateof") ||
            normalizedFieldIdentity.includes("stateoforigin") ||
            normalizedFieldIdentity.includes("stateofresidence")
        );
        if (isLgaField || isStateField) {
            input = documentRef.createElement("select");
            const placeholder = documentRef.createElement("option");
            placeholder.value = "";
            placeholder.textContent = isStateField ? "Loading states…" : "Select state first";
            input.appendChild(placeholder);
            if (isStateField) stateFieldSelects.push({ key: fieldKey, select: input });
            if (isLgaField) lgaFieldSelects.push({ key: fieldKey, select: input, savedValue: formData[fieldKey] || "" });
        } else if (field.type === "select") {
            input = documentRef.createElement("select");
            const placeholder = documentRef.createElement("option");
            placeholder.value = "";
            placeholder.textContent = "Select an option";
            input.appendChild(placeholder);
            (Array.isArray(field.options) ? field.options : []).forEach(optionValue => {
                const option = documentRef.createElement("option");
                option.value = String(optionValue);
                option.textContent = String(optionValue);
                input.appendChild(option);
            });
        } else if (field.type === "textarea") {
            input = documentRef.createElement("textarea");
            input.rows = 3;
        } else {
            input = documentRef.createElement("input");
            input.type = ["text","email","tel","number","date"].includes(field.type) ? field.type : "text";
        }
        const normalizedIdentityKey = fieldKey.toLowerCase();
        if (["bvn", "nin", "phone_no"].includes(normalizedIdentityKey)) {
            input.type = "tel";
            input.inputMode = "numeric";
            input.pattern = "[0-9]{11}";
            input.minLength = 11;
            input.maxLength = 11;
            input.title = "Enter exactly 11 digits.";
        }
        input.id = id;
        input.name = fieldKey;
        input.required = Boolean(field.required);
        input.autocomplete = "off";
        if (field.placeholder) input.placeholder = String(field.placeholder);
        if (!isLgaField && !isStateField && formData[fieldKey] !== undefined && (includeSensitive || !/(bvn|nin|otp|password|passcode|account|card|pin|secret|token)/i.test(fieldKey))) input.value = String(formData[fieldKey]);
        if (isStateField && formData[fieldKey] !== undefined) input.dataset.savedState = String(formData[fieldKey]);
        wrap.append(label, input);
        if (isIdentityModificationForm && /date\s*of\s*birth|^dob$/i.test(fieldLabel)) {
            const isOldRecord = /^old records?$/i.test(group);
            const isNewRecord = /^new records?$/i.test(group);
            if (isOldRecord || isNewRecord) {
                const hint = documentRef.createElement("div");
                hint.className = "privacy-note compact-bank-note bvn-dob-guidance";
                const identityName = isBvnModificationForm ? "BVN" : "NIN";
                hint.innerHTML = isOldRecord
                    ? "<strong>Note:</strong> Enter the date of birth currently linked to your " + identityName + "."
                    : "<strong>Note:</strong> Enter the new date of birth you want updated on your " + identityName + ".";
                wrap.appendChild(hint);
            }
        }
        grid.appendChild(wrap);
    });
    if (stateFieldSelects.length) {
        loadNigeriaLgas().then(records => {
            const states = [...new Set(records.map(record => record?.state).filter(Boolean))]
                .sort((a, b) => a.localeCompare(b));
            stateFieldSelects.forEach(({ select }) => {
                const savedState = select.dataset.savedState || "";
                select.replaceChildren(new OptionCtor("Select state", ""));
                states.forEach(stateName => select.add(new OptionCtor(stateName, stateName)));
                select.value = states.find(name => name.toLowerCase() === savedState.toLowerCase()) || "";
                select.disabled = false;
            });
            lgaFieldSelects.forEach(({ select, savedValue }) => {
                const stateControl = stateFieldSelects[0]?.select;
                populateLgaSelect(select, savedValue, stateControl?.value || "");
                stateControl?.addEventListener("change", () => populateLgaSelect(select, "", stateControl.value));
            });
        }).catch(error => {
            logger.error("Nigeria state directory could not be loaded:", error);
            stateFieldSelects.forEach(({ select }) => {
                select.replaceChildren(new OptionCtor("State list unavailable — refresh and try again", ""));
                select.disabled = true;
            });
        });
    } else if (lgaFieldSelects.length) {
        lgaFieldSelects.forEach(({ select }) => populateLgaSelect(select, "", ""));
    }
    const isBvnModificationForm = isBvnModificationService(serviceName);
    const isNinModificationForm = isNinModificationService(serviceName);
    form.querySelector(".application-processing-note")?.remove();
    if (isBvnModificationForm || isNinModificationForm) {
        const note = documentRef.createElement("p");
        note.className = "application-processing-note";
        note.textContent = isBvnModificationForm
            ? "Your BVN modification will be completed successfully within 3 to 7 days. Network or service delays from NIBSS may affect this timeframe."
            : "Your NIN modification will be completed within the applicable processing timeframe. Delays from NIMC or network issues may affect processing.";
        note.setAttribute("role", "note");
        const submitButton = form.querySelector('button[type="submit"]');
        if (submitButton) submitButton.insertAdjacentElement("afterend", note);
        else form.appendChild(note);
    }
    form.style.display = "block";
    return true;
}

