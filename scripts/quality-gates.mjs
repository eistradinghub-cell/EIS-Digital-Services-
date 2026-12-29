import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const failures = [];
const checked = { html: 0, javascript: 0, typescript: 0, imports: 0, edgeFunctions: 0 };

function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if ([".git", "node_modules", ".wrangler", "dist"].includes(entry.name)) return [];
      return walk(full);
    }
    return [full];
  });
}

function localPathExists(reference, fromFile) {
  const clean = reference.split(/[?#]/, 1)[0];
  if (!clean || /^(?:[a-z]+:)?\/\//i.test(clean) || clean.startsWith("data:") || clean.startsWith("#")) return true;
  if (!clean.startsWith(".") && !clean.startsWith("/")) return true;
  const target = clean.startsWith("/")
    ? path.join(root, clean.replace(/^\/+/, ""))
    : path.resolve(path.dirname(fromFile), clean);
  return fs.existsSync(target);
}

for (const file of walk(root).filter((item) => item.endsWith(".html"))) {
  checked.html += 1;
  const source = fs.readFileSync(file, "utf8");
  const tags = [
    ...source.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi),
    ...source.matchAll(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi),
  ];
  for (const match of tags) {
    const reference = match[1];
    const isCodeOrStyle = /\.(?:m?js|css)(?:[?#]|$)/i.test(reference);
    if (isCodeOrStyle && !localPathExists(reference, file)) {
      failures.push(path.relative(root, file) + " references missing asset: " + reference);
    }
  }
}

for (const file of walk(root).filter((item) => item.endsWith(".ts"))) {
  checked.typescript += 1;
  const source = fs.readFileSync(file, "utf8");
  const importPattern = /(?:\bimport\s+(?:type\s+)?(?:[^"'()]*?\s+from\s+)?|\bexport\s+[^"']*?\s+from\s+|\bimport\s*\()\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(importPattern)) {
    const reference = match[1];
    if (reference.startsWith(".") || reference.startsWith("/")) {
      checked.imports += 1;
      if (!localPathExists(reference, file)) {
        failures.push(path.relative(root, file) + " imports missing module: " + reference);
      }
    }
  }
}

for (const file of walk(root).filter((item) => item.endsWith(".js"))) {
  checked.javascript += 1;
  const source = fs.readFileSync(file, "utf8");
  const importPattern = /(?:\bimport\s+(?:[^"'()]*?\s+from\s+)?|\bexport\s+[^"']*?\s+from\s+|\bimport\s*\()\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(importPattern)) {
    const reference = match[1];
    if (reference.startsWith(".") || reference.startsWith("/")) {
      checked.imports += 1;
      if (!localPathExists(reference, file)) {
        failures.push(path.relative(root, file) + " imports missing module: " + reference);
      }
    }
  }

  const result = spawnSync(process.execPath, ["--experimental-default-type=module", "--check", file], {
    cwd: root,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    failures.push("JavaScript syntax error in " + path.relative(root, file) + ":\n" + (result.stderr || result.stdout));
  }
}

const edgeRoot = path.join(root, "supabase", "functions");
if (fs.existsSync(edgeRoot)) {
  for (const entry of fs.readdirSync(edgeRoot, { withFileTypes: true }).filter((item) => item.isDirectory() && item.name !== "_shared")) {
    const entrypoint = path.join(edgeRoot, entry.name, "index.ts");
    if (!fs.existsSync(entrypoint)) {
      failures.push('Supabase Edge Function "' + entry.name + '" is missing index.ts');
    } else {
      checked.edgeFunctions += 1;
    }
  }
}

const identityServicePath = path.join(root, "supabase", "functions", "arewasmart-identity-services", "index.ts");
const verificationHistoryPath = path.join(root, "verification-history.html");
const ipePdfGeneratorPath = path.join(root, "js", "ipe-clearance-pdf.js");
const verificationPollerPath = path.join(root, "supabase", "functions", "arewasmart-verification-poller", "index.ts");
if (fs.existsSync(identityServicePath) && fs.existsSync(verificationHistoryPath) && fs.existsSync(ipePdfGeneratorPath) && fs.existsSync(verificationPollerPath)) {
  const identityService = fs.readFileSync(identityServicePath, "utf8");
  const verificationHistory = fs.readFileSync(verificationHistoryPath, "utf8");
  const ipePdfGenerator = fs.readFileSync(ipePdfGeneratorPath, "utf8");
  const verificationPoller = fs.readFileSync(verificationPollerPath, "utf8");
  const ipeContracts = [
    [
      "IPE status response attests only a saved Arewa Smart provider result",
      identityService.includes('provider_result_verified:row.service_type==="nin_ipe"&&row.safe_result?.provider==="Arewa Smart"&&Boolean(row.result_data_path)')
    ],
    [
      "IPE submit response exposes its verified provider result",
      identityService.includes('provider_result_verified:config.kind==="nin_ipe"&&Boolean(stored.dataPath)')
    ],
    [
      "Historical IPE PDF generation persists the current EIS document",
      verificationHistory.includes("await persistGeneratedVerificationPdf(blob,row,filename)")
    ],
    [
      "Historical IPE PDF generator import has an explicit cache-busting version",
      /\.\/js\/ipe-clearance-pdf\.js\?v=20261229-5/.test(verificationHistory)
    ],
    [
      "Historical IPE PDF persistence uses the authenticated customer's request path",
      verificationHistory.includes('const path=currentUser.id+"/"+requestId+"/result.pdf"') &&
        verificationHistory.includes('supabase.rpc("wallet_attach_customer_verification_pdf"')
    ],
    [
      "IPE provider-original PDF is stored separately from the EIS customer PDF",
      identityService.includes('const isIpe=serviceType==="nin_ipe"') &&
        identityService.includes('const target=isIpe?root+"/provider-original.pdf":root+"/result.pdf"') &&
        identityService.includes('if(providerPdfPath) patch.provider_pdf_storage_path=providerPdfPath;')
    ],
    [
      "IPE first-completion response exposes the EIS PDF generation metadata",
      identityService.includes('provider_result_verified:config.kind==="nin_ipe"&&Boolean(stored.dataPath)') &&
        identityService.includes('provider_pdf_storage_path:stored.providerPdfPath||null')
    ],
    [
      "Background poller stores IPE provider PDFs separately from customer PDFs",
      verificationPoller.includes('const isIpe = String(row.service_type) === "nin_ipe"') &&
        verificationPoller.includes('const target = isIpe ? root + "/provider-original.pdf" : root + "/result.pdf"') &&
        verificationPoller.includes('if (providerPdfPath) patch.provider_pdf_storage_path = providerPdfPath;') &&
        !verificationPoller.includes('if (providerPdfPath) patch.result_storage_path = providerPdfPath;')
    ],
    [
      "IPE keeps the existing EIS wallet reservation and settlement flow",
      identityService.includes('rpc("wallet_reserve_verification"') &&
        identityService.includes('rpc("wallet_complete_arewasmart_verification"') &&
        identityService.includes('rpc("wallet_refund_verification"')
    ],
    [
      "Customer-visible verification history sanitizes provider text in progress, results, events, and errors",
      verificationHistory.includes('escapeHtml(customerSafeText(progress))') &&
        verificationHistory.includes('escapeHtml(customerSafeText(event.message))') &&
        verificationHistory.includes('customerSafeText(error?.message||"The IPE clearance PDF could not be prepared.")') &&
        verificationHistory.includes('const title = customerSafeText(serviceNames[row.service_id] || TYPE_LABELS[row.service_type] || "Verification service");')
    ],
    [
      "Customer verification service labels and availability messages are sanitized",
      fs.readFileSync(path.join(root, "verification.html"), "utf8").includes('customerSafeText(providerAvailabilityReasons[config.name] || "Temporarily unavailable")') &&
        fs.readFileSync(path.join(root, "verification.html"), "utf8").includes('const displayName = customerSafeText(String(service ? (serviceDisplayNames[String(service.id)] || config.name) : config.name).replace(/\\s*\\(S\\d+\\)/g, ""));') &&
        fs.readFileSync(path.join(root, "verification.html"), "utf8").includes('return customerSafeText(String(row.service_name || fallback || row.service_type || "Verification service").replace(/\\s*\\(S\\d+\\)/g,"").trim());')
    ],
    [
      "IPE customer PDF and visible errors do not expose provider branding",
      !ipePdfGenerator.includes("DATA SOURCE: AREWA SMART API") &&
        !ipePdfGenerator.includes("Arewa Smart API status:") &&
        !ipePdfGenerator.includes("Arewa Smart has not") &&
        !ipePdfGenerator.includes("Arewa Smart did not") &&
        ipePdfGenerator.includes('section("VERIFIED APPLICANT DETAILS",contentY)') &&
        ipePdfGenerator.includes('section("VERIFICATION UPDATE",contentY)') &&
        ipePdfGenerator.includes('section("NATIONAL IDENTIFICATION NUMBER",contentY)') &&
        ipePdfGenerator.includes('section("SERVICE DETAILS",contentY)') &&
        ipePdfGenerator.includes('replace(/arewa\\s*smart|arewasmart|arewa/gi,"EIS Digital Services")') &&
        !ipePdfGenerator.includes('section("VERIFICATION OF UPDATE",contentY)') &&
        !ipePdfGenerator.includes('["Reply",reply]')
    ]
  ];
  for (const [label, passed] of ipeContracts) {
    if (!passed) failures.push("IPE result/PDF regression: " + label);
  }
}

console.log("EIS architecture safety checks");
console.log("HTML pages inspected: " + checked.html);
console.log("JavaScript files syntax-checked: " + checked.javascript);
console.log("TypeScript files inspected: " + checked.typescript);
console.log("Local module imports checked: " + checked.imports);
console.log("Supabase Edge Function entrypoints checked: " + checked.edgeFunctions);

if (failures.length) {
  console.error("\n" + failures.length + " safety check(s) failed:");
  for (const failure of failures) console.error("- " + failure);
  process.exitCode = 1;
} else {
  console.log("\nAll current structural safety checks passed.");
}
