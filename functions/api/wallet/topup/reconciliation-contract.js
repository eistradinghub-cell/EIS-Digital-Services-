const TERMINAL_UNPAID_STATUSES = new Set(["failed", "abandoned"]);

export function classifyVerifiedWalletTopup({ transaction, reference, amount, customerEmail }) {
  if (!transaction || typeof reference !== "string") return "review";
  const expectedAmount = Math.round(Number(amount) * 100);
  const verifiedEmail = String(transaction.customer?.email || "").trim().toLowerCase();
  const expectedEmail = String(customerEmail || "").trim().toLowerCase();

  if (
    transaction.reference !== reference ||
    !Number.isSafeInteger(expectedAmount) ||
    expectedAmount <= 0 ||
    Number(transaction.amount) !== expectedAmount ||
    transaction.currency !== "NGN" ||
    !verifiedEmail ||
    !expectedEmail ||
    verifiedEmail !== expectedEmail
  ) return "review";

  const status = String(transaction.status || "").trim().toLowerCase();
  if (status === "success") return "paid";
  if (TERMINAL_UNPAID_STATUSES.has(status)) return "unpaid";
  return "pending";
}
