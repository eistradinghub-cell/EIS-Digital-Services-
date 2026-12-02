import { walletAuth, walletJson, walletRest } from "../_wallet.js";

export async function onRequestGet({ request, env }) {
  try {
    const auth = await walletAuth(request);
    if (auth.error) return auth.error;
    if (env.EIS_WALLET_ENABLED !== "true" || env.STACKAPI_ENABLED !== "true") {
      return walletJson({ error: "Wallet verification is not enabled yet." }, 503);
    }
    const requestId = new URL(request.url).searchParams.get("id");
    if (!requestId || !/^[0-9a-f-]{36}$/i.test(requestId)) {
      return walletJson({ error: "A valid request ID is required." }, 400);
    }
    const response = await walletRest(env,
      `wallet_verification_requests?id=eq.${encodeURIComponent(requestId)}&user_id=eq.${encodeURIComponent(auth.user.id)}&select=id,status,service_type,charged_amount,safe_result,failure_code,created_at,updated_at,completed_at`);
    if (!response.ok) return walletJson({ error: "Could not retrieve request status." }, 500);
    const rows = await response.json();
    const item = rows[0];
    if (!item) return walletJson({ error: "Request not found." }, 404);
    return walletJson({
      success: true,
      request: {
        id: item.id,
        status: item.status,
        service_type: item.service_type,
        charged_amount: Number(item.charged_amount),
        safe_result: item.safe_result || {},
        failure_code: item.failure_code,
        created_at: item.created_at,
        updated_at: item.updated_at,
        completed_at: item.completed_at
      }
    });
  } catch {
    return walletJson({ error: "Could not retrieve request status." }, 500);
  }
}
