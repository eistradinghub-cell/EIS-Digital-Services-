-- Allow each signed-in customer to read only their own verification requests.
grant select on public.wallet_verification_requests to authenticated;
drop policy if exists "Customers can view own verification requests" on public.wallet_verification_requests;
create policy "Customers can view own verification requests"
  on public.wallet_verification_requests
  for select to authenticated
  using (user_id = (select auth.uid()));
