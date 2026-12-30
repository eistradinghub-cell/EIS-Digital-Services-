export type ArewaStatusOutcome = "success" | "pending" | "failed" | "unknown";

const SUCCESS_STATES = new Set(["success", "completed", "successful", "approved", "resolved", "true"]);
const PENDING_STATES = new Set(["pending", "processing", "queued", "in_progress", "initiated", "submitted", "awaiting"]);
const FAILED_STATES = new Set(["failed", "rejected", "error", "cancelled", "declined"]);

export interface ArewaStatusClassification {
  state: string;
  outcome: ArewaStatusOutcome;
}

/**
 * Arewa status endpoints do not all use the same response envelope.
 * Some return data.status, while IPE can return status at the top level.
 * Prefer the nested status when present because it describes the request,
 * while the top-level status may only describe the API call.
 */
export function classifyArewaStatus(payload: any): ArewaStatusClassification {
  const nested = payload?.data && typeof payload.data === "object" && !Array.isArray(payload.data)
    ? payload.data
    : null;
  const rawState = nested?.status ?? payload?.status ?? nested?.success ?? payload?.success;
  const state = String(rawState ?? "").trim().toLowerCase();

  if (
    rawState === false ||
    nested?.success === false ||
    payload?.success === false ||
    FAILED_STATES.has(state)
  ) return { state: state || "failed", outcome: "failed" };

  if (
    rawState === true ||
    nested?.success === true ||
    payload?.success === true ||
    SUCCESS_STATES.has(state)
  ) return { state: state || "success", outcome: "success" };

  if (PENDING_STATES.has(state)) return { state, outcome: "pending" };
  return { state, outcome: "unknown" };
}
