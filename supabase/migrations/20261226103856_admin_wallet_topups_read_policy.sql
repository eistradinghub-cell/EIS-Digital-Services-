-- Allow authenticated administrators to read wallet top-up records for the Admin Overview.
-- Customers retain their existing own-record SELECT policy.
create policy "Admins can view all wallet topups"
on public.wallet_topups
for select
to authenticated
using (is_admin());
