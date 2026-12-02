# StackAPI Wallet Integration — Safe Setup Guide

## Current release state

This feature is being built on `feat/stackapi-wallet-verification` and is not deployed to the live website. The customer wallet is not active in the live Supabase database.

## Important product distinction

The current EIS service catalogue contains:
- BVN DOB Modification
- BVN Name Modification
- NIN DOB Modification
- NIN Name Modification
- Kegow BVN User
- Parkway BVN User

StackAPI's official Identity API documents BVN and NIN verification at both basic and advanced levels. These are separate from NIN/BVN modification and Kegow/Parkway BVN-user services. The customer BVN/NIN category pages now include service names matching **Basic Verification** and **Advanced Verification**, while preserving the existing modification services and Paystack application flow.

Supported number-only products:
- BVN Basic Verification — EIS retail ₦100; StackAPI provider cost ₦60
- BVN Advanced Verification — EIS retail ₦150; StackAPI provider cost ₦100
- NIN Basic Verification — EIS retail ₦100; StackAPI provider cost ₦60
- NIN Advanced Verification (NIN/vNIN) — EIS retail ₦150; StackAPI provider cost ₦130

The server adapter selects the provider's documented `level: basic|advanced` from the service name. Advanced NIN accepts a standard 11-digit NIN or a 16-character vNIN. Optional first name, last name and date of birth can be sent for provider matching. The approved EIS retail prices are BVN Basic ₦100, BVN Advanced ₦150, NIN Basic ₦100 and NIN Advanced ₦150. StackAPI provider costs are separate and must never be used as customer prices. The server reads the retail amount from the selected `services.price` record.

StackAPI also lists BVN Face Match (provider price ₦110) and NIN Face Match (provider price ₦200). These require a biometric/selfie workflow and must not be routed through the number-only endpoint. They are not activated in the current branch until the exact StackAPI face-match/session contract and image handling are confirmed and tested.

## Required server-side environment variables

Set these in Cloudflare Pages > Settings > Variables and Secrets. Never add them to HTML, browser JavaScript, or GitHub.

Existing payment integration:
- `SUPABASE_SERVICE_ROLE_KEY`
- `PAYSTACK_SECRET_KEY`

New StackAPI integration:
- `STACKAPI_SECRET_KEY` — use a StackAPI test secret key first
- `STACKAPI_PUBLIC_KEY` — matching StackAPI test public key
- `STACKAPI_ENABLED` — keep `false` until migrations and tests are complete; set `true` only when the owner authorizes the provider flow

Wallet controls:
- `EIS_WALLET_ENABLED` — keep `false` until the wallet migration, Paystack top-up webhook and callback have been reviewed and tested. Wallet top-up initialization is gated by this flag.

Do not paste any secret key into ChatGPT or commit it to the repository.

## Supabase migration order

These SQL files are prepared but have not been run against the live project:

1. `supabase/stackapi-wallet-foundation.sql`
2. `supabase/stackapi-verification-billing.sql`

Before applying to production:
- Take/confirm a database backup.
- Review the SQL and test it in a non-production Supabase project first.
- Confirm the existing signup trigger and RLS behaviour remain intact.
- Apply both files in order.
- Verify a new signup receives exactly one wallet account.
- Verify existing users are backfilled without duplicates.
- Verify customers can read only their own wallet account, top-ups, ledger and verification request records.
- Verify authenticated clients cannot insert, update or delete financial ledger entries.

## Current wallet top-up policy in code

The initial UI/server validation is set to:
- Minimum: ₦1,000
- Maximum: ₦500,000 per top-up
- Whole-naira amounts only

These limits are provisional and should be confirmed by EIS before production. Paystack payment references use the separate `EISW-` prefix; existing `EIS-` service payment references remain on their current path.

## Verification billing behaviour

- EIS customer price is read server-side from the selected `services` record; the browser cannot set the charge.
- The customer must send an explicit consent flag.
- NIN/BVN values are validated and sent directly from the server to StackAPI over HTTPS.
- EIS stores a SHA-256 request hash and request metadata, not the raw NIN/BVN value.
- Wallet reservation and ledger debit are atomic and idempotent.
- Provider success settles the request; a definite provider refusal/no-record response reverses the customer debit.
- Timeouts and uncertain provider responses remain in reconciliation status; the code does not automatically refund or create a new request that could duplicate a provider charge.
- Provider data is returned only to the authenticated requester and is not stored by EIS in the current adapter.
- The customer dashboard has dedicated BVN/NIN verification forms with an explicit consent checkbox; advanced products include optional name and date-of-birth fields.
- StackAPI identity values are not written to the dashboard's localStorage/sessionStorage application drafts.
- The customer flow uses an idempotency key and checks pending requests through the authenticated status endpoint; uncertain results remain pending for reconciliation.
- StackAPI credentials stay server-side.

## Release checklist

- [ ] Confirm StackAPI test keys and test endpoints in the StackAPI dashboard/docs.
- [ ] Create separate EIS Basic NIN/BVN Verification products and approve retail prices.
- [ ] Apply and test migrations in staging.
- [ ] Configure Paystack webhook to reach the existing webhook endpoint.
- [ ] Keep `EIS_WALLET_ENABLED=false` and `STACKAPI_ENABLED=false` during initial deployment.
- [ ] Test wallet credit idempotency, double-clicks, refresh, callback and webhook race conditions.
- [ ] Test insufficient balance, provider no-record response, provider 4xx, timeout, 5xx and reconciliation.
- [ ] Confirm StackAPI's approved automated funding/settlement process with its technical team.
- [ ] Owner approves enabling the feature flags.
- [ ] Keep current per-service Paystack checkout unchanged until all tests pass.
