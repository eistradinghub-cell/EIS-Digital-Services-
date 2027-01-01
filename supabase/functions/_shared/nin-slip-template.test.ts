import {
  editorPixelsToPdfPoints,
  formatNinSlipGender,
  formatNinSlipQrFullName,
  resolveNinSlipPdfFontFamily,
  fitImageContain,
  formatNinSlipDate,
  getNinSlipLayout,
  parseNinSlipImageDimensions,
  findNestedNinSlipValue,
  findNestedNinSlipDateValue,
  findNestedNinSlipPhoto,
  findNestedNinSlipPhotoCandidates,
  resolveNinSlipTemplateDateValue,
  extractNinSlipDatesFromPdfText,
  enrichNinSlipIdentityWithPdfDates,
  normalizeNinSlipApiDate,
  findNinSlipDobKeyPaths
} from "../arewasmart-identity-services/nin-slip-template.ts";

Deno.test("NIN slip layouts are restricted to the three approved template codes", () => {
  if (!getNinSlipLayout("S701")) throw new Error("S701 layout missing");
  if (!getNinSlipLayout("S702")) throw new Error("S702 layout missing");
  if (!getNinSlipLayout("S703")) throw new Error("S703 layout missing");
  if (getNinSlipLayout("S704") !== null) throw new Error("S704 must remain outside this renderer");
});

Deno.test("S701 only overlays fields that exist on its template", () => {
  const keys = getNinSlipLayout("S701")!.fields.map(field => field.key);
  for (const key of ["trackingId", "nin", "surname", "firstName", "middleName", "gender", "address"]) {
    if (!keys.includes(key as never)) throw new Error("Missing S701 field: " + key);
  }
  for (const key of ["dateOfBirth", "issueDate", "sex"]) {
    if (keys.includes(key as never)) throw new Error("Unexpected S701 field: " + key);
  }
});

Deno.test("S702 and S703 keep their different field sets", () => {
  const standard = getNinSlipLayout("S702")!.fields.map(field => field.key);
  const premium = getNinSlipLayout("S703")!.fields.map(field => field.key);
  if (standard.includes("sex") || standard.includes("trackingId") || standard.includes("address")) {
    throw new Error("S702 contains fields not present in its uploaded template");
  }
  if (!premium.includes("sex") || premium.includes("trackingId") || premium.includes("address")) {
    throw new Error("S703 field mapping does not match its uploaded template");
  }
});

Deno.test("JPEG dimensions are read from a SOF marker", () => {
  const bytes = new Uint8Array([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08,
    0x02, 0xd0, 0x03, 0x20, 0x03, 0x01, 0x11, 0x00,
    0x02, 0x11, 0x00, 0x03, 0x11, 0x00, 0xff, 0xd9
  ]);
  const size = parseNinSlipImageDimensions(bytes, "image/jpeg");
  if (size.width !== 800 || size.height !== 720 || size.format !== "JPEG") {
    throw new Error("Unexpected JPEG dimensions");
  }
});

Deno.test("PNG dimensions are read from the IHDR header", () => {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  bytes.set([0, 0, 1, 44], 16);
  bytes.set([0, 0, 0, 200], 20);
  const size = parseNinSlipImageDimensions(bytes, "image/png");
  if (size.width !== 300 || size.height !== 200 || size.format !== "PNG") {
    throw new Error("Unexpected PNG dimensions");
  }
});

Deno.test("ISO dates are normalized without altering other provider date strings", () => {
  if (formatNinSlipDate("1992-06-06") !== "06/06/1992") throw new Error("ISO date normalization failed");
  if (formatNinSlipDate("06-06-1992") !== "06-06-1992") throw new Error("Provider date should be preserved");
});

Deno.test("Template font sizes scale against the real template-to-PDF width", () => {
  const twentyPx=editorPixelsToPdfPoints(20,1200,210);
  const fourteenPx=editorPixelsToPdfPoints(14,1200,210);
  if(Math.abs(twentyPx-9.9212598)>.0001)throw new Error("20 template px must scale proportionally to a 1200px template on a 210mm page");
  if(Math.abs(fourteenPx-6.9448819)>.0001)throw new Error("14 template px must use the same physical scale");
  if(editorPixelsToPdfPoints(7,1200,210,true)!==7)throw new Error("Legacy point profiles must remain unchanged");
  let rejected=false;try{editorPixelsToPdfPoints(12,0,210);}catch{rejected=true;}
  if(!rejected)throw new Error("Missing template dimensions must be rejected");
});
Deno.test("Customer photos preserve aspect ratio and remain centered in the configured frame", () => {
  const fit=fitImageContain(400,600,10,20,80,40);
  if(Math.abs(fit.width-26.6666667)>.001||Math.abs(fit.height-40)>.001)throw new Error("Portrait photo must fit without distortion");
  if(Math.abs(fit.x-36.6666667)>.001||fit.y!==20)throw new Error("Photo must be centered in its frame");
});

Deno.test("Nested provider identity payloads resolve DOB and issue date aliases", () => {
  const payload = { response: { data: { identity: {
    birth_date: "1992-06-06",
    issued_date: "2024-11-18"
  } } } };
  const dob = findNestedNinSlipValue(payload, ["birthdate", "birth_date", "date_of_birth", "dob"]);
  const issue = findNestedNinSlipValue(payload, ["issue_date", "date_of_issue", "issued_date", "date_issued"]);
  if (formatNinSlipDate(dob) !== "06/06/1992") throw new Error("Nested DOB was not resolved and formatted");
  if (formatNinSlipDate(issue) !== "18/11/2024") throw new Error("Nested issue date was not resolved and formatted");
});

Deno.test("Nested provider photo objects resolve approved image URL or base64 values", () => {
  const payload = { result: { identity: { photograph: { url: "https://api.arewasmart.com.ng/photo/123.jpg" } } } };
  if (findNestedNinSlipPhoto(payload) !== "https://api.arewasmart.com.ng/photo/123.jpg") {
    throw new Error("Nested photo URL was not resolved");
  }
  const validPhotoBase64 = "A".repeat(128) + "==";
  const base64Payload = { data: { photo: { base64: validPhotoBase64 } } };
  if (findNestedNinSlipPhoto(base64Payload) !== validPhotoBase64) throw new Error("Nested photo base64 was not resolved");
});

Deno.test("Photo extraction skips blank placeholders and finds later provider photo candidates", () => {
  const validBase64="A".repeat(128)+"==";
  const payload={data:{photo:"",identity:{photo:"N/A",photograph:validBase64}}};
  const candidates=findNestedNinSlipPhotoCandidates(payload);
  if(!candidates.includes(validBase64))throw new Error("A valid later photo candidate must not be hidden by blank or placeholder fields");
});
Deno.test("Photo extraction accepts the documented NIN V2 data.photo base64 format", () => {
  const validBase64="A".repeat(128)+"==";
  const payload={status:"success",data:{nin:"12345678901",firstName:"Test",photo:validBase64}};
  if(findNestedNinSlipPhotoCandidates(payload)[0]!==validBase64)throw new Error("NIN V2 data.photo was not extracted");
});

Deno.test("Biometric photo fields take priority over generic image fields", () => {
  const genericImage="B".repeat(128)+"==";
  const biometricPhoto="C".repeat(128)+"==";
  const payload={data:{image:genericImage,photo:biometricPhoto}};
  if(findNestedNinSlipPhotoCandidates(payload)[0]!==biometricPhoto) {
    throw new Error("A generic image must not override the provider's explicit photo field");
  }
});

Deno.test("Blank date aliases do not hide later populated identity fields", () => {
  const payload={data:{birthdate:"",birth_date:"1992-06-06",issue_date:"",issued_date:"2024-11-18"}};
  const dob=findNestedNinSlipValue(payload,["birthdate","birth_date","date_of_birth","dob"]);
  const issue=findNestedNinSlipValue(payload,["issue_date","date_of_issue","issued_date","date_issued"]);
  if(formatNinSlipDate(dob)!=="06/06/1992")throw new Error("Blank DOB alias hid the populated DOB");
  if(formatNinSlipDate(issue)!=="18/11/2024")throw new Error("Blank issue-date alias hid the populated issue date");
  if(formatNinSlipDate("2024-11-18 14:30:00")!=="18/11/2024")throw new Error("Timestamped ISO date was not normalized");
});

Deno.test("NIN template DOB and issue-date keys resolve across naming styles", () => {
  const values = { dateOfBirth: "06/06/1992", issueDate: "18/11/2024" };
  for (const key of ["dateOfBirth", "date_of_birth", "Date of Birth", "DOB", "birthdate"]) {
    if (resolveNinSlipTemplateDateValue(key, values) !== values.dateOfBirth) throw new Error("DOB template key failed: " + key);
  }
  for (const key of ["issueDate", "issue_date", "Issue Date", "date_of_issue", "dateIssued", "Date of Issuance"]) {
    if (resolveNinSlipTemplateDateValue(key, values) !== values.issueDate) throw new Error("Issue-date template key failed: " + key);
  }
  if (resolveNinSlipTemplateDateValue("surname", values) !== "") throw new Error("Unrelated fields must not resolve as dates");
});

Deno.test("Date extraction unwraps nested provider date objects and date components", () => {
  const payload = { response: { data: { identity: {
    birthDate: { value: "1992-06-06" },
    issue_date: { date: { formatted: "2024-11-18" } }
  } } } };
  const dob = findNestedNinSlipDateValue(payload, ["birth_date", "birthDate", "dob"]);
  const issue = findNestedNinSlipDateValue(payload, ["issue_date", "date_of_issue", "issued_date"]);
  if (formatNinSlipDate(dob) !== "06/06/1992") throw new Error("Object-wrapped DOB was not extracted");
  if (formatNinSlipDate(issue) !== "18/11/2024") throw new Error("Object-wrapped issue date was not extracted");
  const parts = findNestedNinSlipDateValue({ data: { dob: { day: 6, month: 6, year: 1992 } } }, ["dob"]);
  if (parts !== "06/06/1992") throw new Error("Split date components were not composed");
});

Deno.test("Date extraction skips empty object wrappers and continues to later aliases", () => {
  const payload = { data: { birthdate: { value: "" }, birth_date: "1992-06-06", issue_date: { date: null }, issued_date: "2024-11-18" } };
  if (formatNinSlipDate(findNestedNinSlipDateValue(payload, ["birthdate", "birth_date"])) !== "06/06/1992") {
    throw new Error("Empty wrapped DOB hid a later populated alias");
  }
  if (formatNinSlipDate(findNestedNinSlipDateValue(payload, ["issue_date", "issued_date"])) !== "18/11/2024") {
    throw new Error("Empty wrapped issue date hid a later populated alias");
  }
});


Deno.test("Stored provider PDF text yields only explicitly labelled NIN dates", () => {
  const extracted = extractNinSlipDatesFromPdfText(
    "NATIONAL IDENTITY NUMBER 12345678901 DATE OF BIRTH 06/06/1992 GENDER FEMALE ISSUE DATE: 18-11-2024"
  );
  if(extracted.dateOfBirth!=="06/06/1992") throw new Error("PDF DOB label was not extracted");
  if(extracted.issueDate!=="18/11/2024") throw new Error("PDF issue date label was not extracted");
});

Deno.test("Stored provider PDF date extraction supports written months and ISO dates", () => {
  const extracted = extractNinSlipDatesFromPdfText(
    "Birth Date 6 June 1992 Date of Issuance 2024-11-18"
  );
  if(extracted.dateOfBirth!=="06/06/1992") throw new Error("Written DOB date was not normalized");
  if(extracted.issueDate!=="18/11/2024") throw new Error("ISO issue date was not normalized");
});

Deno.test("Submission date is never substituted for a missing NIN issue date", () => {
  const extracted = extractNinSlipDatesFromPdfText(
    "NIN VERIFICATION SUBMISSION DATE 31/12/2026 DATE OF BIRTH 06/06/1992"
  );
  if(extracted.dateOfBirth!=="06/06/1992") throw new Error("DOB should still be extracted");
  if(extracted.issueDate!=="") throw new Error("Submission date must not be treated as the NIN issue date");
});


Deno.test("Documented Arewa Smart NIN V2 API response maps DOB directly from birthDate", () => {
  const response = {
    status: "success",
    data: {
      nin: "12345678901",
      firstName: "Test",
      surname: "Customer",
      gender: "m",
      birthDate: "1990-01-01",
      phoneNumber: "08012345678",
      reference: "NIN12345ABCDE",
      submission_date: "2026-03-20 12:00:00"
    }
  };
  const apiData = response.data;
  const dob = findNestedNinSlipDateValue(apiData, [
    "birthdate","birth_date","birthDate","date_of_birth","dateOfBirth","dob"
  ]);
  const issue = findNestedNinSlipDateValue(apiData, [
    "issue_date","issueDate","date_of_issue","dateOfIssue","issued_date","date_issued"
  ]);
  if (formatNinSlipDate(dob) !== "01/01/1990") {
    throw new Error("DOB must be sourced directly from the NIN V2 birthDate field");
  }
  if (issue !== "") {
    throw new Error("NIN V2 submission_date must not be misrepresented as the NIN issue date");
  }
});

Deno.test("NIN API date fields are found when nested inside the provider response", () => {
  const response = {
    status: "success",
    data: { data: { identity: {
      birthDate: { value: "1990-01-01" },
      issueDate: { date: "2024-11-18" }
    } } }
  };
  const dob = findNestedNinSlipDateValue(response, ["birthDate","birth_date","dob"]);
  const issue = findNestedNinSlipDateValue(response, ["issueDate","issue_date","date_of_issue"]);
  if (formatNinSlipDate(dob) !== "01/01/1990") throw new Error("Nested API DOB was not resolved");
  if (formatNinSlipDate(issue) !== "18/11/2024") throw new Error("Nested API issue date was not resolved");
});

Deno.test("NIN slip PDF font family accepts only supported jsPDF standard fonts", () => {
  if (resolveNinSlipPdfFontFamily("helvetica") !== "helvetica") throw new Error("Helvetica selection failed");
  if (resolveNinSlipPdfFontFamily("times") !== "times") throw new Error("Times selection failed");
  if (resolveNinSlipPdfFontFamily("courier") !== "courier") throw new Error("Courier selection failed");
  if (resolveNinSlipPdfFontFamily("ocrb") !== "ocrb") throw new Error("OCR-B selection failed");
  if (resolveNinSlipPdfFontFamily("TIMES") !== "times") throw new Error("Font selection should be case-insensitive");
  if (resolveNinSlipPdfFontFamily("unsupported", "courier") !== "courier") throw new Error("Unsupported font must use a safe service-specific fallback");
  if (resolveNinSlipPdfFontFamily("helvetica;alert(1)" as unknown) !== "helvetica") throw new Error("Untrusted font input must not reach jsPDF");
});

Deno.test("NIN slip gender values render as uppercase M or F", () => {
  const cases: [unknown, string][] = [
    ["m", "M"], ["M", "M"], ["male", "M"], ["Male", "M"],
    ["f", "F"], ["F", "F"], ["female", "F"], ["Female", "F"],
    [" non-binary ", "NON BINARY"], ["", ""], [null, ""]
  ];
  for (const [input, expected] of cases) {
    if (formatNinSlipGender(input) !== expected) {
      throw new Error("Unexpected NIN gender formatting for " + String(input));
    }
  }
});

Deno.test("NIN QR full name uses given name first, then middle and family names", () => {
  const actual = formatNinSlipQrFullName(" Ada ", " Lovelace ", " Byron ");
  if (actual !== "ADA LOVELACE BYRON") throw new Error("QR name must use given-name-first order");
  if (formatNinSlipQrFullName("Ada", "", "Byron") !== "ADA BYRON") throw new Error("Missing middle name must not add an empty segment");
  if (formatNinSlipQrFullName("", "", "Byron") !== "BYRON") throw new Error("Single available name must be preserved");
});

Deno.test("Premium slip DOB is recovered from provider PDF only when the verified API omitted it", () => {
  const recovered = enrichNinSlipIdentityWithPdfDates(
    { firstName: "Test", surname: "Customer" },
    { dateOfBirth: "06/06/1992", issueDate: "18/11/2024" }
  );
  if (recovered.birthDate !== "06/06/1992" || recovered.dateOfBirth !== "06/06/1992" || recovered.dob !== "06/06/1992") {
    throw new Error("Provider PDF DOB fallback must populate canonical identity date aliases");
  }
  const preferred = enrichNinSlipIdentityWithPdfDates(
    { firstName: "Test", birthDate: "1990-01-01" },
    { dateOfBirth: "06/06/1992" }
  );
  if (preferred.birthDate !== "1990-01-01") throw new Error("Verified API DOB must take precedence over PDF fallback");
});


Deno.test("Arewa NIN V2 API DOB is normalized and calendar-validated", () => {
  if (normalizeNinSlipApiDate("1990-01-02") !== "02/01/1990") throw new Error("Documented ISO birthDate was not normalized");
  if (normalizeNinSlipApiDate("1990-02-30") !== "") throw new Error("Impossible DOB must be rejected");
  if (normalizeNinSlipApiDate("12/06/1994") !== "12/06/1994") throw new Error("Day-first provider DOB must be preserved");
  if (normalizeNinSlipApiDate("not returned") !== "") throw new Error("Missing DOB must remain empty");
});

Deno.test("Arewa NIN V2 API DOB supports nested aliases and object wrappers", () => {
  const payload = { data: { identity: { date_of_birth: { value: "1994-06-12" } } } };
  const raw = findNestedNinSlipDateValue(payload, ["birthDate", "birthdate", "date_of_birth", "dob"]);
  if (normalizeNinSlipApiDate(raw) !== "12/06/1994") throw new Error("Nested wrapped API DOB was not resolved");
});

Deno.test("DOB diagnostics return key paths only and never personal values", () => {
  const payload = { data: { birthDate: "1990-01-02", identity: { dob: "private-date" } } };
  const paths = findNinSlipDobKeyPaths(payload);
  if (!paths.includes("data.birthDate") || !paths.includes("data.identity.dob")) throw new Error("DOB key paths were not detected");
  if (paths.includes("private-date")) throw new Error("DOB values must never be exposed in diagnostics");
});
