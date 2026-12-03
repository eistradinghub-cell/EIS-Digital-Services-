import { walletAuth, walletJson, walletEnsureAccount, walletRest } from "../_wallet.js";

export async function onRequestGet({ request, env }) {
  try {
    const auth = await walletAuth(request, env);
    if (auth.error) return auth.error;
    const ready = await walletEnsureAccount(env, auth.user.id);
    if (!ready) return walletJson({ error: "Could not prepare the customer wallet." }, 500);

    const response = await walletRest(env,
      "wallet_ledger?user_id=eq." + encodeURIComponent(auth.user.id) +
      "&select=id,entry_type,direction,amount,description,reference,metadata,created_at" +
      "&order=created_at.desc&limit=8");
    if (!response.ok) return walletJson({ error: "Could not retrieve wallet transactions." }, 500);
    const rows = await response.json();

    const requestIds = [...new Set(rows.map(row => String(row.metadata?.request_id || "")).filter(Boolean))];
    const withdrawalIds = [...new Set(rows.map(row => String(row.metadata?.withdrawal_id || "")).filter(Boolean))];
    let statuses = {};
    if (requestIds.length) {
      const inList = requestIds.map(id => encodeURIComponent(id)).join(",");
      const statusResponse = await walletRest(env,
        "wallet_verification_requests?id=in.(" + inList + ")&user_id=eq." +
        encodeURIComponent(auth.user.id) + "&select=id,status");
      if (statusResponse.ok) {
        for (const row of await statusResponse.json()) statuses[row.id] = row.status;
      }
    }
    let withdrawalStatuses = {};
    if (withdrawalIds.length) {
      const inList = withdrawalIds.map(id => encodeURIComponent(id)).join(",");
      const withdrawalResponse = await walletRest(env,
        "wallet_withdrawals?id=in.(" + inList + ")&user_id=eq." +
        encodeURIComponent(auth.user.id) + "&select=id,status");
      if (withdrawalResponse.ok) {
        for (const row of await withdrawalResponse.json()) withdrawalStatuses[row.id] = row.status;
      }
    }
    return walletJson({
      success: true,
      transactions: rows.map(row => ({
        ...row,
        verification_status: statuses[String(row.metadata?.request_id || "")] || null,
        withdrawal_status: withdrawalStatuses[String(row.metadata?.withdrawal_id || "")] || null
      }))
    });
  } catch {
    return walletJson({ error: "An unexpected wallet error occurred." }, 500);
  }
}
