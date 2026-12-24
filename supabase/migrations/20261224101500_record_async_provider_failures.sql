-- Keep terminal provider failure details and the exact check time visible to customers.
create or replace function public.wallet_refund_verification(p_request_id uuid,p_failure_code text)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_request public.wallet_verification_requests%rowtype;
  v_wallet_id uuid;
  v_is_async boolean;
begin
  if coalesce((select auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;

  select * into v_request
  from public.wallet_verification_requests
  where id=p_request_id
  for update;

  if not found then raise exception 'Verification request not found'; end if;
  if v_request.status='failed' then return true; end if;
  if v_request.status='succeeded' then raise exception 'Successful verification cannot be refunded'; end if;
  if v_request.status not in ('processing','unknown') then
    raise exception 'Verification request is not refundable';
  end if;

  v_is_async := v_request.service_type in ('nin_ipe','nin_personalisation','bvn_retrieval');

  if v_request.wallet_charged then
    select id into v_wallet_id
    from public.wallet_accounts where user_id=v_request.user_id for update;
    if v_wallet_id is null then raise exception 'Wallet account not found'; end if;

    insert into public.wallet_ledger
      (wallet_id,user_id,entry_type,direction,amount,reference,description,metadata)
    values
      (v_wallet_id,v_request.user_id,'verification_refund','credit',v_request.charged_amount,
       'verification-refund:'||v_request.id::text,'Verification refund',
       jsonb_build_object('request_id',v_request.id,'failure_code',left(coalesce(p_failure_code,'provider_failed'),80)))
    on conflict(reference) do nothing;
  end if;

  update public.wallet_verification_requests
  set status='failed',
      failure_code=left(coalesce(p_failure_code,'provider_failed'),80),
      last_provider_status=case when v_is_async then 'failed' else last_provider_status end,
      last_provider_check_at=case when v_is_async then now() else last_provider_check_at end,
      progress_message=case when wallet_charged
        then 'Arewa Smart could not complete this request. Your wallet refund has been processed.'
        else 'Arewa Smart could not complete this request. No wallet charge was made.' end,
      next_provider_check_at=null,
      updated_at=now(),
      completed_at=now()
  where id=v_request.id;

  return true;
end;
$function$;

revoke all on function public.wallet_refund_verification(uuid,text) from public, anon, authenticated;
grant execute on function public.wallet_refund_verification(uuid,text) to service_role;
