export interface IdentityServiceDefinition {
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
  slip?: boolean;
}

export interface BasicVerificationServiceDefinition {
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
  "NIN Retrieval": { kind:"nin_retrieval", code:"605", endpoint:"/nin/phone", input:"phone_number", providerInput:"number", priceGroup:"verifications", async:false },
  "CAC Corporate Verification": { kind:"cac", code:"801", endpoint:"/tin/verify", input:"cac_number", providerInput:"tin", priceGroup:"verifications", async:false, plainBody:true },
  "TIN Individual Verification": { kind:"tin", code:"800", endpoint:"/tin/verify", input:"tin", providerInput:"tin", priceGroup:"verifications", async:false, plainBody:true },
  "TIN Corporate Verification": { kind:"tin_corporate", code:"801", endpoint:"/tin/verify", input:"tin", providerInput:"tin", priceGroup:"verifications", async:false, plainBody:true },
  "BVN Basic Verification": { kind:"bvn_basic", code:"600", endpoint:"/bvn/verify", input:"bvn", providerInput:"bvn", priceGroup:"verifications", plainBody:true, async:false },
  "BVN Advanced Verification": { kind:"bvn_advanced", code:"V600", endpoint:"/bvn/v2", input:"bvn", providerInput:"bvn", priceGroup:"verifications", plainBody:true, async:false },
  "BVN Retrieval": { kind:"bvn_retrieval", code:"45", endpoint:"/bvn/phone-search", input:"phone_number", providerInput:"phone_number", priceGroup:"all", fieldCode:true, async:true, statusEndpoint:"/bvn/phone-search" },
  "NIN IPE Clearance": { kind:"nin_ipe", code:"002", endpoint:"/nin/ipe", input:"tracking_id", providerInput:"tracking_id", priceGroup:"ipe", fieldCode:true, async:true, statusEndpoint:"/nin/ipe" },
  "NIN Personalisation": { kind:"nin_personalisation", code:"005", endpoint:"/nin/personalisation", input:"tracking_id", providerInput:"tracking_id", priceGroup:"verifications", fieldCode:true, async:true, statusEndpoint:"/nin/personalisation" },
  "Regular NIN Slip (S701)": { kind:"nin_slip", code:"S701", endpoint:"/slips/download", input:"nin", providerInput:"nin", slip:true },
  "Standard NIN Slip (S702)": { kind:"nin_slip", code:"S702", endpoint:"/slips/download", input:"nin", providerInput:"nin", slip:true },
  "Premium NIN Slip (S703)": { kind:"nin_slip", code:"S703", endpoint:"/slips/download", input:"nin", providerInput:"nin", slip:true },
  "VNIN Slip (S704)": { kind:"nin_slip", code:"S704", endpoint:"/slips/download", input:"nin", providerInput:"vnin", slip:true },
  "BVN Plastic ID (S705)": { kind:"bvn_slip", code:"S705", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true },
  "BVN Standard Slip (S706)": { kind:"bvn_slip", code:"S706", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true },
  "BVN Premium Slip (S707)": { kind:"bvn_slip", code:"S707", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true },
  "BVN VIP Slip (S708)": { kind:"bvn_slip", code:"S708", endpoint:"/slips/download", input:"bvn", providerInput:"bvn", slip:true }
} as const satisfies Record<string, IdentityServiceDefinition>;

/**
 * Basic NIN/BVN verification contract. The V2 alias is retained because it
 * exists in the active Edge Function and may still be referenced by older
 * callers; do not remove it without an invocation/deployment audit.
 */
export const AREWASMART_VERIFICATION_SERVICES = {
  "NIN Basic Verification": { type:"nin", field:"nin", code:"610", endpoint:"/nin/verify", advanced:false },
  "NIN Advanced Verification": { type:"nin", field:"nin", code:"V606", endpoint:"/nin/v2", advanced:true },
  "BVN Basic Verification": { type:"bvn", field:"bvn", code:"600", endpoint:"/bvn/verify", advanced:false },
  "BVN Advanced Verification": { type:"bvn", field:"bvn", code:"V600", endpoint:"/bvn/v2", advanced:true },
  "BVN Advanced Verification (V2)": { type:"bvn", field:"bvn", code:"V600", endpoint:"/bvn/v2", advanced:true }
} as const satisfies Record<string, BasicVerificationServiceDefinition>;
