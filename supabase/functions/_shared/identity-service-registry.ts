export interface IdentityServiceDefinition {
  catalogId: string;
  kind: string;
  code: string;
  endpoint: string;
  input: string;
  providerInput: string;
  priceGroup?: string;
  async?: boolean;
  plainBody?: boolean;
  fieldCode?: boolean;
  statusEndpoint?: string;
  /** Query parameter used by the provider status endpoint for async requests. */
  statusQuery?: string;
  slip?: boolean;
}

/** Shared identity-verification prerequisite routes used by all NIN/BVN slip variants. */
export const AREWASMART_SLIP_PREREQUISITES = Object.freeze({
  nin: Object.freeze({ code: "V606", endpoint: "/nin/v2", input: "nin" }),
  bvn: Object.freeze({ code: "V600", endpoint: "/bvn/v2", input: "bvn" })
});

export interface BasicVerificationServiceDefinition {
  catalogId: string | null;
  type: "nin" | "bvn";
  field: "nin" | "bvn";
  code: string;
  endpoint: string;
  advanced: boolean;
}

/**
 * Canonical service-to-provider contract for the active Arewa Smart identity
 * integration. Keep wallet settlement, persistence and request orchestration
 * out of this registry: it contains configuration only.
 *
 * Service names are the existing public catalogue names. Do not rename them
 * or replace database IDs as part of a provider configuration change.
 */
export const AREWASMART_IDENTITY_SERVICES = {
  "NIN Retrieval": { catalogId:"44b772c9-8d98-445b-a04f-1fc2608570db", kind:"nin_retrieval", code:"V105", endpoint:"/nin/phone/v2", input:"phone_number", providerInput:"number", priceGroup:"verifications", async:false },
  "CAC Corporate Verification": { catalogId:"c014a6f2-3612-40fd-86eb-b0ddf6dfe6c9", kind:"cac", code:"801", endpoint:"/tin/verify", input:"cac_number", providerInput:"tin", priceGroup:"verifications", async:false, plainBody:true },
  "TIN Individual Verification": { catalogId:"aa06c2fd-eb8b-4b4a-81e3-4d8de8c90653", kind:"tin", code:"800", endpoint:"/tin/verify", input:"tin", providerInput:"tin", priceGroup:"verifications", async:false, plainBody:true },
  "TIN Corporate Verification": { catalogId:"43c54975-3287-46a6-923b-8bd6813a946b", kind:"tin_corporate", code:"801", endpoint:"/tin/verify", input:"tin", providerInput:"tin", priceGroup:"verifications", async:false, plainBody:true },
  "BVN Basic Verification": { catalogId:"31402b31-c780-41d0-8d6e-f7c7c596dcc7", kind:"bvn_basic", code:"600", endpoint:"/bvn/verify", input:"bvn", providerInput:"bvn", priceGroup:"verifications", plainBody:true, async:false },
  "BVN Advanced Verification": { catalogId:"42e4d905-ceef-4558-89ee-b52219f014a5", kind:"bvn_advanced", code:"V600", endpoint:"/bvn/v2", input:"bvn", providerInput:"bvn", priceGroup:"verifications", plainBody:true, async:false },
  "BVN Retrieval": { catalogId:"9eab09bd-d4ac-4021-897d-9b32891fba9b", kind:"bvn_retrieval", code:"45", endpoint:"/bvn/phone-search", input:"phone_number", providerInput:"phone_number", priceGroup:"all", fieldCode:true, async:true, statusEndpoint:"/bvn/phone-search", statusQuery:"reference" },
  "NIN IPE Clearance": { catalogId:"203fa5cb-e2cb-48c6-ac98-3f54f660d77e", kind:"nin_ipe", code:"002", endpoint:"/nin/ipe", input:"tracking_id", providerInput:"tracking_id", priceGroup:"ipe", fieldCode:true, async:true, statusEndpoint:"/nin/ipe", statusQuery:"tracking_id" },
  "NIN Personalisation": { catalogId:"4af0ea4d-8832-401f-8ce5-892207e4c54f", kind:"nin_personalisation", code:"005", endpoint:"/nin/personalisation", input:"tracking_id", providerInput:"tracking_id", priceGroup:"verifications", fieldCode:true, async:true, statusEndpoint:"/nin/personalisation", statusQuery:"tracking_id" },
  "Regular NIN Slip (S701)": { catalogId:"195fa9f1-3e67-4f8c-875d-26087723e9b3", kind:"nin_slip", code:"S701", endpoint:"/slips/download", input:"nin", providerInput:"nin", slip:true },
  "Standard NIN Slip (S702)": { catalogId:"12abf8e3-c7c7-4793-a628-1e5072bb4218", kind:"nin_slip", code:"S702", endpoint:"/slips/download", input:"nin", providerInput:"nin", slip:true },
  "Premium NIN Slip (S703)": { catalogId:"3c351550-a268-4b52-9d35-bfc681cf8cd9", kind:"nin_slip", code:"S703", endpoint:"/slips/download", input:"nin", providerInput:"nin", slip:true },
  "VNIN Slip (S704)": { catalogId:"66b96fa6-b12f-4f83-a996-2ab24c0322e6", kind:"nin_slip", code:"S704", endpoint:"/slips/download", input:"nin", providerInput:"vnin", slip:true },
  "BVN Plastic ID (S705)": { catalogId:"103d8f3f-c7f3-46a4-b6c9-605f230d497f", kind:"bvn_slip", code:"S705", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true },
  "BVN Standard Slip (S706)": { catalogId:"6af8f90d-b8aa-4129-ba31-b55bcf7b1fa0", kind:"bvn_slip", code:"S706", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true },
  "BVN Premium Slip (S707)": { catalogId:"fc48016f-acdd-416f-929b-17159355b1f7", kind:"bvn_slip", code:"S707", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true },
  "BVN VIP Slip (S708)": { catalogId:"f63a3ca3-0bed-4cf9-8fd3-e3486ec91655", kind:"bvn_slip", code:"S708", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true }
} as const satisfies Record<string, IdentityServiceDefinition>;

/**
 * Basic NIN/BVN verification contract. The V2 alias is retained because it
 * exists in the active Edge Function and may still be referenced by older
 * callers; do not remove it without an invocation/deployment audit.
 */
export const AREWASMART_VERIFICATION_SERVICES = {
  "NIN Basic Verification": { catalogId:"865a1e1d-410c-4e6a-92f5-2b6cb2936bf5", type:"nin", field:"nin", code:"610", endpoint:"/nin/verify", advanced:false },
  "NIN Advanced Verification": { catalogId:"5cb70873-9106-4f31-8c43-b8ae59bd7730", type:"nin", field:"nin", code:"V606", endpoint:"/nin/v2", advanced:true },
  "BVN Basic Verification": { catalogId:"31402b31-c780-41d0-8d6e-f7c7c596dcc7", type:"bvn", field:"bvn", code:"600", endpoint:"/bvn/verify", advanced:false },
  "BVN Advanced Verification": { catalogId:"42e4d905-ceef-4558-89ee-b52219f014a5", type:"bvn", field:"bvn", code:"V600", endpoint:"/bvn/v2", advanced:true },
  "BVN Advanced Verification (V2)": { catalogId:null, type:"bvn", field:"bvn", code:"V600", endpoint:"/bvn/v2", advanced:true }
} as const satisfies Record<string, BasicVerificationServiceDefinition>;
