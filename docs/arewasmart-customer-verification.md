# EIS Arewa Smart customer verification

## Customer services and retail prices

The customer dashboard exposes two categories and four wallet-paid services:

| Service | Arewa Smart endpoint | Field code | EIS retail price |
|---|---|---:|---:|
| NIN Basic Verification | `POST /api/v1/nin/verify` | `610` | ₦100 |
| NIN Advanced Verification | `POST /api/v1/nin/v2` | `V606` | ₦150 |
| BVN Basic Verification | `POST /api/v1/bvn/verify` | `600` | ₦100 |
| BVN Advanced Verification (V2) | `POST /api/v1/bvn/v2` | `V600` | ₦150 |

The four EIS prices are the customer retail prices requested by EIS. The provider account's authenticated `GET /api/v1/prices` response is checked before any wallet reservation. A service is blocked when the provider price exceeds the EIS retail price or the provider price cannot be confirmed.

## Request and wallet safeguards

- Provider API token is used only inside the Supabase Edge Function; it is not sent to the browser.
- The Edge Function requires a valid signed-in Supabase user and explicit consent.
- Identity numbers are validated as 11 digits and are not written to EIS tables or application logs.
- Request fingerprints use HMAC-SHA256 with the server-side provider token; raw identity numbers are not stored.
- Wallet reservation is atomic, checks the current service price, locks the customer's wallet row, and uses an idempotency key to prevent duplicate debits.
- A definitive provider rejection triggers an append-only wallet refund.
- A timeout, missing provider charge, or uncertain response is marked `unknown`; the same idempotency key cannot submit a second provider request.
- Successful requests store only service metadata, provider cost, provider reference, and gross margin. The identity response is returned only to the authenticated requester and is not persisted by EIS.
- Provider costs above the customer retail price are not settled as successful; the request is held for reconciliation.
- Admins can see processing/unknown requests in Partnership. Stale processing requests can be moved to manual review; admins can settle a confirmed provider success or refund a confirmed provider failure after checking the provider account.

## Production changes

- Added NIN Basic and NIN Advanced rows to `public.services`.
- Set the four EIS retail prices to ₦100 / ₦150 / ₦100 / ₦150 respectively.
- Added service-role-only wallet RPCs for reserve, unknown status, refund, and Arewa Smart settlement.
- Deployed Supabase Edge Function `arewasmart-verification` with JWT verification enabled, including admin-only reconciliation actions.
- Added customer page `verification.html` and dashboard category links.

## Verification performed

- Confirmed the official endpoint paths, field codes, request parameters, and success/failure response envelope in the provider documentation.
- Confirmed the four service rows and prices in the production database.
- Executed wallet reserve → success settlement and reserve → unknown → refund tests inside explicit SQL transactions that were rolled back. No customer ledger entries or balances were changed by these tests.
- Confirmed service-role-only grants for the four financial RPCs.
- No real BVN/NIN was submitted and no paid provider POST was executed. A real customer verification remains the final live acceptance test and must use the customer's own identity or documented authorisation.
