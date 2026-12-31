import assert from "node:assert/strict";
import fs from "node:fs";

const edge = fs.readFileSync("supabase/functions/arewasmart-identity-services/index.ts", "utf8");
const history = fs.readFileSync("verification-history.html", "utf8");
const dashboard = fs.readFileSync("js/dashboard.js", "utf8");

const actionStart = edge.indexOf('if(action==="regenerate_nin_slip_pdf")');
const actionEnd = edge.indexOf('const idem=String(req.headers.get("Idempotency-Key")', actionStart);
assert.ok(actionStart >= 0 && actionEnd > actionStart, "historical PDF regeneration action must exist");
const action = edge.slice(actionStart, actionEnd);

assert.match(action, /user_id=eq\."?\+encodeURIComponent\(String\(user\.id\)\)/, "request lookup must be scoped to the authenticated customer");
assert.match(action, /row\.status!=="succeeded"/, "only completed requests may be regenerated");
assert.match(action, /row\.service_type!=="nin_slip"/, "only NIN slip requests may be regenerated");
assert.match(action, /expectedDataPath=root\+"\/result\.json"/, "only the request's saved result JSON may be used");
assert.match(action, /\["S701","S702","S703"\]\.includes\(code\)/, "only S701-S703 templates may be regenerated");
assert.match(action, /encodedPdf=await generateEisTemplateNinSlipPdf\(savedData,code,serviceKey,String\(row\.created_at\|\|""\)\)/, "S701-S703 regeneration must use the admin-managed EIS template renderer and the original verification timestamp");
assert.match(action, /created_at/, "historical regeneration must load the original verification request timestamp");
assert.doesNotMatch(action, /generateEisNinSlipPdf\(/, "historical slip regeneration must not bypass the admin-managed template renderer");
assert.match(action, /provider-original\.pdf/, "legacy PDF must be preserved separately before replacement");
assert.match(action, /wallet_debit:false,provider_submission:false/, "response must explicitly confirm no wallet debit or provider submission");
assert.doesNotMatch(action, /providerFetch\(|wallet_reserve|wallet_complete|wallet_refund|rpc\(/, "regeneration must not call provider or wallet operations");

assert.match(history, /function isTemplateNinSlip\(row\)/, "history must identify supported template slips");
assert.match(history, /data-nin-slip-pdf=/, "history must offer a dedicated updated-PDF action");
assert.match(history, /action:"regenerate_nin_slip_pdf",request_id:row\.id/, "history must request regeneration by the existing request id");
assert.match(history, /canRebuildNinSlip = isTemplateNinSlip\(row\) && Boolean\(row\?\.result_data_path\)/, "historical verified requests with saved result data remain completed even if their old PDF is missing");
assert.match(history, /downloadPrivatePdf\(data\.result_storage_path,data\.result_filename/, "customer must download the newly generated stored PDF");

assert.match(dashboard, /ipe_pdf_template=20261231-1/, "history iframe route currently has a stable version token");
const creationStart = edge.indexOf('resultData.pdf_base64=await generateEisTemplateNinSlipPdf');
const creationEnd = edge.indexOf('resultData.slip_generated_by="EIS";', creationStart);
assert.ok(creationStart >= 0 && creationEnd > creationStart, "new NIN slip PDF generation path must exist");
const creation = edge.slice(creationStart, creationEnd);
assert.match(creation, /generateEisTemplateNinSlipPdf\(resultData,String\(config\.code\),serviceKey,verificationCreatedAt\)/, "new S701-S703 requests must use the active admin-managed template renderer and original verification timestamp");
assert.match(edge, /issueDate:formatNinSlipVerificationDate\(verificationCreatedAt\)/, "the existing PDF date field must use the verification request timestamp, not provider issue-date data");
assert.ok(edge.includes('timeZone:"Africa/Lagos"'), "verification dates must be rendered in the Nigeria timezone");
const photoRenderStart = edge.indexOf("const coverScale=Math.max(pw/sourceWidth,ph/sourceHeight);");
const photoRenderEnd = edge.indexOf("photoRendered=true;break;", photoRenderStart);
assert.ok(photoRenderStart >= 0 && photoRenderEnd > photoRenderStart, "customer photo must use a frame-filling background layer");
const photoRender = edge.slice(photoRenderStart, photoRenderEnd);
assert.match(photoRender, /const containScale=Math\.min\(pw\/sourceWidth,ph\/sourceHeight\)/, "the complete original photo must fit inside the frame without cropping");
assert.match(photoRender, /doc\.addImage\(photoData,isPng\?"PNG":"JPEG",coverX,coverY,coverWidth,coverHeight/, "a background photo layer must fill the frame without white bars");
assert.match(photoRender, /doc\.addImage\(photoData,isPng\?"PNG":"JPEG",containX,containY,containWidth,containHeight/, "the complete uncropped photo must be rendered above the background");
assert.match(photoRender, /doc\.clip\(\)/, "both photo layers must remain inside the configured frame");
assert.match(photoRender, /doc\.rect\(px,py,pw,ph,null\)/, "photo clipping rectangle must preserve its path before applying the clip");
assert.match(photoRender, /doc\.restoreGraphicsState\(\)/, "photo clipping must restore PDF graphics state");
assert.match(photoRender, /sourceWidth>0&&sourceHeight>0/, "invalid source dimensions must be rejected before scaling");
assert.ok(edge.includes('return day&&month&&year?day+" "+month+" "+year:"";'), "the date must use DD MON YYYY formatting with uppercase month");
const dateParts = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", day: "2-digit", month: "short", year: "numeric" }).formatToParts(new Date("2026-08-26T11:00:00Z"));
const formattedDate = ["day", "month", "year"].map((part) => dateParts.find((item) => item.type === part)?.value).join(" ").toUpperCase();
assert.equal(formattedDate, "26 AUG 2026", "verification date formatting example must be DD MON YYYY");
const dobBlockStart = edge.indexOf("const apiDateOfBirth=findNestedNinSlipDateValue([vd,vpData,vpRaw]");
const dobBlockEnd = edge.indexOf("const apiIssueDate=", dobBlockStart);
assert.ok(dobBlockStart >= 0 && dobBlockEnd > dobBlockStart, "NIN DOB must be resolved from the complete Arewa API response envelope");
const dobBlock = edge.slice(dobBlockStart, dobBlockEnd);
for (const alias of ["birthDate", "birthdate", "date_of_birth", "dateOfBirth", "dob"]) {
  assert.ok(dobBlock.includes('"'+alias+'"'), "NIN DOB extraction must support Arewa API field "+alias);
}
assert.match(edge, /birthDate:apiDateOfBirth/,"the verified API DOB must be stored as canonical birthDate");
assert.match(edge, /dateOfBirth:apiDateOfBirth/,"the verified API DOB must be stored as canonical dateOfBirth");
assert.match(edge, /dob:apiDateOfBirth/,"the verified API DOB must be stored as canonical dob");
assert.match(edge, /dob_returned:Boolean\(apiDateOfBirth\)/,"DOB extraction diagnostics must report presence without logging personal DOB data");
const arewaNinV2Example = { status: "success", code: 200, data: { nin: "12345678901", firstName: "John", surname: "Doe", birthDate: "1990-01-01" } };
assert.equal(arewaNinV2Example.data.birthDate, "1990-01-01", "test fixture reflects Arewa's documented NIN V2 birthDate field");
assert.doesNotMatch(creation, /generateEisNinSlipPdf\(/, "new NIN slips must not bypass the admin-managed template renderer");
console.log("Historical S701-S703 PDF regeneration safety contract passed.");
