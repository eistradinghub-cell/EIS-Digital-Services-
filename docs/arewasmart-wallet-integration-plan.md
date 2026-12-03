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
- The function checks the authenticated Supabase user, validates that the matching Arewa Smart catalogue row is both active and marked `ready`, reads the Admin-controlled EIS retail price from `arewasmart_service_catalog`, checks the provider's authenticated price list, reserves the customer charge atomically, and records provider cost and gross margin.
- The existing `services` row remains the EIS application/wallet service identity; the customer-facing price is synchronized from the catalogue by the separate customer-activation SQL script.
- A server-side catalogue gate blocks new requests immediately after Admin disables a service, even if a customer has an old dashboard tab open.
- Existing idempotency keys are not replayed to Arewa Smart. A duplicate request returns the prior status instead of creating another provider charge.
- Provider timeout/ambiguous server errors are marked unknown for reconciliation, not automatically retried or refunded.
- Definite provider rejection triggers the existing wallet refund RPC.
- Raw NIN and provider identity payloads are not written to wallet tables or logs.

## Price and activation gates
- The 90-row Arewa catalogue seeds EIS retail price equal to the published Arewa Smart reference provider cost.
- Admin may increase/change the EIS retail price, but the current Admin UI prevents setting it below the published provider cost.
- The authenticated live `/prices` response is still authoritative for the actual provider charge; no wallet debit occurs if its active price is missing, invalid, or above the EIS retail price.
- NIN Basic uses provider code `610`; NIN Advanced V2 uses `V606`.
- BVN Basic, BVN Advanced, and all other catalogue entries remain disabled pending endpoint/account-charge verification and their required forms/status workflows.
- All catalogue rows start with `is_active=false` and `provider_status='documentation_review'`.

Customer activation requires both `is_active=true` and `provider_status='ready'`. The customer dashboard queries only those rows, while the Edge Function independently enforces the same gate. The customer-activation SQL bridge creates the two existing service records for NIN Basic and NIN Advanced V2 and synchronizes their visible card price from the Admin catalogue. No item is activated by either SQL script.

## Draft SQL application order (isolated development database only)
1. `supabase/arewasmart-service-catalog.sql` — creates and seeds the 90-row provider catalogue; all rows disabled.
2. `supabase/arewasmart-customer-activation.sql` — grants authenticated read access only to ready/active rows, creates the two NIN service records, and synchronizes their customer card prices.
3. Apply and test the wallet accounting SQL scripts only after verifying their dependencies and foreign keys.

## Remaining work before any staging or production use
1. Review and test the SQL migrations in an isolated Supabase development database.
2. Confirm the account-specific `/prices` response includes the NIN V2 code and current charge.
3. The customer dashboard NIN form now invokes this Edge Function in the draft branch; wallet transaction history displays ledger entries and request statuses.
4. Test Paystack top-ups, insufficient balance, successful verification, definite failure/refund, duplicate requests, timeouts, price changes, and settlement reconciliation.
5. Add `AREWASMART_API_TOKEN` through Supabase Dashboard → Edge Functions → Secrets; never put it in frontend files, GitHub source, or chat.
6. Only after tests and explicit release approval should deployment or customer activation be considered.

## Important implementation boundary
This is an isolated draft integration. The dashboard draft calls the Arewa Smart Edge Function and includes wallet transaction history, but the function and SQL are not deployed. The live site, production database, deployed functions, and existing Paystack application-payment flow remain unchanged.
