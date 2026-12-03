# Arewa Smart Wallet Draft — Security and Payment Audit

Date: 2026-12-03
Branch: feat/arewasmart-wallet-integration
Status: Draft only. No production migration, Edge Function, secret, or live wallet activation was performed.

## Scope inspected
- Wallet foundation, reservation/refund SQL, service catalogue seed, Arewa Smart accounting SQL.
- Arewa Smart Supabase Edge Function.
- Customer dashboard wallet balance, transaction history, and NIN verification integration.
- Cloudflare Pages wallet balance/top-up initialize/top-up verify endpoints.
- Existing Paystack application initialize/verify/webhook endpoints.
- Read-only inspection of the connected Supabase production schema and migration history.

## Confirmed production separation
- Production currently has none of: wallet_accounts, wallet_topups, wallet_ledger, wallet_verification_requests.
- Production migration history contains no wallet migration.
- Production service catalogue currently contains six existing products only; it does not yet contain NIN Basic Verification, NIN Advanced Verification, BVN Basic Verification, or BVN Advanced Verification.
- The four verification service records are created only by the draft seed SQL.
- No production schema or data was changed by this audit.

## Findings

### Positive controls
1. Wallet ledger is append-only for ordinary API roles; direct customer writes to financial tables are revoked.
2. Customer read policies scope wallet records to auth.uid().
3. Wallet reservation locks the customer's wallet row before checking balance and writing the debit. This serializes concurrent reservations for the same wallet.
4. Idempotency is unique per user and the request hash/service/amount are compared before returning an existing request.
5. Refunds create a separate credit ledger entry and mark the request failed in the same database transaction.
6. Top-up credit is performed by a service-role-only RPC. The RPC locks the top-up row and uses a unique ledger reference, preventing a second credit for the same top-up.
7. Both wallet top-up verification and the Paystack webhook verify the transaction against Paystack, including reference, successful status, NGN currency, amount, and customer email. The webhook also validates Paystack's HMAC signature and re-verifies the transaction.
8. Arewa Smart token is read only from the Edge Function environment. No provider token was found hardcoded in the inspected source.
9. Provider price is checked before wallet reservation; NIN requests are rejected without debit if the service is inactive, price is invalid, or provider cost exceeds the customer retail price.
10. Ambiguous provider timeouts and transient server failures are marked unknown/under review rather than automatically retried or refunded.
11. The Edge Function's malformed CORS preflight header formatting was corrected. The catalogue price-sync trigger now uses an empty search_path, and its execute privilege remains revoked from API roles.
12. A provider actual charge above the EIS retail price is held for reconciliation; the settlement RPC independently rejects a negative-margin completion.
13. Provider responses are now classified conservatively: malformed/ambiguous responses and successful responses without an explicit actual charge remain under review instead of triggering an automatic refund or substituting the /prices quote.
14. Repeated requests that already failed return an explicit refunded status. The customer dashboard now clears the old idempotency key and explains that a new request can be submitted, avoiding a stuck failed key.
15. Paystack webhook HMAC verification now compares the complete signature without early exit on the first differing character.
16. The service catalogue notes now reflect the current initial retail seeds: NIN Basic ₦100 and NIN Advanced ₦120, both equal to the published reference cost and therefore with no initial gross margin.

### Blockers before any activation
1. The wallet schema does not exist in production. All wallet UI/API routes will remain unavailable until a reviewed migration is applied to an isolated development database and later explicitly released.
2. The NIN verification service rows do not exist in production. The draft service seed must be tested in a development database and the exact service names/prices verified before the Edge Function can accept a request.
3. Under the latest equal-to-provider pricing policy, NIN Basic retail is seeded at ₦100 against a published reference cost of ₦100, and NIN Advanced retail is seeded at ₦120 against a published reference cost of ₦120. Both currently have zero gross margin before other costs. Recheck the authenticated live account prices and set a sustainable Admin retail price before activation.
4. BVN Basic and BVN Advanced are intentionally disabled. BVN Basic's published documentation contains a price/charge discrepancy, and the Advanced endpoint/price has not been confirmed. Do not enable either until Arewa Smart confirms the endpoint and actual charge.
5. The wallet top-up Pages Functions depend on Cloudflare environment variables PAYSTACK_SECRET_KEY, SUPABASE_SERVICE_ROLE_KEY, and EIS_WALLET_ENABLED=true. Their existence and values were not inspected or changed. The wallet toggle must remain off until isolated tests pass.
6. No isolated Supabase development database or provider sandbox run was available in this audit. Static review cannot prove SQL execution, provider response compatibility, or Paystack end-to-end behavior.

### Improvements required before release
1. Add an automated reconciliation/status path for requests left in unknown. At present, transaction history can display Under review, but no automatic provider reconciliation job is included. An unknown request must never be re-submitted blindly.
2. Review the Paystack webhook HMAC comparison and use a constant-time comparison helper as defense in depth.
3. Improve wallet top-up initialization cleanup for network exceptions after the pending top-up row is inserted. A failed Paystack initialization should mark the row failed where possible; a timeout with an uncertain Paystack result should remain reconcilable rather than be blindly failed.
4. Add explicit user-facing handling for an already-failed idempotent verification request so the dashboard clearly reports that the wallet charge was reversed.
5. Add database-level integration tests for concurrent reservations, duplicate idempotency keys, refund idempotency, top-up replay, and transaction rollback.
6. Confirm the exact Arewa Smart /prices JSON shape and provider response status/charge/reference fields using the authenticated account before enabling NIN.
7. Provider actual-charge protection is now implemented in the Edge Function and accounting RPC: if the completed provider charge exceeds the customer's retail charge, the request is held as unknown/Under review for manual reconciliation. It is not automatically refunded, and the accounting RPC rejects a negative-margin settlement.

## Release checklist
- [ ] Create/use an isolated Supabase development database; do not test migrations against production.
- [ ] Apply wallet foundation, billing, service seed, and Arewa accounting SQL in dependency order on development only.
- [ ] Verify RLS, grants, trigger behavior, function signatures, and schema with automated SQL tests.
- [ ] Verify Paystack wallet top-up initialize, callback verification, webhook replay, amount mismatch, email mismatch, and duplicate-credit cases.
- [ ] Verify NIN Basic and NIN Advanced with Arewa Smart and confirm actual charges.
- [ ] Verify insufficient balance, provider rejection/refund, timeout/unknown, duplicate submission, and transaction history.
- [ ] Add and test reconciliation for unknown requests.
- [ ] Configure AREWASMART_API_TOKEN only as a Supabase Edge Function secret after explicit release approval.
- [ ] Configure Cloudflare secrets and enable EIS_WALLET_ENABLED only after explicit release approval.
- [ ] Obtain explicit approval before deploying the Edge Function, applying production migrations, merging to main, or enabling the live wallet.

## Audit conclusion
The draft has a sound initial separation of wallet accounting from the existing service-payment workflow, with useful idempotency, ledger, RLS, and Paystack verification controls. It is not production-ready yet. Keep it on the draft branch; do not deploy or enable it until the blockers and release checklist are completed.
