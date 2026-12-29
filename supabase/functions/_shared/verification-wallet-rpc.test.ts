import { executeVerificationWalletRpc } from "./verification-wallet-rpc.ts";

const userId = "11111111-1111-4111-8111-111111111111";
const serviceId = "22222222-2222-4222-8222-222222222222";
const requestId = "33333333-3333-4333-8333-333333333333";
const baseReserve = {
  p_user_id: userId,
  p_service_id: serviceId,
  p_service_type: "nin_basic",
  p_idempotency_key: "eis-test-idempotency",
  p_request_hash: "a".repeat(64),
  p_amount: 100
};

Deno.test("wallet reservation passes the existing RPC name, arguments and response through unchanged", async () => {
  let called = false;
  const result = await executeVerificationWalletRpc(
    "wallet_reserve_verification",
    baseReserve,
    "service-role",
    async (name, args, key) => {
      called = true;
      if (name !== "wallet_reserve_verification" || args !== baseReserve || key !== "service-role") {
        throw new Error("Wallet RPC boundary changed the existing call.");
      }
      return { request_id: requestId, status: "processing", charged_amount: 100 };
    }
  );
  if (!called || (result as any).request_id !== requestId) throw new Error("Reservation result was not preserved.");
});

Deno.test("wallet completion accepts zero provider cost and preserves safe result", async () => {
  const safeResult = { status: "completed", result_saved: true };
  const result = await executeVerificationWalletRpc(
    "wallet_complete_arewasmart_verification",
    { p_request_id: requestId, p_provider_reference: "AREWA-1", p_provider_cost: 0, p_safe_result: safeResult },
    "service-role",
    async (_name, args) => args.p_safe_result
  );
  if (result !== safeResult) throw new Error("Completion result was not passed through.");
});

Deno.test("wallet refund and unknown transitions are allowed with valid request IDs", async () => {
  const calls: string[] = [];
  const executor = async (name: any) => { calls.push(name); return true; };
  await executeVerificationWalletRpc("wallet_refund_verification", {
    p_request_id: requestId, p_failure_code: "provider_rejected"
  }, "service-role", executor);
  await executeVerificationWalletRpc("wallet_mark_verification_unknown", {
    p_request_id: requestId
  }, "service-role", executor);
  if (calls.join(",") !== "wallet_refund_verification,wallet_mark_verification_unknown") {
    throw new Error("Wallet transition routing changed.");
  }
});

Deno.test("invalid reservation input is rejected before the database executor runs", async () => {
  let called = false;
  try {
    await executeVerificationWalletRpc("wallet_reserve_verification", {
      ...baseReserve, p_amount: 0
    }, "service-role", async () => { called = true; return null; });
    throw new Error("Invalid amount unexpectedly passed.");
  } catch (error) {
    if (!String(error).includes("INVALID_AMOUNT")) throw error;
  }
  if (called) throw new Error("Invalid reservation reached the database.");
});

Deno.test("invalid request IDs and unsupported operations are rejected", async () => {
  const executor = async () => { throw new Error("Executor must not run."); };
  for (const [name, args] of [
    ["wallet_refund_verification", { p_request_id: "not-a-uuid", p_failure_code: "failed" }],
    ["wallet_mark_verification_unknown", { p_request_id: "" }],
    ["wallet_delete_everything", { p_request_id: requestId }]
  ] as Array<[string, Record<string, unknown>]>) {
    let rejected = false;
    try { await executeVerificationWalletRpc(name, args, "service-role", executor); }
    catch { rejected = true; }
    if (!rejected) throw new Error("Invalid wallet RPC call was not rejected: " + name);
  }
});
