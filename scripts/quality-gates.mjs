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


const stableServiceContractPath = path.join(root, "supabase", "migrations", "20261229100000_stable_verification_service_id_contract.sql");
const identityCatalogPath = path.join(root, "js", "features", "identity-verification", "service-catalog.js");
if (fs.existsSync(stableServiceContractPath) && fs.existsSync(identityCatalogPath)) {
  const walletContract = fs.readFileSync(stableServiceContractPath, "utf8");
  const catalogSource = fs.readFileSync(identityCatalogPath, "utf8");
  const guardStart = walletContract.indexOf("v_service_allowed := case p_service_type");
  const guardEnd = walletContract.indexOf("if not v_service_allowed then", guardStart);
  const guard = guardStart >= 0 && guardEnd > guardStart ? walletContract.slice(guardStart, guardEnd) : "";
  const expectedServiceIds = {
    nin: ["865a1e1d-410c-4e6a-92f5-2b6cb2936bf5", "5cb70873-9106-4f31-8c43-b8ae59bd7730"],
    bvn: ["31402b31-c780-41d0-8d6e-f7c7c596dcc7", "42e4d905-ceef-4558-89ee-b52219f014a5"],
    nin_retrieval: ["44b772c9-8d98-445b-a04f-1fc2608570db"],
    bvn_retrieval: ["9eab09bd-d4ac-4021-897d-9b32891fba9b"],
    nin_ipe: ["203fa5cb-e2cb-48c6-ac98-3f54f660d77e"],
    nin_personalisation: ["4af0ea4d-8832-401f-8ce5-892207e4c54f"],
    nin_slip: ["195fa9f1-3e67-4f8c-875d-26087723e9b3", "12abf8e3-c7c7-4793-a628-1e5072bb4218", "3c351550-a268-4b52-9d35-bfc681cf8cd9", "66b96fa6-b12f-4f83-a996-2ab24c0322e6"],
    bvn_slip: ["103d8f3f-c7f3-46a4-b6c9-605f230d497f", "6af8f90d-b8aa-4129-ba31-b55bcf7b1fa0", "fc48016f-acdd-416f-929b-17159355b1f7", "f63a3ca3-0bed-4cf9-8fd3-e3486ec91655"],
    cac: ["c014a6f2-3612-40fd-86eb-b0ddf6dfe6c9"],
    tin: ["aa06c2fd-eb8b-4b4a-81e3-4d8de8c90653"],
    tin_corporate: ["43c54975-3287-46a6-923b-8bd6813a946b"]
  };
  for (const [serviceType, expectedIds] of Object.entries(expectedServiceIds)) {
    const match = guard.match(new RegExp("when '" + serviceType + "' then([\\s\\S]*?)(?=\\n\\s*when '|\\n\\s*else false)"));
    const actualIds = match ? [...match[1].matchAll(/'([0-9a-f-]{36})'::uuid/g)].map((item) => item[1]).sort() : [];
    if (actualIds.join("|") !== [...expectedIds].sort().join("|")) {
      failures.push("Stable verification service contract has an incorrect ID mapping for " + serviceType);
    }
  }
  const customerCatalogIds = [...catalogSource.matchAll(/catalogId:"([0-9a-f-]{36})"/g)].map((item) => item[1]);
  for (const id of customerCatalogIds) {
    if (!guard.includes(id)) failures.push("Customer verification catalogue ID is missing from the wallet contract: " + id);
  }
  if (/v_service[.]name/.test(guard)) {
    failures.push("Wallet verification service authorization must not depend on editable display names");
  }
  if (!walletContract.includes("if not v_service.is_enabled and not v_is_super_admin") ||
      !walletContract.includes("v_charge_amount := round(v_service.price,2);") ||
      !walletContract.includes("v_request.request_hash<>p_request_hash") ||
      !walletContract.includes("wallet_ledger")) {
    failures.push("Stable service ID migration does not preserve existing wallet safety and catalogue pricing guards");
  }
}


const providerAdapterPath = path.join(root, "supabase", "functions", "_shared", "arewasmart-adapter.ts");
const providerAdapterTestPath = path.join(root, "supabase", "functions", "_shared", "arewasmart-adapter.test.ts");
const providerEntrypoints = [
  ["arewasmart-identity-services", "requestJson(path,{method,body,timeoutMs:18000})", "requestSlip(path,body,25000)"],
  ["arewasmart-verification", 'requestJson("/prices", { timeoutMs: 12000 })', 'requestJson(config.endpoint, {\n        method: "POST",\n        body: providerBody,\n        timeoutMs: 18000\n      })'],
  ["arewasmart-verification-poller", "requestJson(path, { timeoutMs: 18000 })", null]
];
if (fs.existsSync(providerAdapterPath) && fs.existsSync(providerAdapterTestPath)) {
  const adapterSource = fs.readFileSync(providerAdapterPath, "utf8");
  const adapterTests = fs.readFileSync(providerAdapterTestPath, "utf8");
  if (!adapterSource.includes("assertRelativePath") ||
      !adapterSource.includes("Authorization: \"Bearer \" + options.token") ||
      !adapterSource.includes('format: "base64"') ||
      !adapterSource.includes("X-Transaction-Ref")) {
    failures.push("Provider adapter lost endpoint, authentication, or PDF response safeguards");
  }
  for (const [functionName, jsonCall, slipCall] of providerEntrypoints) {
    const entrypoint = path.join(root, "supabase", "functions", functionName, "index.ts");
    if (!fs.existsSync(entrypoint)) {
      failures.push("Provider adapter entrypoint is missing: " + functionName);
      continue;
    }
    const source = fs.readFileSync(entrypoint, "utf8");
    if (!source.includes('../_shared/verification-provider-dispatcher.ts') ||
        !source.includes("providerDispatcher.resolve")) {
      failures.push(functionName + " is not using the provider adapter dispatcher");
    }
    if (source.includes("createArewaSmartAdapter") || source.includes('../_shared/arewasmart-adapter.ts')) {
      failures.push(functionName + " constructs a provider adapter directly instead of using the dispatcher");
    }
    if (functionName === "arewasmart-identity-services" &&
        (!source.includes(jsonCall) || !source.includes(slipCall))) {
      failures.push("Identity service JSON and slip requests must use the shared provider adapter");
    }
    if (functionName !== "arewasmart-identity-services" && !source.includes(jsonCall)) {
      failures.push(functionName + " is missing its shared provider adapter request");
    }
  }
  for (const expected of ["authenticated JSON requests", "binary PDF fallback", "rejects absolute and traversal"]) {
    if (!adapterTests.includes(expected)) failures.push("Provider adapter regression test is missing: " + expected);
  }
} else {
  failures.push("Shared provider adapter or its regression tests are missing");
}


const providerDispatcherPath = path.join(root, "supabase", "functions", "_shared", "verification-provider-dispatcher.ts");
const providerDispatcherTestPath = path.join(root, "supabase", "functions", "_shared", "verification-provider-dispatcher.test.ts");
if (!fs.existsSync(providerDispatcherPath) || !fs.existsSync(providerDispatcherTestPath)) {
  failures.push("Provider adapter dispatcher or its regression tests are missing");
} else {
  const dispatcherSource = fs.readFileSync(providerDispatcherPath, "utf8");
  const dispatcherTests = fs.readFileSync(providerDispatcherTestPath, "utf8");
  for (const expected of ["createVerificationProviderDispatcher", "UNSUPPORTED_VERIFICATION_PROVIDER", "PROVIDER_ADAPTER_FACTORIES"]) {
    if (!dispatcherSource.includes(expected)) failures.push("Provider adapter dispatcher is missing " + expected);
  }
  for (const expected of ["immutable provider ID", "unknown provider IDs", "missing provider IDs and credentials"]) {
    if (!dispatcherTests.toLowerCase().includes(expected.toLowerCase())) failures.push("Provider dispatcher regression test is missing " + expected);
  }
  for (const functionName of ["arewasmart-identity-services", "arewasmart-verification", "arewasmart-verification-poller"]) {
    const entrypoint = path.join(root, "supabase", "functions", functionName, "index.ts");
    const source = fs.existsSync(entrypoint) ? fs.readFileSync(entrypoint, "utf8") : "";
    if (!source.includes("providerDispatcher.resolve")) failures.push(functionName + " does not resolve its adapter through the dispatcher");
    if (source.includes("createArewaSmartAdapter")) failures.push(functionName + " bypasses the provider dispatcher");
  }
  const registrySource = fs.readFileSync(path.join(root, "supabase", "functions", "_shared", "verification-provider-registry.ts"), "utf8");
  if (!registrySource.includes('import type { VerificationProviderId } from "./verification-provider-dispatcher.ts"')) {
    failures.push("Service provider routing and adapter dispatcher do not share one provider ID contract");
  }
}

const providerRoutingPath = path.join(root, "supabase", "functions", "_shared", "verification-provider-registry.ts");
const providerRoutingTestPath = path.join(root, "supabase", "functions", "_shared", "verification-provider-registry.test.ts");
if (!fs.existsSync(providerRoutingPath) || !fs.existsSync(providerRoutingTestPath)) {
  failures.push("Stable-ID verification provider routing registry or its tests are missing");
} else {
  const routingSource = fs.readFileSync(providerRoutingPath, "utf8");
  const routingTests = fs.readFileSync(providerRoutingTestPath, "utf8");
  for (const expected of ["resolveIdentityProviderRoute", "resolveBasicVerificationProviderRoute", "identityRoutesById", "basicRoutesById"]) {
    if (!routingSource.includes(expected)) failures.push("Provider routing registry is missing " + expected);
  }
  for (const expected of ["changing a catalogue display name", "unknown supplied service ID", "legacy name aliases"]) {
    if (!routingTests.toLowerCase().includes(expected.toLowerCase())) failures.push("Provider routing regression test is missing " + expected);
  }
  for (const [functionName, resolver] of [["arewasmart-identity-services", "resolveIdentityProviderRoute"], ["arewasmart-verification", "resolveBasicVerificationProviderRoute"]]) {
    const entrypoint = path.join(root, "supabase", "functions", functionName, "index.ts");
    const source = fs.existsSync(entrypoint) ? fs.readFileSync(entrypoint, "utf8") : "";
    if (!source.includes("verification-provider-registry.ts") || !source.includes(resolver)) failures.push(functionName + " bypasses the stable-ID provider routing registry");
    if (source.includes("SERVICES_BY_ID.get(String(service.id))") && source.includes("SERVICES[String(service.name)]")) failures.push(functionName + " falls back from an unknown ID to a mutable service name");
  }
  const pollerPath = path.join(root, "supabase", "functions", "arewasmart-verification-poller", "index.ts");
  const pollerSource = fs.existsSync(pollerPath) ? fs.readFileSync(pollerPath, "utf8") : "";
  if (!pollerSource.includes("IDENTITY_PROVIDER_ROUTES")) failures.push("Async verification poller bypasses the provider routing registry");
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
