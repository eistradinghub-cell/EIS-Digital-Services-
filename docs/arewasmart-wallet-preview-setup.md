# Wallet Preview Environment — setup and remaining isolation work

Date: 2026-12-03

## Current Cloudflare Preview setup

Cloudflare Pages project: `eis-digital-services1`
Git branch: `feat/arewasmart-wallet-integration`
Isolated Supabase project: `eis-wallet-test` (`llaiqyotlalebkhdrfns`, Free plan)

The following plain-text variables were added only under the Cloudflare Pages **Preview** environment:

- `SUPABASE_URL`: isolated test project URL
- `SUPABASE_ANON_KEY`: isolated test project's publishable key
- `EIS_WALLET_ENABLED`: `false`

No Production variables or secrets were changed. No Paystack secret or Supabase service-role key was added. No deployment was triggered.

The Production environment currently has existing encrypted `PAYSTACK_SECRET_KEY` and `SUPABASE_SERVICE_ROLE_KEY` secrets. Do not copy or reuse these in Preview.

## Critical isolation finding

The current `js/supabase.js` still initializes the browser client with the Production Supabase URL and publishable key hard-coded in the file. Therefore a customer signing in through the current Preview website receives a Production Supabase session, while the wallet Pages Functions now authenticate against the isolated test Supabase project.

Those tokens are not interchangeable. Do not enable wallet top-ups in Preview or attempt an end-to-end wallet test through the existing customer dashboard until Preview browser authentication is isolated from Production.

## Required next implementation

Create a dedicated Preview-only wallet sandbox entry point or an environment-aware public Supabase configuration mechanism so test users authenticate against `llaiqyotlalebkhdrfns` without changing the Production browser client. Keep test accounts and wallet records entirely in the isolated test project. Do not copy Production customer data.

After the isolation work is reviewed:

1. Add the isolated test project's Supabase service-role secret to Cloudflare **Preview** only.
2. Add a Paystack **Test Secret Key** to Cloudflare **Preview** only.
3. Set `EIS_WALLET_ENABLED=true` in Preview only, once the sandbox path is confirmed isolated.
4. Trigger a Preview-only deployment and run Paystack sandbox top-up, webhook, duplicate-credit, and reconciliation tests.
5. Keep Production unchanged until explicit release approval.

Never put service-role keys, Paystack secrets, or Arewa Smart tokens in source files, GitHub, frontend code, or chat.
