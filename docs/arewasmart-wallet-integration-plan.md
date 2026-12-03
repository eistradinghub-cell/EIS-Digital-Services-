# Arewa Smart customer-wallet integration — draft

## Branch and release safety
- Working branch: `feat/arewasmart-wallet-integration`
- The branch contains the existing customer-wallet and Paystack top-up prototype; this is an adaptation, not a rebuild.
- Do not merge into `main`, apply migrations to the production Supabase project, deploy the Edge Function, or enable customer access as part of this draft task.

## Existing wallet components retained
- Customer wallet UI and balance display.
- Paystack wallet top-up initialization and verification.
- Wallet ledger, top-up and verification-request schema prototypes.
- Atomic reservation, refund and idempotency RPC prototypes.

## Arewa Smart backend draft
- Supabase Edge Function path: `supabase/functions/arewasmart-verification/index.ts`.
- Required secret: `AREWASMART_API_TOKEN` in Supabase Edge Function Secrets only.
- Provider base URL: `https://api.arewasmart.com.ng/api/v1`.
- NIN Basic route: `POST /nin/verify`, provider price code `610`.
- NIN Advanced route: `POST /nin/v2`, provider price code `V606`.
- The function checks the authenticated Supabase user, reads the EIS retail price from `services`, checks the provider's authenticated price list, reserves the customer charge atomically, and records provider cost and gross margin.
- Existing idempotency keys are not replayed to Arewa Smart. A duplicate request returns the prior status instead of creating another provider charge.
- Provider timeout/ambiguous server errors are marked unknown for reconciliation, not automatically retried or refunded.
- Definite provider rejection triggers the existing wallet refund RPC.
- Raw NIN and provider identity payloads are not written to wallet tables or logs.

## Price gates
EIS customer retail prices remain unchanged:
- NIN Basic: ₦100.
- NIN Advanced: ₦150.
- BVN Basic: ₦100 — disabled pending confirmation of the provider's actual charge; the public docs have a price/sample-response discrepancy.
- BVN Advanced: ₦150 — disabled until Arewa Smart confirms the supported endpoint and live price.

NIN Basic is only callable when the authenticated Arewa price list reports active code `610` at a cost not above the EIS retail price.
NIN Advanced is only callable when the authenticated price list reports active code `V606` at a cost not above the EIS retail price. If V606 is absent from the account's price list, it remains unavailable and no customer wallet debit is made.

## Remaining work before any staging or production use
1. Review and test the SQL migrations in an isolated Supabase development database.
2. Confirm the account-specific `/prices` response includes the NIN V2 code and current charge.
3. The customer dashboard NIN form now invokes this Edge Function in the draft branch; wallet transaction history displays ledger entries and request statuses.
4. Test Paystack top-ups, insufficient balance, successful verification, definite failure/refund, duplicate requests, timeouts, price changes, and settlement reconciliation.
5. Add `AREWASMART_API_TOKEN` through Supabase Dashboard → Edge Functions → Secrets; never put it in frontend files, GitHub source, or chat.
6. Only after tests and explicit release approval should deployment or customer activation be considered.

## Important implementation boundary
This is an isolated draft integration. The dashboard draft calls the Arewa Smart Edge Function and includes wallet transaction history, but the function and SQL are not deployed. The live site, production database, deployed functions, and existing Paystack application-payment flow remain unchanged.
