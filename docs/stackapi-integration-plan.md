# StackAPI + EIS Wallet Verification Integration

## Safety status

This work is isolated on `feat/stackapi-wallet-verification`. The production `main` branch and live website have not been changed.

## Audit findings (2026-12-02)

- The customer dashboard currently uses the existing Paystack checkout flow for service-by-service payments.
- Frontend checkout calls Cloudflare Pages Functions at `/api/paystack/initialize` and `/api/paystack/verify`.
- Paystack webhook processing is implemented in `functions/api/paystack/webhook.js`.
- Paid applications are submitted through the Supabase RPC `submit_application_with_payment`; this consumes a verified payment reference once.
- Supabase currently has `payments`, `services`, `applications`, and `profiles` tables, but no customer wallet balance or wallet-ledger table. The website therefore does not currently have a persistent customer deposit wallet that can be connected to StackAPI.
- The current Paystack payment and application workflow must remain intact while the new wallet and verification workflow is built and tested separately.

## Target architecture

1. Keep all StackAPI credentials server-side (Cloudflare Pages Function or an approved Supabase Edge Function secret). Never place a StackAPI secret in HTML, browser JavaScript, or public GitHub files.
2. Use a customer wallet ledger with immutable, idempotent entries rather than a client-editable balance.
3. Credit a wallet only after a verified, signed payment confirmation; never trust the browser's success redirect.
4. Reserve/debit the customer balance atomically before starting a verification request.
5. Send the verification request from the server to StackAPI with a unique request/idempotency reference.
6. Reconcile provider responses and wallet entries: successful billable checks settle once; definite failures release/refund the reservation; uncertain timeouts remain in a reconciliation state and must not be blindly retried.
7. Mask NIN/BVN in logs and admin views, obtain customer consent before sending identity data, and store only the minimum data needed for the application and audit trail.
8. Keep StackAPI as a separate provider module and use a feature flag so existing customers continue using the current Paystack workflow until the new flow is approved and verified.

## Implementation phases

### Phase A — sandbox and provider contract
- Confirm exact StackAPI test-key headers, endpoint request/response schemas, prices, timeout and retry semantics from the account's API reference.
- Build a server-side StackAPI adapter and test with sandbox data only.
- Add request logging that excludes identity values and API secrets.

### Phase B — wallet ledger (new capability)
- Design and review the database migration before applying it to the live Supabase project.
- Add a verified Paystack wallet top-up flow without changing the existing service-payment records.
- Add atomic, idempotent ledger RPCs and customer-only wallet history/balance access.
- Add admin reconciliation/audit visibility without exposing sensitive verification payloads.

### Phase C — verification billing
- Add a separate verification request record and state machine.
- Debit/reserve wallet funds atomically; handle success, definite failure, provider timeout, duplicate clicks and webhook/reconciliation safely.
- Connect StackAPI automated funding/settlement only after StackAPI's technical/compliance team approves the proposed flow.

### Phase D — controlled rollout
- Test on a separate branch and test environment.
- Verify mobile and desktop customer experience, admin visibility, payment reconciliation and rollback.
- Keep the existing Paystack service checkout available until the new wallet flow passes acceptance tests.
- Deploy or enable Live mode only after the owner approves the final review.

## External dependency

StackAPI has confirmed by email that the initial ₦10,000 wallet funding remains fully usable for API consumption and that automated funding/settlement may be explored after onboarding, subject to technical feasibility and compliance approval. This is not yet final approval of the custom settlement mechanism.

## Acceptance criteria

- No changes to the current Paystack per-service checkout unless separately approved.
- No duplicate wallet credits or verification charges on refresh, retry or double-click.
- A customer cannot spend another customer's balance.
- No verification runs without sufficient available balance and consent.
- API keys and NIN/BVN values never appear in browser code, public repository, or ordinary logs.
- Every wallet movement and provider request can be reconciled.
- The user can safely return to the existing workflow if the new feature is disabled.
