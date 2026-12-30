import { supabase } from "../../supabase.js";

const PAGE_SIZE = 25;
let currentPage = 1;
let currentStatus = "all";
let currentSearch = "";
let loading = false;
let requestSequence = 0;
let totalCount = 0;

const byId = id => document.getElementById(id);
const currency = value => new Intl.NumberFormat("en-NG", {
  style: "currency", currency: "NGN", maximumFractionDigits: 2
}).format(Number(value) || 0);
const dateTime = value => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-NG", {
    dateStyle: "medium", timeStyle: "short", hour12: true
  });
};
const text = value => String(value ?? "").trim() || "—";

function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== undefined) node.textContent = String(value);
  return node;
}

function setFeedback(message, isError = false) {
  const node = byId("verification-reconciliation-feedback");
  if (!node) return;
  node.textContent = message;
  node.hidden = !message;
  node.dataset.state = isError ? "error" : "success";
}

function setLoadingState(active) {
  loading = active;
  const button = byId("verification-reconciliation-refresh");
  if (button) {
    button.disabled = active;
    button.textContent = active ? "Refreshing…" : "↻ Refresh";
  }
  ["verification-reconciliation-search", "verification-reconciliation-status",
    "verification-reconciliation-apply", "verification-reconciliation-prev",
    "verification-reconciliation-next"].forEach(id => {
    const control = byId(id);
    if (control) control.disabled = active;
  });
}

function renderSummary(summary = {}) {
  const values = [
    ["Unresolved requests", Number(summary.unresolved_requests || 0).toLocaleString()],
    ["EIS wallet outstanding", currency(summary.unresolved_outstanding_amount)],
    ["Ledger debit mismatches", Number(summary.debit_mismatch_count || 0).toLocaleString()],
    ["EIS wallet refunds", currency(summary.total_verification_refunds)]
  ];
  const root = byId("verification-reconciliation-summary");
  if (!root) return;
  root.replaceChildren();
  values.forEach(([label, value], index) => {
    const card = element("article", "verification-recon-stat");
    card.append(element("span", "", label));
    card.append(element("strong", index === 1 && Number(summary.unresolved_outstanding_amount || 0) > 0 ? "is-warning" : "", value));
    root.append(card);
  });
  const refunded = byId("verification-reconciliation-refunded");
  if (refunded) refunded.textContent = Number(summary.fully_refunded_failed_count || 0).toLocaleString();
}

function ledgerState(row) {
  const charged = Number(row.charged_amount || 0);
  const debit = Number(row.debit_total || 0);
  const refund = Number(row.refund_total || 0);
  if (!row.wallet_charged) return { label: "Not charged", tone: "neutral" };
  if (debit + 0.005 < charged) return { label: "Debit mismatch", tone: "danger" };
  if (debit <= 0) return { label: "Debit missing", tone: "danger" };
  if (refund >= debit - 0.005) return { label: "Fully refunded", tone: "success" };
  if (refund > 0) return { label: "Partially refunded", tone: "warning" };
  return { label: "Debit recorded", tone: "neutral" };
}

function renderRows(rows = []) {
  const root = byId("verification-reconciliation-list");
  if (!root) return;
  root.replaceChildren();
  if (!rows.length) {
    root.append(element("div", "verification-recon-empty", "No verification requests match these filters."));
    return;
  }

  const wrapper = element("div", "verification-recon-table-wrap");
  const table = element("table", "verification-recon-table");
  const thead = document.createElement("thead");
  const header = document.createElement("tr");
  ["Request / customer", "Service", "Request status", "EIS charge", "EIS wallet debit", "EIS wallet refund", "EIS wallet outstanding", "EIS ledger check", "Provider reference", "Last updated"].forEach(label => {
    header.append(element("th", "", label));
  });
  thead.append(header);
  table.append(thead);
  const tbody = document.createElement("tbody");

  rows.forEach(row => {
    const tr = document.createElement("tr");
    const requestCell = element("td", "verification-recon-request");
    requestCell.append(element("strong", "", row.customer_name || "Customer"));
    requestCell.append(element("small", "", row.customer_email || "Email unavailable"));
    requestCell.append(element("code", "", row.id));
    tr.append(requestCell);
    tr.append(element("td", "", row.service_name || row.service_type || "Verification"));

    const statusCell = document.createElement("td");
    const status = element("span", "verification-recon-status status-" + String(row.status || "unknown").toLowerCase(), text(row.status));
    statusCell.append(status);
    if (row.last_provider_status) statusCell.append(element("small", "verification-recon-subline", row.last_provider_status));
    tr.append(statusCell);

    tr.append(element("td", "numeric", currency(row.charged_amount)));
    tr.append(element("td", "numeric", currency(row.debit_total)));
    tr.append(element("td", "numeric", currency(row.refund_total)));
    tr.append(element("td", "numeric verification-recon-outstanding", currency(row.outstanding_amount)));

    const state = ledgerState(row);
    const ledgerCell = document.createElement("td");
    ledgerCell.append(element("span", "verification-recon-ledger " + state.tone, state.label));
    tr.append(ledgerCell);

    const providerCell = element("td", "verification-recon-provider");
    providerCell.append(element("code", "", row.provider_reference || "Not recorded"));
    if (row.provider_transaction_ref && row.provider_transaction_ref !== row.provider_reference) {
      providerCell.append(element("small", "", row.provider_transaction_ref));
    }
    if (row.failure_code) providerCell.append(element("small", "verification-recon-subline", "Failure: " + row.failure_code));
    tr.append(providerCell);
    tr.append(element("td", "", dateTime(row.updated_at || row.created_at)));
    tbody.append(tr);

    const detailRow = document.createElement("tr");
    detailRow.className = "verification-recon-detail-row";
    const detailCell = document.createElement("td");
    detailCell.colSpan = 10;
    const note = row.progress_message || (row.wallet_charged ? "EIS wallet debit recorded; confirm provider outcome before any manual settlement." : "No EIS customer wallet debit recorded; confirm provider-side charges separately.");
    detailCell.textContent = "Request created " + dateTime(row.created_at) + " · " + note;
    detailRow.append(detailCell);
    tbody.append(detailRow);
  });

  table.append(tbody);
  wrapper.append(table);
  root.append(wrapper);
}

function renderPagination(total) {
  const pagination = byId("verification-reconciliation-pagination");
  const summary = byId("verification-reconciliation-page-summary");
  const previous = byId("verification-reconciliation-prev");
  const next = byId("verification-reconciliation-next");
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pagination) pagination.hidden = total <= PAGE_SIZE;
  if (summary) summary.textContent = total
    ? "Showing " + ((currentPage - 1) * PAGE_SIZE + 1) + "–" + Math.min(currentPage * PAGE_SIZE, total) + " of " + total.toLocaleString()
    : "0 requests";
  if (previous) previous.disabled = loading || currentPage <= 1;
  if (next) next.disabled = loading || currentPage >= pages;
}

export async function loadVerificationReconciliation() {
  const root = byId("verification-reconciliation-list");
  if (!root || loading) return;
  const sequence = ++requestSequence;
  setLoadingState(true);
  root.replaceChildren(element("div", "verification-recon-loading", "Loading verification and wallet records…"));
  setFeedback("");
  try {
    const { data, error } = await supabase.rpc("admin_list_verification_reconciliation", {
      p_limit: PAGE_SIZE,
      p_offset: (currentPage - 1) * PAGE_SIZE,
      p_status: currentStatus,
      p_search: currentSearch
    });
    if (error) throw error;
    if (sequence !== requestSequence) return;
    const result = data && typeof data === "object" ? data : {};
    const items = Array.isArray(result.items) ? result.items : [];
    renderSummary(result.summary || {});
    renderRows(items);
    renderPagination(Number(result.total_count || 0));
    const count = byId("verification-reconciliation-count");
    if (count) count.textContent = Number(result.total_count || 0).toLocaleString() + " requests";
    setFeedback("EIS wallet and verification records loaded. Provider-side wallet movements are not included; confirm them separately before any manual settlement.");
  } catch (error) {
    console.error("Verification reconciliation load failed:", error);
    root.replaceChildren(element("div", "verification-recon-error", "Could not load reconciliation records. Check your Admin access and try again."));
    setFeedback(error?.message || "Reconciliation records could not be loaded.", true);
  } finally {
    if (sequence === requestSequence) {
      setLoadingState(false);
      renderPagination(totalCount);
    }
  }
}

export function setupVerificationReconciliation() {
  const refresh = byId("verification-reconciliation-refresh");
  const apply = byId("verification-reconciliation-apply");
  const search = byId("verification-reconciliation-search");
  const status = byId("verification-reconciliation-status");
  const previous = byId("verification-reconciliation-prev");
  const next = byId("verification-reconciliation-next");
  if (refresh && refresh.dataset.ready !== "true") {
    refresh.dataset.ready = "true";
    refresh.addEventListener("click", () => loadVerificationReconciliation());
  }
  if (apply && apply.dataset.ready !== "true") {
    apply.dataset.ready = "true";
    apply.addEventListener("click", () => {
      currentSearch = String(search?.value || "").trim();
      currentStatus = status?.value || "all";
      currentPage = 1;
      loadVerificationReconciliation();
    });
  }
  if (search && search.dataset.ready !== "true") {
    search.dataset.ready = "true";
    search.addEventListener("keydown", event => {
      if (event.key === "Enter") {
        event.preventDefault();
        apply?.click();
      }
    });
  }
  if (status && status.dataset.ready !== "true") {
    status.dataset.ready = "true";
    status.addEventListener("change", () => {
      currentStatus = status.value || "all";
      currentPage = 1;
      loadVerificationReconciliation();
    });
  }
  if (previous && previous.dataset.ready !== "true") {
    previous.dataset.ready = "true";
    previous.addEventListener("click", () => {
      if (currentPage > 1) { currentPage -= 1; loadVerificationReconciliation(); }
    });
  }
  if (next && next.dataset.ready !== "true") {
    next.dataset.ready = "true";
    next.addEventListener("click", () => { currentPage += 1; loadVerificationReconciliation(); });
  }
}
