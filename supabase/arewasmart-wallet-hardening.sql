-- Wallet table privilege hardening.
-- Customers retain owner-scoped SELECT through RLS; anonymous API roles get no table access.
begin;

revoke all on table
  public.wallet_accounts,
  public.wallet_topups,
  public.wallet_ledger,
  public.wallet_verification_requests
from anon;

grant select on table
  public.wallet_accounts,
  public.wallet_topups,
  public.wallet_ledger,
  public.wallet_verification_requests
to authenticated;

commit;
