export type NinSlipFieldKey =
  | "trackingId" | "nin" | "surname" | "firstName" | "middleName"
  | "gender" | "address" | "dateOfBirth" | "issueDate" | "sex";

export interface NinSlipFieldLayout {
  key: NinSlipFieldKey;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  minFontSize?: number;
  maxLines?: number;
  fontFamily?: "helvetica" | "times" | "courier" | "ocrb";
  fontStyle?: "normal" | "bold" | "italic" | "bolditalic";
  color?: [number, number, number];
  align?: "left" | "center" | "right";
}

export interface NinSlipLayout {
  code: "S701" | "S702" | "S703";
  fields: NinSlipFieldLayout[];
}

const layouts: Record<string, NinSlipLayout> = {
  S701: {
    code: "S701",
    fields: [
      { key: "trackingId", x: 10, y: 34, width: 25, fontSize: 6.8 },
      { key: "nin", x: 10, y: 49, width: 25, fontSize: 8 },
      { key: "surname", x: 36, y: 34, width: 30, fontSize: 7 },
      { key: "firstName", x: 36, y: 49, width: 30, fontSize: 7 },
      { key: "middleName", x: 36, y: 60, width: 30, fontSize: 7 },
      { key: "gender", x: 36, y: 65, width: 30, fontSize: 7 },
      { key: "address", x: 67, y: 42, width: 31, fontSize: 6.2, maxLines: 3 }
    ]
  },
  S702: {
    code: "S702",
    fields: [
      { key: "surname", x: 29.2, y: 18.4, width: 42, fontSize: 7.2 },
      { key: "firstName", x: 29.2, y: 24.6, width: 50, fontSize: 7.2 },
      { key: "dateOfBirth", x: 29.2, y: 31, width: 35, fontSize: 7 },
      { key: "issueDate", x: 78.2, y: 33.1, width: 17, fontSize: 6.8 },
      { key: "nin", x: 25.7, y: 40.6, width: 48, fontSize: 8 }
    ]
  },
  S703: {
    code: "S703",
    fields: [
      { key: "surname", x: 31.3, y: 19.2, width: 48, fontSize: 7.2 },
      { key: "firstName", x: 31.3, y: 25.2, width: 52, fontSize: 7.2 },
      { key: "dateOfBirth", x: 31.3, y: 32, width: 23, fontSize: 7 },
      { key: "sex", x: 56.2, y: 32, width: 17, fontSize: 7 },
      { key: "issueDate", x: 76.8, y: 34, width: 18, fontSize: 6.8 },
      { key: "nin", x: 25, y: 43, width: 50, fontSize: 8 }
    ]
  }
};

export function getNinSlipLayout(code: string): NinSlipLayout | null {
  return layouts[String(code || "").trim().toUpperCase()] || null;
}

export function parseNinSlipImageDimensions(
  bytes: Uint8Array,
  mimeType: string
): { width: number; height: number; format: "JPEG" | "PNG" } {
  if (mimeType === "image/png") {
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (bytes.length < 24 || !signature.every((value, index) => bytes[index] === value)) {
      throw new Error("The saved NIN template is not a valid PNG image.");
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (!width || !height) throw new Error("The saved NIN template has invalid image dimensions.");
    return { width, height, format: "PNG" };
  }

  if (mimeType !== "image/jpeg") {
    throw new Error("The saved NIN template must be a JPG or PNG image.");
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error("The saved NIN template is not a valid JPEG image.");
  }

  const startOfFrame = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) break;
    const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
    if (segmentLength < 2 || offset + segmentLength > bytes.length) break;
    if (startOfFrame.has(marker)) {
      if (segmentLength < 7) break;
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      if (!width || !height) break;
      return { width, height, format: "JPEG" };
    }
    offset += segmentLength;
  }
  throw new Error("Could not read the saved NIN template image dimensions.");
}

/** Format an 11-digit NIN for human-readable PDF display only. Stored and submitted values remain unmodified. */
export function formatNinSlipNumber(value: unknown): string {
  const original = String(value ?? "").trim();
  const digits = original.replace(/\D/g, "");
  return /^\d{11}$/.test(digits)
    ? digits.slice(0, 4) + " " + digits.slice(4, 7) + " " + digits.slice(7)
    : original;
}

export function editorPixelsToPdfPoints(value: unknown, imageWidth: number, pageWidth: number, legacyPoints = false): number {
  const parsed = Number(value);
  const safe = Number.isFinite(parsed) && parsed > 0 ? parsed : 7;
  if (legacyPoints) return Math.max(4, Math.min(18, safe));
  if (!Number.isFinite(imageWidth) || imageWidth <= 0 || !Number.isFinite(pageWidth) || pageWidth <= 0) {
    throw new Error("Template dimensions are required to scale font sizes accurately.");
  }
  // Admin font sizes are measured in source-template pixels. Scale that
  // physical pixel height by the template's actual PDF page width.
  return Math.max(0.5, Math.min(72, safe * pageWidth / imageWidth * 72 / 25.4));
}

export function fitImageContain(imageWidth: number, imageHeight: number, x: number, y: number, width: number, height: number): { x: number; y: number; width: number; height: number } {
  if (![imageWidth,imageHeight,x,y,width,height].every(Number.isFinite) || imageWidth<=0 || imageHeight<=0 || width<=0 || height<=0) throw new Error("Image or photo frame dimensions are invalid.");
  const scale=Math.min(width/imageWidth,height/imageHeight);
  const fittedWidth=imageWidth*scale,fittedHeight=imageHeight*scale;
  return {x:x+(width-fittedWidth)/2,y:y+(height-fittedHeight)/2,width:fittedWidth,height:fittedHeight};
}


function normalizeNinSlipKey(value: string): string {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findNestedNinSlipNode(source: unknown, aliases: string[]): unknown {
  const wanted = aliases.map(normalizeNinSlipKey);
  const roots = Array.isArray(source) ? source : [source];
  for (const alias of wanted) {
    const seen = new Set<object>();
    const visit = (value: unknown, depth: number): unknown => {
      if (!value || typeof value !== "object" || depth > 7 || seen.has(value as object)) return undefined;
      seen.add(value as object);
      if (Array.isArray(value)) {
        for (const item of value) {
          const found = visit(item, depth + 1);
          if (found !== undefined) return found;
        }
        return undefined;
      }
      const entries = Object.entries(value as Record<string, unknown>);
      for (const [key, child] of entries) {
        if (normalizeNinSlipKey(key) === alias && child !== undefined && child !== null && typeof child !== "object" && !(typeof child === "string" && !child.trim())) return child;
      }
      for (const [key, child] of entries) {
        if (/pdf|document|signature|token|credential|secret/i.test(key)) continue;
        if (child && typeof child === "object") {
          const found = visit(child, depth + 1);
          if (found !== undefined) return found;
        }
      }
      return undefined;
    };
    for (const root of roots) {
      const found = visit(root, 0);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

export function findNestedNinSlipValue(source: unknown, aliases: string[]): string {
  const value = findNestedNinSlipNode(source, aliases);
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  return "";
}

const NIN_PHOTO_KEYS = new Set([
  "photo","photograph","passportphoto","passportimage","photourl","photographurl",
  "photobase64","imagebase64","faceimage","facephoto","customerphoto",
  "biometricphoto","profilephoto","photoimage"
].map(normalizeNinSlipKey));
const NIN_GENERIC_IMAGE_KEYS = new Set(["image","imageurl","picture","portrait"].map(normalizeNinSlipKey));

function unwrapNinPhotoCandidate(value: unknown, depth = 0): string[] {
  if (depth > 6 || value === null || value === undefined) return [];
  if (typeof value === "string") {
    const text = value.trim();
    if (!text || /^(n\/?a|none|null|undefined|not available|not provided|no photo)$/i.test(text)) return [];
    if (/^https:\/\//i.test(text) || /^data:image\/(png|jpeg|jpg);base64,/i.test(text)) return [text];
    const compact = text.replace(/\s+/g, "");
    return compact.length >= 32 && /^[a-z0-9+/]+={0,2}$/i.test(compact) ? [compact] : [];
  }
  if (Array.isArray(value)) return value.flatMap(item => unwrapNinPhotoCandidate(item, depth + 1));
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const out: string[] = [];
    for (const key of ["url","uri","src","base64","data","content","value","image","photo","photograph"]) {
      if (record[key] !== undefined) out.push(...unwrapNinPhotoCandidate(record[key], depth + 1));
    }
    return out;
  }
  return [];
}

export function findNestedNinSlipPhotoCandidates(source: unknown): string[] {
  const strong: string[] = [];
  const generic: string[] = [];
  const seen = new Set<object>();
  const add = (target: string[], value: unknown) => {
    for (const candidate of unwrapNinPhotoCandidate(value)) {
      if (!target.includes(candidate)) target.push(candidate);
      if (strong.length + generic.length >= 12) return;
    }
  };
  const visit = (value: unknown, depth: number): void => {
    if (depth > 10 || !value || typeof value !== "object" || seen.has(value as object) || strong.length + generic.length >= 12) return;
    seen.add(value as object);
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    const entries = Object.entries(value as Record<string, unknown>);
    // Prefer explicitly named biometric/photo fields over generic image keys
    // so an unrelated logo, QR, or document image is never selected first.
    for (const [key, child] of entries) {
      const normalized = normalizeNinSlipKey(key);
      if (NIN_PHOTO_KEYS.has(normalized)) add(strong, child);
      else if (NIN_GENERIC_IMAGE_KEYS.has(normalized)) add(generic, child);
    }
    for (const [key, child] of entries) {
      if (/pdf|document|signature|token|credential|secret/i.test(key)) continue;
      if (child && typeof child === "object") visit(child, depth + 1);
    }
  };
  const roots = Array.isArray(source) ? source : [source];
  for (const root of roots) visit(root, 0);
  return [...strong, ...generic].slice(0, 12);
}

export function findNestedNinSlipPhoto(source: unknown): string {
  return findNestedNinSlipPhotoCandidates(source)[0] || "";
}

/** Normalize gender labels for compact NIN slip fields (M/F), without changing source records. */
/** Build the QR display name in given-name-first order, followed by middle and family names. */
export function formatNinSlipQrFullName(firstName: unknown, middleName: unknown, lastName: unknown): string {
  return [firstName, middleName, lastName]
    .map(value => String(value ?? "").replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ")
    .toUpperCase();
}

export function formatNinSlipGender(value: unknown): string {
  const gender = String(value ?? "").trim().toLowerCase().replace(/[._-]+/g, " ").replace(/\s+/g, " ");
  if (!gender) return "";
  if (["m", "male", "man"].includes(gender)) return "M";
  if (["f", "female", "woman"].includes(gender)) return "F";
  return gender.toUpperCase();
}

export function formatNinSlipDate(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(text);
  return iso ? iso[3] + "/" + iso[2] + "/" + iso[1] : text;
}

/** Normalize a DOB returned by the identity API; reject impossible dates. */
export function normalizeNinSlipApiDate(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text || /^(?:n\/?a|none|null|undefined|not available|not provided)$/i.test(text)) return "";
  let year = 0, month = 0, day = 0;
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/.exec(text);
  const dayFirst = /^(\d{1,2})[/.\\-](\d{1,2})[/.\\-](\d{4})$/.exec(text);
  if (iso) {
    year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]);
  } else if (dayFirst) {
    day = Number(dayFirst[1]); month = Number(dayFirst[2]); year = Number(dayFirst[3]);
  } else {
    const months: Record<string, number> = {
      jan:1,january:1,feb:2,february:2,mar:3,march:3,apr:4,april:4,may:5,
      jun:6,june:6,jul:7,july:7,aug:8,august:8,sep:9,sept:9,september:9,
      oct:10,october:10,nov:11,november:11,dec:12,december:12
    };
    const named = /^(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4})$/.exec(text) ||
      /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(text);
    if (!named) return "";
    if (/^\d/.test(named[1])) {
      day = Number(named[1]); month = months[named[2].toLowerCase()] || 0; year = Number(named[3]);
    } else {
      month = months[named[1].toLowerCase()] || 0; day = Number(named[2]); year = Number(named[3]);
    }
  }
  if (!Number.isInteger(year) || year < 1900 || year > new Date().getUTCFullYear() ||
      !Number.isInteger(month) || month < 1 || month > 12 ||
      !Number.isInteger(day) || day < 1 || day > 31) return "";
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return String(day).padStart(2, "0") + "/" + String(month).padStart(2, "0") + "/" + String(year);
}

/** Return DOB-like JSON key paths only; never expose identity values in logs. */
export function findNinSlipDobKeyPaths(source: unknown): string[] {
  const aliases = new Set([
    "birthdate","birth_date","birthDate","date_of_birth","dateOfBirth","dob","dateofbirth",
    "birth_date_value","date_of_birth_value","dob_value","birthdate_value","birthDateValue",
    "dateOfBirthValue","birth_date_formatted","birthDateFormatted","date_of_birth_formatted",
    "dateOfBirthFormatted","dob_formatted","dobFormatted","birth_date_text","birthDateText",
    "date_of_birth_text","dateOfBirthText","date_of_birth_date","birth_date_of_birth"
  ].map(normalizeNinSlipKey));
  const paths: string[] = [];
  const seen = new Set<object>();
  const visit = (value: unknown, path: string, depth: number): void => {
    if (!value || typeof value !== "object" || depth > 10 || seen.has(value as object) || paths.length >= 20) return;
    seen.add(value as object);
    if (Array.isArray(value)) {
      value.forEach((child, index) => visit(child, path + "[" + index + "]", depth + 1));
      return;
    }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (/pdf|document|signature|token|credential|secret/i.test(key)) continue;
      const next = path ? path + "." + key : key;
      if (aliases.has(normalizeNinSlipKey(key)) && !paths.includes(next)) paths.push(next);
      if (child && typeof child === "object") visit(child, next, depth + 1);
    }
  };
  const roots = Array.isArray(source) ? source : [source];
  roots.forEach((root, index) => visit(root, Array.isArray(source) ? "[" + index + "]" : "", 0));
  return paths;
}

const NIN_SLIP_DATE_TOKEN = "(?:\\d{1,2}[\\/.-]\\d{1,2}[\\/.-]\\d{4}|\\d{4}[\\/.-]\\d{1,2}[\\/.-]\\d{1,2}|\\d{1,2}\\s+[A-Za-z]{3,9}\\s*,?\\s*\\d{4}|[A-Za-z]{3,9}\\s+\\d{1,2},?\\s+\\d{4})";

function normalizeExtractedNinSlipDate(value: string): string {
  const text = String(value || "").trim().replace(/,/g, "");
  const iso = /^(\d{4})[\/.-](\d{1,2})[\/.-](\d{1,2})$/.exec(text);
  if (iso) return iso[3].padStart(2,"0") + "/" + iso[2].padStart(2,"0") + "/" + iso[1];
  const numeric = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(text);
  if (numeric) return numeric[1].padStart(2,"0") + "/" + numeric[2].padStart(2,"0") + "/" + numeric[3];
  const months: Record<string,string> = {
    jan:"01",january:"01",feb:"02",february:"02",mar:"03",march:"03",
    apr:"04",april:"04",may:"05",jun:"06",june:"06",jul:"07",july:"07",
    aug:"08",august:"08",sep:"09",sept:"09",september:"09",oct:"10",
    october:"10",nov:"11",november:"11",dec:"12",december:"12"
  };
  const dayMonth = /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/.exec(text);
  if (dayMonth && months[dayMonth[2].toLowerCase()]) {
    return dayMonth[1].padStart(2,"0") + "/" + months[dayMonth[2].toLowerCase()] + "/" + dayMonth[3];
  }
  const monthDay = /^([A-Za-z]{3,9})\s+(\d{1,2})\s+(\d{4})$/.exec(text);
  if (monthDay && months[monthDay[1].toLowerCase()]) {
    return monthDay[2].padStart(2,"0") + "/" + months[monthDay[1].toLowerCase()] + "/" + monthDay[3];
  }
  return text;
}

/**
 * Extract only explicitly labelled DOB and NIN issue dates from searchable PDF
 * text. Submission and verification dates are deliberately not issue dates.
 */
export function extractNinSlipDatesFromPdfText(source: unknown): { dateOfBirth: string; issueDate: string } {
  const text = String(source ?? "").replace(/\u00a0/g," ").replace(/\s+/g," ").trim();
  if (!text) return {dateOfBirth:"",issueDate:""};
  const find = (labels: string[]): string => {
    const expression = new RegExp("(?:^|\\b)(?:"+labels.join("|")+")\\b\\s*[:：-]?\\s*("+NIN_SLIP_DATE_TOKEN+")","i");
    const match = expression.exec(text);
    return match ? normalizeExtractedNinSlipDate(match[1]) : "";
  };
  return {
    dateOfBirth: find(["DATE OF BIRTH","BIRTH DATE","DOB"]),
    issueDate: find(["DATE OF ISSUE","ISSUE DATE","DATE ISSUED","ISSUED ON","DATE OF ISSUANCE","ISSUANCE DATE"])
  };
}

/**
 * Extract a date from provider fields whose values may be plain strings,
 * numbers, or wrapper objects such as { value: "1992-06-06" }.
 * Only unwrap well-known scalar/date properties to avoid selecting unrelated
 * values from a provider response object.
 */
function unwrapNinSlipDateValue(value: unknown, depth = 0): string {
  if (depth > 5 || value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") {
    const text = String(value).trim();
    return /^(?:|n\/?a|none|null|undefined|not available|not provided)$/i.test(text) ? "" : text;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = unwrapNinSlipDateValue(item, depth + 1);
      if (found) return found;
    }
    return "";
  }
  if (typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  for (const key of ["value", "date", "formatted", "display", "text", "datetime", "dateValue", "result", "data", "response"]) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      const found = unwrapNinSlipDateValue(record[key], depth + 1);
      if (found) return found;
    }
  }
  const day = record.day ?? record.dd;
  const month = record.month ?? record.mm;
  const year = record.year ?? record.yyyy;
  if (day !== undefined && month !== undefined && year !== undefined) {
    const d = String(day).trim().padStart(2, "0");
    const m = String(month).trim().padStart(2, "0");
    const y = String(year).trim();
    if (/^\d{1,2}$/.test(d) && /^\d{1,2}$/.test(m) && /^\d{4}$/.test(y)) return d + "/" + m + "/" + y;
  }
  return "";
}

/** Resolve provider DOB/issue-date aliases, including object-wrapped values. */
export function findNestedNinSlipDateValue(source: unknown, aliases: string[]): string {
  const wanted = new Set(aliases.map(normalizeNinSlipKey));
  const roots = Array.isArray(source) ? source : [source];
  const seen = new Set<object>();
  const visit = (value: unknown, depth: number): string => {
    if (!value || typeof value !== "object" || depth > 10 || seen.has(value as object)) return "";
    seen.add(value as object);
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = visit(item, depth + 1);
        if (found) return found;
      }
      return "";
    }
    const entries = Object.entries(value as Record<string, unknown>);
    for (const [key, child] of entries) {
      if (wanted.has(normalizeNinSlipKey(key))) {
        const found = unwrapNinSlipDateValue(child);
        if (found) return found;
      }
    }
    for (const [key, child] of entries) {
      if (/pdf|document|signature|token|credential|secret/i.test(key)) continue;
      if (child && typeof child === "object") {
        const found = visit(child, depth + 1);
        if (found) return found;
      }
    }
    return "";
  };
  for (const root of roots) {
    const found = visit(root, 0);
    if (found) return found;
  }
  return "";
}

/** Resolve DOB and issue-date values for template keys saved in different naming styles. */
export function resolveNinSlipTemplateDateValue(fieldName: string, values: Record<string, string>): string {
  const key = normalizeNinSlipKey(fieldName);
  const aliases: Record<string, string> = {
    dateofbirth: "dateOfBirth", dob: "dateOfBirth", birthdate: "dateOfBirth",
    issuedate: "issueDate", dateofissue: "issueDate", dateissued: "issueDate",
    issueddate: "issueDate", issuancedate: "issueDate", dateofissuance: "issueDate"
  };
  const mapped = aliases[key];
  return mapped ? String(values[mapped] || "") : "";
}

/** Prefer the verified API DOB; recover it from the provider-original PDF only when the API omitted it. */
export function enrichNinSlipIdentityWithPdfDates(identity: unknown, dates: { dateOfBirth?: string; issueDate?: string }): Record<string, unknown> {
  const source = identity && typeof identity === "object" && !Array.isArray(identity)
    ? identity as Record<string, unknown>
    : {};
  const existingDob = findNestedNinSlipDateValue(source, [
    "birthdate","birth_date","birthDate","date_of_birth","dateOfBirth","dob",
    "birth_date_value","date_of_birth_value","dob_value"
  ]);
  const existingIssue = findNestedNinSlipDateValue(source, [
    "issue_date","issueDate","date_of_issue","dateOfIssue","issued_date","date_issued",
    "dateIssued","issuedate","issued_on","issuedOn","document_issue_date",
    "date_of_issuance","dateOfIssuance","issuance_date","card_issue_date","cardIssueDate"
  ]);
  return {
    ...source,
    ...(existingDob || !dates.dateOfBirth ? {} : {
      birthDate: dates.dateOfBirth,
      dateOfBirth: dates.dateOfBirth,
      dob: dates.dateOfBirth
    }),
    ...(existingIssue || !dates.issueDate ? {} : { issueDate: dates.issueDate })
  };
}

/** Restrict PDF text rendering to the three built-in jsPDF font families. */
export type NinSlipPdfFontFamily = "helvetica" | "times" | "courier" | "ocrb";
export function resolveNinSlipPdfFontFamily(value: unknown, fallback: NinSlipPdfFontFamily = "helvetica"): NinSlipPdfFontFamily {
  const allowed = new Set<NinSlipPdfFontFamily>(["helvetica", "times", "courier", "ocrb"]);
  const candidate = String(value ?? "").trim().toLowerCase();
  return allowed.has(candidate as NinSlipPdfFontFamily)
    ? candidate as NinSlipPdfFontFamily
    : allowed.has(fallback) ? fallback : "helvetica";
}
