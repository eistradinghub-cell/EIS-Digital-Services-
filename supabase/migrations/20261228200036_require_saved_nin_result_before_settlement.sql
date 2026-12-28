CREATE OR REPLACE FUNCTION public.wallet_complete_arewasmart_verification(p_request_id uuid, p_provider_reference text, p_provider_cost numeric, p_safe_result jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_request public.wallet_verification_requests%rowtype;
  v_user_id uuid;
  v_is_super_admin boolean := false;
  v_is_async boolean;
begin
  if coalesce((select auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_provider_cost is null or p_provider_cost < 0
     or p_safe_result is null or jsonb_typeof(p_safe_result) <> 'object' then
    raise exception 'Invalid provider settlement';
  end if;

  select user_id into v_user_id
  from public.wallet_verification_requests where id=p_request_id;
  if v_user_id is null then raise exception 'Verification request not found'; end if;

  select (role='super_admin') into v_is_super_admin
  from public.profiles where id=v_user_id;
  v_is_super_admin := coalesce(v_is_super_admin,false);

  select * into v_request
  from public.wallet_verification_requests where id=p_request_id for update;
  if not found then raise exception 'Verification request not found'; end if;

  v_is_async := v_request.service_type in ('nin_ipe','nin_personalisation','bvn_retrieval');

  if p_provider_cost > v_request.charged_amount and not v_is_super_admin then
    raise exception 'Provider cost exceeds customer charge; manual reconciliation required';
  end if;
  if v_request.status='succeeded' then return true; end if;
  if v_request.status not in ('processing','unknown') then
    raise exception 'Verification request is not completable';
  end if;

  -- Never settle a NIN request as successful until EIS has attached the
  -- result data, and require a saved PDF for services that promise one.
  if v_request.service_type in ('nin','nin_retrieval','nin_slip','nin_ipe','nin_personalisation')
     and v_request.result_data_path is null then
    raise exception 'NIN verification cannot complete before its result is securely saved';
  end if;
  if v_request.service_type in ('nin_retrieval','nin_slip','nin_personalisation')
     and v_request.result_storage_path is null then
    raise exception 'NIN document service cannot complete before its PDF is securely saved';
  end if;
  if v_is_async and coalesce(p_safe_result->>'result_saved','false') <> 'true' then
    raise exception 'Async verification cannot complete before its provider result is securely saved';
  end if;

  update public.wallet_verification_requests
  set status='succeeded',
      provider_name='Arewa Smart',
      provider_cost=round(p_provider_cost,2),
      gross_margin=case when wallet_charged
        then round(charged_amount-p_provider_cost,2)
        else round(0-p_provider_cost,2) end,
      provider_transaction_ref=nullif(left(coalesce(p_provider_reference,''),160),''),
      provider_reference=coalesce(provider_reference,nullif(left(coalesce(p_provider_reference,''),160),'')),
      safe_result=p_safe_result,
      last_provider_status=case when v_is_async then 'completed' else last_provider_status end,
      last_provider_check_at=case when v_is_async then now() else last_provider_check_at end,
      progress_message=case
        when v_is_async and result_storage_path is not null
          then 'Arewa Smart has completed your request. Your PDF result is securely saved and ready.'
        when v_is_async
          then 'Arewa Smart has completed your request. Your information result is securely saved and ready.'
        else 'Your verification is complete. Your result is ready.'
      end,
      next_provider_check_at=null,
      failure_code=null,
      updated_at=now(),
      completed_at=now()
  where id=p_request_id;
  return true;
end;
$function$
