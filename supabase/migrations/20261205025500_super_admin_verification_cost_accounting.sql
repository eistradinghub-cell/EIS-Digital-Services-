create or replace function public.wallet_complete_arewasmart_verification(
  p_request_id uuid,
  p_provider_reference text,
  p_provider_cost numeric,
  p_safe_result jsonb
) returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_request public.wallet_verification_requests%rowtype;
  v_user_id uuid;
  v_wallet_id uuid;
begin
  if coalesce((select auth.jwt()->>'role'),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_provider_cost is null or p_provider_cost<0 or p_safe_result is null or jsonb_typeof(p_safe_result)<>'object' then
    raise exception 'Invalid provider settlement';
  end if;
  select user_id into v_user_id from public.wallet_verification_requests where id=p_request_id;
  if v_user_id is null then raise exception 'Verification request not found'; end if;
  select id into v_wallet_id from public.wallet_accounts where user_id=v_user_id for update;
  select * into v_request from public.wallet_verification_requests where id=p_request_id for update;
  if not found then raise exception 'Verification request not found'; end if;
  if p_provider_cost>v_request.charged_amount then
    raise exception 'Provider cost exceeds customer charge; manual reconciliation required';
  end if;
  if v_request.status='succeeded' then return true; end if;
  if v_request.status not in ('processing','unknown') then
    raise exception 'Verification request is not completable';
  end if;
  update public.wallet_verification_requests
  set status='succeeded',
      provider_name='Arewa Smart',
      provider_cost=round(p_provider_cost,2),
      gross_margin=case when wallet_charged then round(charged_amount-p_provider_cost,2) else round(0-p_provider_cost,2) end,
      provider_transaction_ref=nullif(left(coalesce(p_provider_reference,''),160),''),
      provider_reference=nullif(left(coalesce(p_provider_reference,''),160),''),
      safe_result=p_safe_result,
      failure_code=null,
      updated_at=now(),
      completed_at=now()
  where id=p_request_id;
  return true;
end;
$function$;

revoke all on function public.wallet_complete_arewasmart_verification(uuid,text,numeric,jsonb) from public,anon,authenticated;
grant execute on function public.wallet_complete_arewasmart_verification(uuid,text,numeric,jsonb) to service_role;