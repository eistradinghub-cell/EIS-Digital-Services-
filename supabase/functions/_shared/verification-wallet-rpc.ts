export type VerificationWalletRpcName =
  | "wallet_reserve_verification"
  | "wallet_complete_arewasmart_verification"
  | "wallet_refund_verification"
  | "wallet_mark_verification_unknown";

export type VerificationWalletRpcExecutor = (
  name: VerificationWalletRpcName,
  args: Record<string, unknown>,
  serviceRoleKey: string
) => Promise<unknown>;

const ALLOWED_OPERATIONS = new Set<VerificationWalletRpcName>([
  "wallet_reserve_verification",
  "wallet_complete_arewasmart_verification",
  "wallet_refund_verification",
  "wallet_mark_verification_unknown"
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireUuid(value: unknown, field: string): void {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new Error("VERIFICATION_WALLET_INVALID_" + field.toUpperCase());
  }
}

function requireText(value: unknown, field: string): void {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("VERIFICATION_WALLET_INVALID_" + field.toUpperCase());
  }
}

/**
 * Narrow, provider-independent boundary for the four wallet lifecycle RPCs.
 * This intentionally preserves Supabase RPC names, argument shapes and return
 * values. It performs input validation only; PostgreSQL remains authoritative
 * for atomic reservations, idempotency, settlement and refunds.
 */
export async function executeVerificationWalletRpc(
  name: string,
  args: Record<string, unknown>,
  serviceRoleKey: string,
  execute: VerificationWalletRpcExecutor
): Promise<unknown> {
  if (!ALLOWED_OPERATIONS.has(name as VerificationWalletRpcName)) {
    throw new Error("VERIFICATION_WALLET_OPERATION_NOT_ALLOWED");
  }
  if (!serviceRoleKey?.trim()) {
    throw new Error("VERIFICATION_WALLET_SERVICE_KEY_REQUIRED");
  }

  const operation = name as VerificationWalletRpcName;
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw new Error("VERIFICATION_WALLET_ARGUMENTS_REQUIRED");
  }

  if (operation === "wallet_reserve_verification") {
    requireUuid(args.p_user_id, "user_id");
    requireUuid(args.p_service_id, "service_id");
    requireText(args.p_service_type, "service_type");
    requireText(args.p_idempotency_key, "idempotency_key");
    requireText(args.p_request_hash, "request_hash");
    const amount = Number(args.p_amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("VERIFICATION_WALLET_INVALID_AMOUNT");
    }
  } else {
    requireUuid(args.p_request_id, "request_id");
    if (operation === "wallet_refund_verification") {
      requireText(args.p_failure_code, "failure_code");
    }
    if (operation === "wallet_complete_arewasmart_verification") {
      const cost = Number(args.p_provider_cost);
      if (!Number.isFinite(cost) || cost < 0) {
        throw new Error("VERIFICATION_WALLET_INVALID_PROVIDER_COST");
      }
      if (args.p_safe_result !== undefined &&
          (!args.p_safe_result || typeof args.p_safe_result !== "object" || Array.isArray(args.p_safe_result))) {
        throw new Error("VERIFICATION_WALLET_INVALID_SAFE_RESULT");
      }
    }
  }

  return execute(operation, args, serviceRoleKey);
}
