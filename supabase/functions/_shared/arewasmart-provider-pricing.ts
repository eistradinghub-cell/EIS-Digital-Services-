/**
 * Account-specific price reconciliation for Arewa Smart identity V2 routes.
 *
 * The authenticated merchant dashboard confirmed V606 at ₦100 and V600 at
 * ₦80 on 2026-12-30. Arewa's /prices response currently omits these V2 codes,
 * even though the merchant account lists both endpoints as active. Use these
 * verified account prices only when the live catalog has no row for the code.
 * A live row always wins; an explicitly inactive row must never use fallback.
 */
const VERIFIED_ACCOUNT_PRICE_FALLBACKS: Readonly<Record<string, number>> = Object.freeze({
  V606: 100,
  V600: 80
});

function normalizeCode(value: unknown): string {
  return String(value ?? "").trim().toUpperCase();
}

function rowCode(row: any): string {
  return normalizeCode(row?.code ?? row?.field_code);
}

export function providerRowIsActive(row: any): boolean {
  const active = row?.is_active ?? row?.active;
  if (active === true || active === 1 || String(active ?? "").trim().toLowerCase() === "true" || String(active ?? "").trim() === "1") return true;
  if (active === false || active === 0 || String(active ?? "").trim().toLowerCase() === "false" || String(active ?? "").trim() === "0") return false;
  const status = String(row?.status ?? row?.availability ?? "").trim().toLowerCase();
  return ["active", "available", "enabled", "true", "1"].includes(status);
}

export function resolveProviderPrice(rows: any[], code: unknown): number | null {
  const wanted = normalizeCode(code);
  if (!wanted) return null;
  const row = rows.find(item => rowCode(item) === wanted);
  if (row) {
    if (!providerRowIsActive(row)) return null;
    const price = Number(row.price);
    return Number.isFinite(price) && price >= 0 ? price : null;
  }
  const fallback = VERIFIED_ACCOUNT_PRICE_FALLBACKS[wanted];
  return Number.isFinite(fallback) && fallback >= 0 ? fallback : null;
}

export function activeProviderPriceCodes(rows: any[]): Set<string> {
  const codes = new Set(rows.filter(providerRowIsActive).map(rowCode).filter(Boolean));
  for (const code of Object.keys(VERIFIED_ACCOUNT_PRICE_FALLBACKS)) {
    const existing = rows.find(row => rowCode(row) === code);
    if (!existing) codes.add(code);
  }
  return codes;
}
