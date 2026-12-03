import { walletAuth, walletJson, walletWithdrawalsEnabled } from "../_wallet.js";

export async function onRequestPost({ request, env }) {
  try {
    const auth = await walletAuth(request, env);
    if (auth.error) return auth.error;
    if (!walletWithdrawalsEnabled(env)) return walletJson({ error: "Automated withdrawals are not enabled yet." }, 503);
    let body;
    try { body = await request.json(); } catch { return walletJson({ error: "Invalid request body." }, 400); }
    const bankCode = String(body?.bank_code || "").trim();
    const accountNumber = String(body?.account_number || "").replace(/\D/g, "");
    if (!bankCode || !/^\d{10}$/.test(accountNumber)) {
      return walletJson({ error: "Select a bank and enter a valid 10-digit account number." }, 400);
    }
    const url = new URL("https://api.paystack.co/bank/resolve");
    url.searchParams.set("account_number", accountNumber);
    url.searchParams.set("bank_code", bankCode);
    const response = await fetch(url, { headers: { Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}` } });
    const result = await response.json();
    const accountName = String(result?.data?.account_name || "").trim();
    if (!response.ok || !result.status || !accountName) {
      return walletJson({ error: "We could not verify that bank account. Check the bank and account number." }, 422);
    }
    return walletJson({ success: true, account_name: accountName });
  } catch {
    return walletJson({ error: "Account verification is temporarily unavailable." }, 500);
  }
}
