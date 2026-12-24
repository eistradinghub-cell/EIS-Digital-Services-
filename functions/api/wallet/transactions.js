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
    const requestDetails = {};
    const serviceNames = {};

    if (requestIds.length) {
      const inList = requestIds.map(id => encodeURIComponent(id)).join(",");
      const requestResponse = await walletRest(env,
        "wallet_verification_requests?id=in.(" + inList + ")&user_id=eq." +
        encodeURIComponent(auth.user.id) + "&select=id,status,service_id,service_type,safe_result");
      if (requestResponse.ok) {
        for (const item of await requestResponse.json()) {
          requestDetails[String(item.id)] = item;
        }
      }
    }

    const serviceIds = [...new Set(Object.values(requestDetails)
      .map(item => String(item.service_id || "")).filter(Boolean))];
    if (serviceIds.length) {
      const inList = serviceIds.map(id => encodeURIComponent(id)).join(",");
      const serviceResponse = await walletRest(env,
        "services?id=in.(" + inList + ")&select=id,name");
      if (serviceResponse.ok) {
        for (const service of await serviceResponse.json()) {
          if (service?.id && service?.name) serviceNames[String(service.id)] = String(service.name);
        }
      }
    }

    return walletJson({
      success: true,
      transactions: rows.map(row => {
        const requestId = String(row.metadata?.request_id || "");
        const request = requestDetails[requestId];
        const serviceName = String(
          serviceNames[String(request?.service_id || "")] ||
          request?.safe_result?.service_name ||
          row.metadata?.service_name ||
          ""
        ).trim();
        let description = String(row.description || row.entry_type || "Wallet transaction");

        if (row.entry_type === "topup") {
          description = "Wallet Funding";
        } else if (row.entry_type === "verification_charge" && serviceName) {
          description = serviceName;
        } else if (row.entry_type === "verification_refund" && serviceName) {
          description = "Refund — " + serviceName;
        }

        return {
          ...row,
          description,
          verification_status: request?.status || null
        };
      })
    });
  } catch {
    return walletJson({ error: "An unexpected wallet error occurred." }, 500);
  }
}
