import assert from "node:assert/strict";
import fs from "node:fs";

const admin = fs.readFileSync("js/admin.js", "utf8");
const html = fs.readFileSync("admin.html", "utf8");
const renderer = fs.readFileSync("supabase/functions/arewasmart-identity-services/index.ts", "utf8");

assert.match(admin, /const VT_MAX_TEMPLATE_FONT_SIZE\s*=\s*70\s*;/,
  "the NIN Template Studio must define the expanded 70px template-font limit");
assert.match(admin, /Math\.min\(VT_MAX_TEMPLATE_FONT_SIZE,Number\(layout\.fontSize\)\|\|7\)/,
  "saved template fonts above the old 24px limit must load without being truncated");
assert.match(admin, /Math\.min\(VT_MAX_TEMPLATE_FONT_SIZE,Number\(element\.fontSize\)\|\|7\)/,
  "saving a template must preserve the expanded font-size range");
assert.match(admin, /k==="fontSize"\?VT_MAX_TEMPLATE_FONT_SIZE:100/,
  "the live font-size editor must accept values through the expanded limit");
assert.match(admin, /previewStage\.clientWidth\/previewImage\.naturalWidth/,
  "the preview must continue scaling text against the original artwork width");
assert.match(html, /id="vt-el-fontSize"[^>]*max="70"/,
  "the Admin font-size input must expose the expanded range");
assert.match(html, /js\/admin\.js\?v=83/,
  "the browser must load the updated template editor script");
assert.match(renderer, /editorPixelsToPdfPoints\(layout\.fontSize,imageWidth,pageWidth,legacyFontUnits\)/,
  "the PDF renderer must convert the saved template-pixel font using the real artwork and page dimensions");
assert.match(renderer, /editorPixelsToPdfPoints\(layout\.minFontSize\|\|layout\.fontSize,imageWidth,pageWidth,legacyFontUnits\)/,
  "the PDF auto-fit minimum must use the same artwork-aware physical scale");

console.log("NIN template font-size editor and PDF scaling contract passed.");
