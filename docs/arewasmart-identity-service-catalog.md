# EIS NIN & BVN Services — Arewa Smart Draft Catalogue

**Status: Draft catalogue only. Not inserted into the live customer service list.**
Source checked: Arewa Smart public API documentation, 3 December 2026. Provider prices below are published wholesale/reference prices, not EIS customer prices.

## Pricing and activation rules

- Existing EIS customer prices explicitly approved by the owner:
  - NIN Basic Verification — ₦100
  - NIN Advanced Verification (NIN V2) — ₦150
  - BVN Basic Verification — ₦100 (currently disabled pending actual provider charge confirmation)
  - BVN Advanced Verification — ₦150 (currently disabled; endpoint not confirmed)
- Do not use Arewa Smart's published provider price as EIS retail price automatically.
- All additional services below require an EIS retail price and a completed form/endpoint adapter before customer activation.
- Keep a service hidden/inactive until both are approved.
- A provider field code being marked Available in public docs does not prove that the specific EIS developer account is authorized. Check the authenticated /prices response and account permissions before any request.
- Do not accept sensitive identity numbers or submit paid provider requests during catalogue setup.

## NIN services

| Customer-facing service candidate | Provider endpoint | Field code | Published provider price | Draft state |
|---|---|---:|---:|---|
| NIN Basic Verification | POST /nin/verify | 610 | ₦100 | Existing EIS retail ₦100; endpoint adapter exists; provider/account price must be checked |
| NIN Advanced Verification (V2) | POST /nin/v2 | V606 | ₦120 | Existing EIS retail ₦150; endpoint adapter exists; provider/account price must be checked |
| NIN Phone Lookup | POST /nin/phone | 605 | ₦150 (sample response says charge ₦100) | Hold: price discrepancy; confirm account charge |
| NIN Demo Verification | POST /nin/demo | 604 | ₦200 (sample response says charge ₦100) | Hold: price discrepancy; confirm account charge |
| NIN Personalisation / Tracking ID Lookup | POST /nin/personalisation | 005 | ₦250 | Hold: add form and confirm current account price |
| NIN Name Correction | POST /nin/modification | 032 | ₦8,000 | Hold: customer price and document requirements needed |
| NIN Phone Number Update | POST /nin/modification | 033 | ₦8,000 | Hold |
| NIN Gender Update | POST /nin/modification | 034 | ₦30,000 | Hold |
| NIN DOB Update (below 5 years) | POST /nin/modification | 035 | ₦60,000 | Hold |
| NIN DOB Update (above 5 years) | POST /nin/modification | 036 | ₦150,000 | Hold |
| NIN Residence Address Change | POST /nin/modification | 037 | ₦8,000 | Hold |
| NIN State of Origin Change | POST /nin/modification | 0141 | ₦35,000 | Hold |
| NIN Marriage Status Update | POST /nin/modification | NIN100 | ₦20,000 | Hold |
| NIN Origin Address Change | POST /nin/modification | NIN1001 | ₦20,000 | Hold |
| NIN Validation — No Record Found | POST /nin/validation | 015 | ₦1,000 | Hold; asynchronous status check required |
| NIN Validation — Photographic Error | POST /nin/validation | 016 | ₦1,000 | Hold; asynchronous status check required |
| NIN Validation — NIN Suspension | POST /nin/validation | 017 | ₦2,500 | Hold; asynchronous status check required |
| NIN Validation — Record Update | POST /nin/validation | 018 | ₦1,000 | Hold; asynchronous status check required |
| NIN Validation — Modification Validation | POST /nin/validation | 019 | ₦1,200 | Hold; asynchronous status check required |
| NIN Validation — SIM Registration | POST /nin/validation | 020 | ₦1,000 | Hold; asynchronous status check required |
| NIN Validation — Pending Modification | POST /nin/validation | 0140 | ₦1,200 | Hold; asynchronous status check required |
| NIN Revalidation | POST /nin/validation | 0142 | ₦1,500 | Hold; asynchronous status check required |
| NIN IPE Clearance | POST /nin/ipe | 002 | ₦800 | Hold; tracking ID form and status check required |
| NIN Modification IPE | POST /nin/ipe | 500 | ₦1,000 | Hold; tracking ID form and status check required |

## BVN services

| Customer-facing service candidate | Provider endpoint | Field code | Published provider price | Draft state |
|---|---|---:|---:|---|
| BVN Basic Verification | POST /bvn/verify | 600 | ₦70 (sample response says charge ₦100) | Hold: provider price discrepancy |
| BVN CRM / Central Risk Management | POST /bvn/crm | 063 | ₦800 | Hold: account authorization and ticket/batch workflow required |
| BVN Central Risk Management (extended) | POST /bvn/crm | 021 | ₦1,500 | Hold: account authorization and ticket/batch workflow required |
| BVN Modification — First Bank: Name correction | POST /bvn/modification | 003 | ₦12,000 | Hold |
| BVN Modification — First Bank: DOB update | POST /bvn/modification | 004 | ₦10,000 | Hold |
| BVN Modification — First Bank: Name + DOB | POST /bvn/modification | 006 | ₦15,000 | Hold |
| BVN Modification — First Bank: Complete name change | POST /bvn/modification | 007 | ₦50,000 | Hold |
| BVN Modification — First Bank: Gender update | POST /bvn/modification | 008 | ₦5,000 | Hold |
| BVN Modification — First Bank: Revalidation | POST /bvn/modification | 009 | ₦10,000 | Hold |
| BVN Modification — First Bank: Whitelist BVN | POST /bvn/modification | 010 | ₦15,000 | Hold |
| BVN Modification — First Bank: Deletion request | POST /bvn/modification | 060 | ₦20,000 | Hold |
| BVN Modification — First Bank: Name + DOB + phone | POST /bvn/modification | 050 | ₦18,000 | Hold |
| BVN Modification — Agency Banking: Name correction | POST /bvn/modification | 022 | ₦6,500 | Hold |
| BVN Modification — Agency Banking: DOB update | POST /bvn/modification | 023 | ₦6,000 | Hold |
| BVN Modification — Agency Banking: Name + DOB | POST /bvn/modification | 024 | ₦8,000 | Hold |
| BVN Modification — Agency Banking: Phone update | POST /bvn/modification | 025 | ₦6,000 | Hold |
| BVN Modification — Agency Banking: Gender update | POST /bvn/modification | 026 | ₦6,000 | Hold |
| BVN Modification — Agency Banking: Revalidation | POST /bvn/modification | 027 | ₦10,000 | Hold |
| BVN Modification — Agency Banking: Full alignment with ID | POST /bvn/modification | 028 | ₦10,000 | Hold |
| BVN Modification — Agency Banking: Deletion request | POST /bvn/modification | 66 | ₦20,000 | Hold |
| BVN Modification — Agency Banking: Complete name change | POST /bvn/modification | A109 | ₦60,000 | Hold |
| BVN Modification — NIBSS: DOB update | POST /bvn/modification | 55 | ₦7,000 | Hold |
| BVN Modification — NIBSS: Name correction | POST /bvn/modification | 56 | ₦7,000 | Hold |
| BVN Modification — NIBSS: Phone + email update | POST /bvn/modification | 57 | ₦7,000 | Hold |
| BVN Modification — NIBSS: Name + DOB | POST /bvn/modification | 58 | ₦10,000 | Hold |
| BVN Modification — NIBSS: Gender update | POST /bvn/modification | 59 | ₦7,000 | Hold |
| BVN Modification — NIBSS: Revalidation | POST /bvn/modification | 60 | ₦5,000 | Hold |
| BVN Modification — NIBSS: Deletion request | POST /bvn/modification | 61 | ₦20,000 | Hold |
| BVN Modification — Heritage Bank: DOB update | POST /bvn/modification | 48 | ₦7,000 | Hold |
| BVN Modification — Heritage Bank: Name correction | POST /bvn/modification | 49 | ₦7,000 | Hold |
| BVN Modification — Heritage Bank: Phone + email update | POST /bvn/modification | 50 | ₦7,000 | Hold |
| BVN Modification — Heritage Bank: Name + DOB | POST /bvn/modification | 51 | ₦10,000 | Hold |
| BVN Modification — Heritage Bank: Gender update | POST /bvn/modification | 52 | ₦5,000 | Hold |
| BVN Modification — Heritage Bank: Revalidation | POST /bvn/modification | 53 | ₦10,000 | Hold |
| BVN Modification — Heritage Bank: Address change | POST /bvn/modification | 54 | ₦10,000 | Hold |
| BVN Modification — Heritage Bank: Deletion request | POST /bvn/modification | 63 | ₦20,000 | Hold |
| BVN Modification — Bank of Agriculture: DOB update | POST /bvn/modification | 41 | ₦7,000 | Hold |
| BVN Modification — Bank of Agriculture: Name correction | POST /bvn/modification | 42 | ₦7,000 | Hold |
| BVN Modification — Bank of Agriculture: Phone + email update | POST /bvn/modification | 43 | ₦7,000 | Hold |
| BVN Modification — Bank of Agriculture: Name + DOB | POST /bvn/modification | 44 | ₦10,000 | Hold |
| BVN Modification — Bank of Agriculture: Gender update | POST /bvn/modification | 46 | ₦7,000 | Hold |
| BVN Modification — Bank of Agriculture: Revalidation | POST /bvn/modification | 47 | ₦5,000 | Hold |
| BVN Modification — Bank of Agriculture: Deletion request | POST /bvn/modification | 62 | ₦20,000 | Hold |
| BVN Modification — Keystone Bank: Deletion request | POST /bvn/modification | 67 | ₦20,000 | Hold |
| BVN Modification — Keystone Bank: DOB update | POST /bvn/modification | 68 | ₦8,000 | Hold |
| BVN Modification — Keystone Bank: Name correction | POST /bvn/modification | 69 | ₦15,000 | Hold |
| BVN Modification — Keystone Bank: Phone + email update | POST /bvn/modification | 70 | ₦8,000 | Hold |
| BVN Modification — Keystone Bank: Name + DOB | POST /bvn/modification | 71 | ₦20,000 | Hold |
| BVN Modification — Keystone Bank: Gender update | POST /bvn/modification | 72 | ₦5,000 | Hold |
| BVN Modification — Keystone Bank: Revalidation | POST /bvn/modification | 73 | ₦8,000 | Hold |
| BVN Modification — Access Bank: Name correction | POST /bvn/modification | AC001 | ₦15,000 | Hold |
| BVN Modification — Access Bank: DOB update | POST /bvn/modification | AC002 | ₦15,000 | Hold |
| BVN Modification — Access Bank: Gender update | POST /bvn/modification | AC003 | ₦15,000 | Hold |
| BVN Modification — Access Bank: Phone + email update | POST /bvn/modification | AC004 | ₦15,000 | Hold |
| BVN Modification — Access Bank: Name + DOB | POST /bvn/modification | AC005 | ₦20,000 | Hold |
| BVN Modification — Access Bank: Complete name change | POST /bvn/modification | AC006 | ₦120,000 | Hold |
| BVN Modification — Access Bank: Multiple updates | POST /bvn/modification | AC007 | ₦20,000 | Hold |
| BVN Modification — Access Bank: Name + phone | POST /bvn/modification | AC008 | ₦20,000 | Hold |
| BVN Modification — Fidelity Bank: Name correction | POST /bvn/modification | F001 | ₦10,000 | Hold |
| BVN Modification — Fidelity Bank: DOB update | POST /bvn/modification | F002 | ₦10,000 | Hold |
| BVN Modification — Fidelity Bank: Gender update | POST /bvn/modification | F003 | ₦10,000 | Hold |
| BVN Modification — Fidelity Bank: Phone + email update | POST /bvn/modification | F004 | ₦10,000 | Hold |
| BVN Modification — Fidelity Bank: Name + DOB | POST /bvn/modification | F005 | ₦15,000 | Hold |
| BVN Modification — Fidelity Bank: Complete name change | POST /bvn/modification | F006 | ₦120,000 | Hold |
| BVN Modification — Fidelity Bank: Multiple updates | POST /bvn/modification | F007 | ₦20,000 | Hold |
| BVN Modification — Fidelity Bank: Name + phone | POST /bvn/modification | F008 | ₦15,000 | Hold |

**Unavailable provider options intentionally excluded:** the public BVN modification page lists the Ecobank E001–E008 options as Unavailable. They should not be sold or added as active services.

## Endpoint/documentation gaps

- The Arewa Smart overview advertises a BVN phone-search capability, but the public BVN endpoint reference and authenticated account pricing schema available to this draft did not provide a clear endpoint, request fields, field code, or price. Do not create a customer-facing service until the provider supplies those details.
- The BVN modification page documents a single endpoint that accepts field_code, BVN, linked NIN, description and optional modification_data. This is not the same as the existing EIS manual modification workflow. The EIS form must collect the exact required inputs, obtain customer consent, and preserve a reviewable submission trail.
- NIN modification, NIN validation, NIN IPE, BVN modification and BVN CRM are asynchronous request workflows. They need provider reference storage, status polling/reconciliation and a clear Processing / Completed / Failed status in the customer and admin applications. Do not treat HTTP 200 / request submitted as completed work.
- Some pages show a published price that conflicts with the sample response charge. Always use the authenticated account /prices response and compare it with the actual charge before committing wallet accounting.
- Provider descriptions sometimes use broad or sensitive operations such as BVN deletion, whitelisting, or identity record changes. EIS must only offer lawful, authorized corrections with the required evidence and customer consent; no promise of guaranteed approval.

## Implementation sequence

1. Confirm the EIS retail price for each additional service; provider wholesale prices are not customer prices.
2. Add a dedicated provider-service catalogue/configuration layer with active/inactive state, provider endpoint, field code, provider cost, EIS retail price, required form schema, and status-check strategy.
3. Build server-side adapters for each endpoint group (NIN lookup, NIN asynchronous requests, BVN lookup, BVN modification, BVN CRM); never call Arewa Smart directly from browser JavaScript.
4. Add wallet debit/refund/idempotency and status reconciliation per endpoint group.
5. Add customer category/service cards and admin visibility/pricing controls. Only activate after end-to-end tests.
6. Test in isolated development, then request explicit approval before any production migration/deployment.

## Public documentation references

- https://api.arewasmart.com.ng/docs
- https://api.arewasmart.com.ng/docs/nin
- https://api.arewasmart.com.ng/docs/nin-v2
- https://api.arewasmart.com.ng/docs/nin-phone
- https://api.arewasmart.com.ng/docs/nin-demo
- https://api.arewasmart.com.ng/docs/nin-personalisation
- https://api.arewasmart.com.ng/docs/nin-modification
- https://api.arewasmart.com.ng/docs/nin-validation
- https://api.arewasmart.com.ng/docs/nin-ipe
- https://api.arewasmart.com.ng/docs/bvn
- https://api.arewasmart.com.ng/docs/bvn-modification
- https://api.arewasmart.com.ng/docs/bvn-crm
- https://api.arewasmart.com.ng/docs/pricing
