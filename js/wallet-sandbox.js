import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

// Public publishable key for the isolated Free-plan test project only.
// Never replace this with the Production project's URL or credentials.
const TEST_SUPABASE_URL = "https://llaiqyotlalebkhdrfns.supabase.co";
const TEST_SUPABASE_KEY = "sb_publishable_RSDzaqliXbVtQzPTswUrxQ_TpFz9OfN";

const supabase = createClient(TEST_SUPABASE_URL, TEST_SUPABASE_KEY, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: true,
    flowType: "pkce",
    storage: window.localStorage,
    storageKey: "eis-wallet-sandbox-auth"
  },
  global: { headers: { "X-Client-Info": "eis-wallet-preview-sandbox" } }
});

const $ = id => document.getElementById(id);
const formatNaira = value => new Intl.NumberFormat("en-NG", {
  style: "currency", currency: "NGN", minimumFractionDigits: 2
}).format(Number(value) || 0);

function message(id, text, type = "") {
  const el = $(id);
  el.textContent = text || "";
  el.className = "status" + (type ? " " + type : "");
}

function setBusy(busy) {
  $("login-button").disabled = busy;
  $("signup-button").disabled = busy;
}

async function loadWallet() {
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) throw new Error("Please log in to your test account again.");

  $("account-label").textContent = "Signed in as " + (user.email || "test account");
  const { data: balance, error: balanceError } = await supabase.rpc("wallet_get_my_balance");
  if (balanceError) throw balanceError;
  $("wallet-balance").textContent = formatNaira(balance);

  const { data: rows, error: ledgerError } = await supabase
    .from("wallet_ledger")
    .select("entry_type,direction,amount,description,created_at,reference")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (ledgerError) throw ledgerError;

  const activity = $("wallet-activity");
  activity.replaceChildren();
  if (!rows?.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "No wallet transactions yet. This is normal for a new test account.";
    activity.appendChild(empty);
  } else {
    rows.forEach(row => {
      const item = document.createElement("div");
      item.className = "row";
      const detail = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = row.description || row.entry_type;
      const date = document.createElement("small");
      date.textContent = new Date(row.created_at).toLocaleString("en-NG");
      detail.append(title, date);
      const amount = document.createElement("span");
      amount.className = "pill";
      amount.textContent = (row.direction === "credit" ? "+" : "−") + formatNaira(row.amount);
      item.append(detail, amount);
      activity.appendChild(item);
    });
  }
  message("wallet-status", "Wallet data loaded from the isolated test project.", "success");
}

async function processPaystackReturn(session) {
  const params = new URLSearchParams(window.location.search);
  if (params.get("wallet_topup") !== "1") return;
  const reference = params.get("reference") || params.get("trxref") || "";
  if (!/^EISW-[a-f0-9]{32}$/i.test(reference)) {
    message("wallet-status", "Paystack returned without a valid wallet reference. No wallet credit was made.", "error");
    return;
  }
  if (!session?.access_token) {
    message("auth-status", "Payment return detected. Log in to your same test account to verify it.", "error");
    return;
  }

  message("wallet-status", "Confirming the payment securely with Paystack…");
  const response = await fetch("/api/wallet/topup/verify", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + session.access_token
    },
    body: JSON.stringify({ reference })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) {
    message("wallet-status", result.error || "Payment could not be confirmed. The wallet has not been credited by this page.", "error");
    return;
  }

  // Remove the provider reference from the address bar after successful verification.
  window.history.replaceState({}, document.title, window.location.pathname);
  message("wallet-status", "Paystack test payment verified. Wallet credit recorded: " + formatNaira(result.amount) + ".", "success");
  await loadWallet();
}

async function showSession() {
  const { data: { session } } = await supabase.auth.getSession();
  $("auth-card").hidden = Boolean(session);
  $("wallet-panel").hidden = !session;
  if (session) {
    try {
      await loadWallet();
      await processPaystackReturn(session);
    } catch (error) {
      message("wallet-status", error.message || "Could not load wallet data.", "error");
    }
  } else if (new URLSearchParams(window.location.search).get("wallet_topup") === "1") {
    message("auth-status", "Payment return detected. Log in to the same test account to verify it.", "error");
  }
}

$("auth-form").addEventListener("submit", async event => {
  event.preventDefault();
  setBusy(true);
  message("auth-status", "Signing in…");
  try {
    const { error } = await supabase.auth.signInWithPassword({
      email: $("email").value.trim(),
      password: $("password").value
    });
    if (error) throw error;
    message("auth-status", "Signed in successfully.", "success");
    await showSession();
  } catch (error) {
    message("auth-status", error.message || "Sign-in failed.", "error");
  } finally { setBusy(false); }
});

$("signup-button").addEventListener("click", async () => {
  setBusy(true);
  message("auth-status", "Creating isolated test account…");
  try {
    const email = $("email").value.trim();
    const password = $("password").value;
    if (!email || password.length < 8) throw new Error("Enter a valid email and a password of at least 8 characters.");
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { display_name: $("display-name").value.trim().slice(0, 80) } }
    });
    if (error) throw error;
    if (!data.session) {
      message("auth-status", "Test account created. Check the email confirmation message from the test project, then log in here.", "success");
      return;
    }
    message("auth-status", "Test account created and signed in.", "success");
    await showSession();
  } catch (error) {
    message("auth-status", error.message || "Could not create test account.", "error");
  } finally { setBusy(false); }
});

$("refresh-button").addEventListener("click", async () => {
  $("refresh-button").disabled = true;
  try { await loadWallet(); }
  catch (error) { message("wallet-status", error.message || "Refresh failed.", "error"); }
  finally { $("refresh-button").disabled = false; }
});

$("logout-button").addEventListener("click", async () => {
  await supabase.auth.signOut();
  $("wallet-panel").hidden = true;
  $("auth-card").hidden = false;
  $("password").value = "";
  message("auth-status", "Logged out of the test account.", "success");
});

supabase.auth.onAuthStateChange((_event, session) => {
  $("auth-card").hidden = Boolean(session);
  $("wallet-panel").hidden = !session;
  if (session) queueMicrotask(() => showSession());
});

showSession();
