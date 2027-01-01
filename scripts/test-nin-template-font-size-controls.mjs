import assert from "node:assert/strict";
import fs from "node:fs";

const admin = fs.readFileSync("js/admin.js", "utf8");
const html = fs.readFileSync("admin.html", "utf8");
const renderer = fs.readFileSync("supabase/functions/arewasmart-identity-services/index.ts", "utf8");
const pdfFonts = fs.readFileSync("supabase/functions/arewasmart-identity-services/pdf-fonts.ts", "utf8");

assert.match(admin, /const VT_MAX_TEMPLATE_FONT_SIZE\s*=\s*70\s*;/,
  "the NIN Template Studio must define the expanded 70px template-font limit");
assert.match(admin, /Math\.min\(VT_MAX_TEMPLATE_FONT_SIZE,Number\(layout\.fontSize\)\|\|7\)/,
  "saved template fonts above the old 24px limit must load without being truncated");
assert.match(admin, /Math\.min\(VT_MAX_TEMPLATE_FONT_SIZE,Number\(element\.fontSize\)\|\|7\)/,
  "saving a template must preserve the expanded font-size range");
assert.match(admin, /k==="fontSize"\?VT_MAX_TEMPLATE_FONT_SIZE:100/,
  "the live font-size editor must accept values through the expanded limit");
assert.match(admin, /previewCanvas\.clientWidth\/previewImage\.naturalWidth/,
  "the preview must continue scaling text against the original artwork width");
assert.match(html, /js\/admin\.js\?v=94/,
  "the browser must load the updated template editor script");
assert.match(renderer, /trackingId:get\(\["tracking_id","trackingId","trackingID","tracking_no","trackingNo","tracking_number","trackingNumber","nin_tracking_id","ninTrackingId","enrolment_tracking_id","enrolmentTrackingId","enrollment_tracking_id","enrollmentTrackingId","tracking_code","trackingCode"\]\)/, "the slip Tracking ID must come only from explicit NIN tracking fields");
assert.doesNotMatch(renderer.match(/trackingId:get\(\[[^\]]+\]\)/)?.[0] || "", /reference|transaction_ref|transaction_reference/i, "EIS transaction references must never be substituted for the NIMC Tracking ID");
assert.match(renderer, /editorPixelsToPdfPoints\(layout\.fontSize,imageWidth,pageWidth,legacyFontUnits\)/,
  "the PDF renderer must convert the saved template-pixel font using the real artwork and page dimensions");
assert.match(renderer, /editorPixelsToPdfPoints\(layout\.minFontSize\|\|layout\.fontSize,imageWidth,pageWidth,legacyFontUnits\)/,
  "the PDF auto-fit minimum must use the same artwork-aware physical scale");

console.log("NIN template font-size editor and PDF scaling contract passed.");

assert.match(html, /id="vt-el-fontFamily"/, "the NIN Template Studio must expose PDF font family selection");
assert.match(html, /id="vt-apply-font-all"/, "the editor must allow applying one selected family to all text elements");
assert.match(html, /id="vt-font-library"/, "the NIN Studio must provide a dedicated PDF-wide typography library");
assert.match(html, /data-vt-global-font="ocrb"/, "the font library must offer OCR-B");
assert.match(html, /data-vt-global-font="helvetica"/, "the font library must offer Helvetica");
assert.match(html, /data-vt-global-font="times"/, "the font library must offer Times New Roman");
assert.match(html, /data-vt-global-font="courier"/, "the font library must offer Courier New");
assert.match(html, /id="vt-apply-global-font"/, "the Studio must expose a one-click apply-to-entire-PDF action");
assert.match(html, /style="font-family:Tinos,serif"/, "font specimens must be shown using their own typeface styling");
assert.match(admin, /function vtApplyFontToAll\(familyOverride\)/, "the global font action must work independently of the currently selected field");
assert.match(admin, /element\.fontFamily=family;element\.bold=bold/, "the global font action must apply consistently to every text and data field");
assert.match(html, /js\/admin\.js\?v=94/, "the browser must load the updated typography controls");

assert.match(admin, /pdfFontFamily:vtPdfFontFamily\(element\.fontFamily/, "the selected font must be persisted in each renderer field profile");
assert.match(admin, /function vtApplyFontToAll\(familyOverride\)/, "the editor must support a consistent font across the complete slip without requiring a selected field");
assert.match(renderer, /resolveNinSlipPdfFontFamily\(profile\.fontFamilyVersion>=1\?layout\.pdfFontFamily:undefined,\["S701","S703"\]\.includes\(code\)\?"ocrb":"helvetica"\)/, "the PDF renderer must honor saved font choices and default S701/S703 to embedded OCR-B");
assert.match(renderer, /const renderFontFamily=resolveNinSlipPdfFontFamily\(profile\.fontFamilyVersion>=1\?layout\.pdfFontFamily:undefined,\["S701","S703"\]\.includes\(code\)\?"ocrb":"helvetica"\)/, "the generated NIN PDF fields must use the selected font family");
console.log("NIN PDF font-family selection contract passed.");

assert.match(html, /<option value="ocrb">OCR-B/, "the Admin editor must offer OCR-B");
assert.match(admin, /new Set\(\["helvetica","times","courier","ocrb","roboto","lato","montserrat","merriweather"\]\)/, "the editor must validate OCR-B and the expanded PDF font family selection");
assert.match(renderer, /addFileToVFS\("OCR-B.ttf",OCR_B_TTF_BASE64\)/, "the generated PDF must embed the OCR-B font");
assert.match(renderer, /addFont\("OCR-B.ttf","OCR-B","normal"\)/, "the PDF renderer must register OCR-B");
assert.match(renderer, /renderFontFace=\(\{ocrb:"OCR-B",roboto:"Roboto",lato:"Lato",montserrat:"Montserrat",merriweather:"Merriweather"\} as Record<string,string>\)\[renderFontFamily\]\|\|renderFontFamily/, "the renderer must resolve exact registered font face names for every PDF family");
console.log("NIN OCR-B embedded-font contract passed.");

assert.match(renderer, /drawTemplateText\(lines,anchorX,baselineY,[\s\S]*?renderFontFamily,renderFontStyle\)/, "the PDF renderer must apply the Bold setting to selected fonts");
assert.match(renderer, /fontStyle==="bold"&&fontFamily==="ocrb"\)doc\.text\(value,x\+0\.16,y,options\)/, "OCR-B bold must use a clearly visible synthetic weight in generated PDFs");
assert.match(admin, /textShadow:\(e\.bold&&previewFamily==="ocrb"\)/, "the canvas preview must visibly reflect OCR-B bold selection");
assert.match(admin, /addEventListener\("change",vtUpdateElement\)/, "font, alignment and bold controls must also commit on change events");

assert.match(html, /id="vt-studio-title"/, "the NIN Studio must expose a service-specific title");
assert.match(admin, /function vtUpdateStudioHeading\(\)/, "the Studio heading and guidance must follow the selected service");
assert.match(admin, /Standard NIN Slip Template Studio/, "Standard must have its own clearly identified Studio view");
assert.match(admin, /S702:\{title:"Standard NIN Slip Template Studio"/, "Standard-specific guidance must explain its separate artwork and layout");
assert.match(admin, /\^NIN-\(S701\|S702\|S703\)\$/, "Standard must use the same managed-template editor path as Regular and Premium");
assert.match(admin, /const nextProfiles=\{\.\.\.profiles,\[code\]:/, "saving Standard must update only its own S702 renderer profile");
assert.match(admin, /surname:"lastName"/, "the Standard surname field must load into the editable Studio");
assert.match(admin, /dateOfBirth:"birthDate"/, "the Standard DOB field must load into the editable Studio");
assert.match(admin, /birthDate:"dateOfBirth"/, "the Standard DOB field must save back to the renderer contract");
assert.match(renderer, /\["S701","S702","S703"\]\.includes\(code\)/, "the PDF renderer must continue using the admin-managed artwork for Standard slips");
console.log("Standard NIN Slip Studio isolation and renderer contract passed.");

assert.match(html, /id="vt-artwork-canvas"[\s\S]*?id="vt-element-layer"/,
  "the editor overlay must be a child of the exact artwork canvas, not the padded preview stage");
assert.match(html, /#vt-artwork-canvas\{position:relative;display:block;width:100%/,
  "the artwork canvas must size itself from the rendered template image");
assert.match(admin, /previewCanvas=\$\("vt-artwork-canvas"\)/,
  "preview font scaling must use the exact artwork width");
assert.equal((admin.match(/getBoundingClientRect\(\)/g)||[]).length >= 2, true,
  "drag and resize must use a measured artwork coordinate surface");
assert.match(admin, /getBoundingClientRect\(\),sx=ev\.clientX,sy=ev\.clientY,ox=e\.x,oy=e\.y/,
  "drag movement must be normalized against the artwork canvas");
assert.match(admin, /getBoundingClientRect\(\),sx=ev\.clientX,sy=ev\.clientY,ow=e\.width,oh=e\.height/,
  "resize movement must be normalized against the artwork canvas");
assert.match(renderer, /px=pageWidth\*x\/100,py=templatePageHeight\*y\/100,pw=pageWidth\*width\/100,ph=templatePageHeight\*height\/100/,
  "PDF positions and sizes must use the same normalized artwork coordinate system as the Admin canvas");
console.log("NIN template artwork-coordinate alignment contract passed.");


assert.match(html, /data-vt-global-font="roboto"/, "the Studio must offer Roboto");
assert.match(html, /data-vt-global-font="lato"/, "the Studio must offer Lato");
assert.match(html, /data-vt-global-font="montserrat"/, "the Studio must offer Montserrat");
assert.match(html, /data-vt-global-font="merriweather"/, "the Studio must offer Merriweather");
assert.match(admin, /"roboto","lato","montserrat","merriweather"/, "the editor must validate the expanded PDF font families");
assert.match(renderer, /addFileToVFS\("Roboto-Regular.ttf",ROBOTO_TTF_BASE64\)/, "the PDF must embed Roboto");
assert.match(renderer, /addFileToVFS\("Lato-Regular.ttf",LATO_TTF_BASE64\)/, "the PDF must embed Lato");
assert.match(renderer, /addFileToVFS\("Montserrat-Regular.ttf",MONTSERRAT_TTF_BASE64\)/, "the PDF must embed Montserrat");
assert.match(renderer, /addFileToVFS\("Merriweather-Regular.ttf",MERRIWEATHER_TTF_BASE64\)/, "the PDF must embed Merriweather");

assert.match(html, /<span class="vt-font-name" style="font-family:Arimo,Arial,sans-serif">Helvetica<\/span>/, "font names must be rendered in their corresponding typeface");
assert.match(html, /family=Lato:wght@400;700/, "Admin Studio must load Lato for live font specimens");
assert.match(admin, /const globalFont=vtElements\.find\(element=>\["field","text"\]\.includes\(element\.kind\)\)\?\.fontFamily/, "the global font picker must reflect the saved template typography when loaded");
assert.match(renderer, /fontStyle==="bold"&&\["roboto","lato","montserrat","merriweather"\]\.includes\(fontFamily\)\)doc\.text\(value,x\+0\.14,y,options\)/, "bundled font families must use a clearly visible synthetic bold weight in generated PDFs");
assert.match(renderer, /doc\.setFont\(renderFontFace,\["roboto","lato","montserrat","merriweather"\]\.includes\(renderFontFamily\)\?"normal":renderFontStyle\)/, "embedded regular faces must be registered safely before synthetic bold rendering");

assert.match(renderer, /from "\.\/pdf-fonts\.ts"/, "the PDF renderer must import the bundled font asset module");
assert.match(pdfFonts, /export const ROBOTO_TTF_BASE64 = "[A-Za-z0-9+/=]+";/, "Roboto TTF must be bundled as valid base64");
assert.match(pdfFonts, /export const LATO_TTF_BASE64 = "[A-Za-z0-9+/=]+";/, "Lato TTF must be bundled as valid base64");
assert.match(pdfFonts, /export const MONTSERRAT_TTF_BASE64 = "[A-Za-z0-9+/=]+";/, "Montserrat TTF must be bundled as valid base64");
assert.match(pdfFonts, /export const MERRIWEATHER_TTF_BASE64 = "[A-Za-z0-9+/=]+";/, "Merriweather TTF must be bundled as valid base64");

assert.match(admin, /card\.addEventListener\("click",\(\)=>\{const family=card\.dataset\.vtGlobalFont[\s\S]*?vtApplyFontToAll\(family\);\}\)/, "tapping a font specimen must apply that font to the entire PDF immediately");
assert.match(admin, /vt-global-font-bold.*?addEventListener\("change"/, "changing the global bold option must apply the selected typeface weight to every PDF field");

assert.match(renderer, /roboto:"Roboto",lato:"Lato",montserrat:"Montserrat",merriweather:"Merriweather"/, "the PDF renderer must use the exact registered case-sensitive font face names");

assert.match(html, /id="vt-font-live-preview"/, "the font library must include a dedicated live typeface preview");
assert.match(html, /id="vt-font-live-sample">EIS Digital Services[\s\S]*?1234 567 890</, "the live preview must show the four requested EIS brand and number specimens");
assert.match(admin, /function vtUpdateLiveFontPreview\(family,bold=/, "the selected font must update the shared live specimen immediately");
assert.match(admin, /sample\.style\.setProperty\("font-family",cssFamily,"important"\)/, "the live specimen must use the exact selected font family");
assert.match(admin, /vtUpdateLiveFontPreview\(family,bold\)/, "applying a PDF-wide font must keep the live specimen synchronized");
assert.match(admin, /document\.fonts\.load\(/, "the preview must wait for the selected web font to load before considering the specimen ready");
console.log("NIN live font specimen preview contract passed.\n");

assert.match(html, /fonts\.googleapis\.com\/css2\?family=Arimo[\s\S]*Roboto\+Mono/, "the admin page must load actual browser font files for live previews");
assert.match(html, /fonts\.gstatic\.com/, "the font asset host must be preconnected for reliable loading");
assert.match(admin, /ocrb:'"Roboto Mono", monospace'/, "the OCR-B preview must use a visibly distinct monospaced specimen face instead of an unavailable local font");
assert.match(admin, /helvetica:'Arimo, Arial, sans-serif'/, "the Helvetica preview must use a bundled web-safe visual equivalent on Android");
assert.match(admin, /sample\.dataset\.fontReady="loading"/, "the live specimen must expose its actual font-loading state");
assert.match(admin, /sample\.dataset\.fontLoadedFamily=loaded\?safeFamily:""/, "the live specimen must record the selected font only after the real face has loaded");

assert.match(html, /family=Arimo:wght@400;700/, "Android preview must load a real Arial-compatible face for Helvetica");
assert.match(html, /family=Cousine:wght@400;700/, "Android preview must load a real Courier-compatible face");
assert.match(html, /family=Tinos:wght@400;700/, "Android preview must load a real Times-compatible face");
assert.match(admin, /times:'Tinos, serif'/, "Times New Roman preview must use a loaded Times-compatible font");
assert.match(admin, /courier:'Cousine, monospace'/, "Courier New preview must use a loaded Courier-compatible font");
assert.match(admin, /sample\.style\.setProperty\("font-family",cssFamily,"important"\)/, "the selected font must override conflicting Admin typography styles");
assert.match(admin, /const loaded=loadedFaces\.some\(face=>face\.status==="loaded"/, "the preview must confirm a real font face loaded instead of treating an empty fallback as success");
