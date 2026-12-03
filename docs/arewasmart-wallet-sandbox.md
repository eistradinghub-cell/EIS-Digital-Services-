# EIS wallet Preview sandbox

## Purpose
The wallet sandbox is a separate test-only entry point. It authenticates directly against the isolated Supabase project `llaiqyotlalebkhdrfns` and uses a dedicated browser storage key. It does not import the production Supabase client or production customer sessions.

## Preview-only protection
- `wallet-sandbox.html` is marked `noindex,nofollow`.
- `functions/_middleware.js` permits the sandbox page and `/api/wallet/*` routes only when Cloudflare Pages reports the exact branch `feat/arewasmart-wallet-integration`.
- `functions/api/_wallet.js` repeats the exact-branch check for wallet API authentication. The API fails closed on all other branches.
- The existing Preview-only `EIS_WALLET_ENABLED` value remains `false`. The sandbox top-up control is disabled.
- No Production environment variables, secrets, customer records, payment flows, or deployment were changed.

Cloudflare Pages provides `CF_PAGES_BRANCH` to Pages Functions through the runtime environment. See the Cloudflare Pages build configuration documentation.

## Sandbox behaviour
- Create or sign in to a test-only Supabase Auth account.
- Read the authenticated test user's wallet balance through `wallet_get_my_balance`.
- Read only that user's wallet ledger rows through the existing RLS policy.
- No manual ledger writes, direct wallet credits, or provider verification are exposed in the page. Paystack test top-up remains disabled until Preview secrets and approval are in place.

## Current test project state
- Project: `llaiqyotlalebkhdrfns` (Free plan, isolated).
- Wallet tables and balance RPC exist.
- Wallet accounts: 0; top-ups: 0; ledger rows: 0 at the time of this check.
- Supabase Security Advisor: no findings.
- No provider token, Paystack secret, or Supabase service-role secret was added.
- No Edge Function was deployed.
- No Paystack HTTP transaction or webhook has been run.

## Callback and environment audit (2026-12-03)\n- Wallet top-up initialization now returns to the isolated `/wallet-sandbox.html` page instead of the production customer dashboard.\n- The sandbox reads Paystack's `reference`/`trxref` return parameter and calls the authenticated verification endpoint using the isolated Supabase session. The reference is removed from the address bar after successful verification.\n- The wallet balance Pages Function now uses the Preview runtime Supabase URL and publishable key, and passes the environment into the shared branch/auth guard; it no longer points at the Production project.\n- These are source changes only. No Preview deployment, Paystack transaction, webhook, or live wallet credit has been run.\n\n## Remaining before payment testing
1. Add the isolated test project's `SUPABASE_SERVICE_ROLE_KEY` as an encrypted Cloudflare Preview secret only.
2. Add a Paystack Test Secret Key as an encrypted Cloudflare Preview secret only.
3. Keep `EIS_WALLET_ENABLED=false` until the Preview deployment and branch restriction are verified.
4. Deploy Preview only after explicit approval.
5. Run sandbox tests: account creation, login/session persistence, test top-up initialization, Paystack test-mode callback return to `/wallet-sandbox.html`, authenticated `/api/wallet/topup/verify`, webhook settlement, duplicate webhook replay, duplicate verification/credit prevention, and reconciliation.
6. Keep Arewa Smart provider requests disabled until a separate test plan and provider token setup are approved.

Never put secrets in Git, browser JavaScript, URL parameters, or chat.
