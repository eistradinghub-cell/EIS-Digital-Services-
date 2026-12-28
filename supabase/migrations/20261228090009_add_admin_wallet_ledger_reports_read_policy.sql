-- Allow administrator-only access to wallet ledger rows for Reports & Analytics.
-- Customer access remains limited by the existing own-row policy.
begin;

drop policy if exists "Admins can view all wallet ledger" on public.wallet_ledger;
create policy "Admins can view all wallet ledger"
  on public.wallet_ledger
  for select
  to authenticated
  using ((select public.is_admin()));

commit;
