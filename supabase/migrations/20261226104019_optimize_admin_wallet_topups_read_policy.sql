-- Evaluate the administrator check once per statement instead of per row.
drop policy if exists "Admins can view all wallet topups" on public.wallet_topups;
create policy "Admins can view all wallet topups"
on public.wallet_topups
for select
to authenticated
using ((select is_admin()));
