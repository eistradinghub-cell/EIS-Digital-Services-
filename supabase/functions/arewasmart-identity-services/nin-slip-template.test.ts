import {
  findNestedNinSlipDateValue,
  findNinSlipDobKeyPaths,
  normalizeNinSlipApiDate
} from "./nin-slip-template.ts";

function assertEquals(actual: unknown, expected: unknown, label: string) {
  if (actual !== expected) {
    throw new Error(label + ": expected " + String(expected) + ", received " + String(actual));
  }
}

Deno.test("NIN API DOB: documented V2 data.birthDate ISO value", () => {
  const payload = { status: "success", data: { data: { birthDate: "1990-01-02" } } };
  const raw = findNestedNinSlipDateValue(payload, ["birthDate", "birthdate", "date_of_birth", "dob"]);
  assertEquals(normalizeNinSlipApiDate(raw), "02/01/1990", "ISO DOB normalization");
});

Deno.test("NIN API DOB: supports alternate aliases and wrapper objects", () => {
  const payload = { data: { identity: { date_of_birth: { value: "12/06/1994" } } } };
  const raw = findNestedNinSlipDateValue(payload, ["birthDate", "date_of_birth", "dob"]);
  assertEquals(normalizeNinSlipApiDate(raw), "12/06/1994", "wrapped day-first DOB");
});

Deno.test("NIN API DOB: supports date parts returned by API", () => {
  const payload = { result: { birthDate: { day: 7, month: 8, year: 1988 } } };
  const raw = findNestedNinSlipDateValue(payload, ["birthDate", "date_of_birth", "dob"]);
  assertEquals(normalizeNinSlipApiDate(raw), "07/08/1988", "date-parts DOB");
});

Deno.test("NIN API DOB: rejects invalid and ambiguous dates", () => {
  assertEquals(normalizeNinSlipApiDate("1990-02-30"), "", "impossible calendar date");
  assertEquals(normalizeNinSlipApiDate("03/04/1990"), "03/04/1990", "explicit day-first date");
  assertEquals(normalizeNinSlipApiDate("not returned"), "", "missing DOB");
});

Deno.test("NIN API DOB diagnostics expose key paths, never values", () => {
  const payload = { data: { birthDate: "1990-01-02", customer: { dob: "secret-value" } } };
  const paths = findNinSlipDobKeyPaths(payload);
  assertEquals(paths.includes("data.birthDate"), true, "birthDate path");
  assertEquals(paths.includes("data.customer.dob"), true, "nested dob path");
  assertEquals(paths.includes("secret-value"), false, "no DOB values in diagnostics");
});
