import { classifyArewaStatus } from "./arewasmart-status.ts";

Deno.test("accepts IPE completed status returned at the top level", () => {
  const result = classifyArewaStatus({
    status: "completed",
    code: 200,
    tracking_id: "ABC123XYZ890",
    comment: "IPE clearance approved and resolved successfully."
  });
  if (result.outcome !== "success" || result.state !== "completed") {
    throw new Error("Top-level completed IPE status was not recognised.");
  }
});

Deno.test("preserves nested pending status when API envelope status is success", () => {
  const result = classifyArewaStatus({
    status: "success",
    code: 200,
    data: { status: "pending", comment: "Still processing." }
  });
  if (result.outcome !== "pending" || result.state !== "pending") {
    throw new Error("Nested pending status was not preserved.");
  }
});

Deno.test("recognises nested completed status and normal success envelopes", () => {
  const nested = classifyArewaStatus({ status: "success", data: { status: "completed" } });
  const normal = classifyArewaStatus({ status: "success", code: 200, data: { nin: "12345678901" } });
  if (nested.outcome !== "success" || normal.outcome !== "success") {
    throw new Error("A documented successful provider envelope was rejected.");
  }
});

Deno.test("recognises explicit provider failures without confusing them with pending", () => {
  for (const payload of [
    { status: "failed", code: 400 },
    { status: "success", data: { status: "rejected" } },
    { success: false, message: "Verification failed." }
  ]) {
    if (classifyArewaStatus(payload).outcome !== "failed") {
      throw new Error("An explicit provider failure was not classified as failed.");
    }
  }
});

Deno.test("unknown response shapes remain unconfirmed", () => {
  if (classifyArewaStatus({ message: "Try again later." }).outcome !== "unknown") {
    throw new Error("An unrecognised provider response was treated as a result.");
  }
});
