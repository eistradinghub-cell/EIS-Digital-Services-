# EIS Wallet isolated test results

Date: 2026-12-03

## Test environment

- Supabase project: `eis-wallet-test`
- Project ref: `llaiqyotlalebkhdrfns`
- Region: `eu-west-1`
- Plan: Free
- Production project and production data were not modified.
- Test transactions used rollback transactions; the test wallet tables are empty after the checks.

## Database setup

- Wallet accounts, top-ups, append-only ledger, and verification request tables created.
- Wallet signup trigger creates one wallet account for a newly inserted auth user.
- Arewa Smart catalogue seeded with 90 services.
- All catalogue services remain disabled and none are marked ready.
- NIN Basic and NIN Advanced customer-service bridge rows seeded in the isolated test database.
- Customer RLS and admin catalogue policies installed.
- Provider settlement accounting installed.

## Checks passed

- Paystack top-up settlement RPC credits a top-up once; replay does not create a second credit.
- Verification reservation debits wallet balance.
- Reusing the same idempotency key returns the existing request.
- Definite verification failure can be refunded; replaying the refund does not create another credit.
- Provider settlement records provider cost and gross margin.
- Provider cost above the customer charge is rejected by the settlement RPC.
- Customer RLS returns only the signed-in customer's own wallet ledger row and balance.
- Admin retail-price update synchronizes the matching EIS service price.
- Customer catalogue query exposes only active and ready catalogue rows.
- Signup trigger creates the initial wallet account.
- Service-role-only financial RPCs are not executable by anon or authenticated roles.
- Wallet tables deny anonymous table privileges; authenticated users have SELECT only, subject to owner-scoped RLS.
- Supabase Security Advisor returned zero findings after the grant-hardening migration.

## Additional informational note

Supabase Performance Advisor reports four unused indexes. This is expected in a newly created test database with no persistent workload; it is not a security finding.

## Not yet tested

- Paystack sandbox/live HTTP transaction and webhook delivery.
- Arewa Smart API request, provider response schema, and actual provider charges.
- Edge Function runtime execution and secret injection.
- Concurrent debit/refund races under multiple real database sessions.
- Full browser/customer dashboard flow.

No provider service is enabled. No API token or payment secret was added. No Edge Function was deployed. Do not enable customer wallet access or deploy to production based only on these database tests.
