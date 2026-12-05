-- Super Admin Arewa Smart verification: exempt only the authenticated super_admin
-- from EIS wallet debits. Customer/admin wallet charging remains unchanged.
alter table public.wallet_verification_requests
  add column if not exists wallet_charged boolean not null default true;

create or replace function public.wallet_reserve_verification(
  p_user_id uuid, p_service_id uuid, p_service_type text,
  p_idempotency_key text, p_request_hash text, p_amount numeric
) returns jsonb
language plpgsql security definer set search_path to ''
as $function$
declare
  v_wallet public.wallet_accounts%rowtype;
  v_request public.wallet_verification_requests%rowtype;
  v_balance numeric(12,2);
  v_service public.services%rowtype;
  v_service_allowed boolean := false;
  v_is_super_admin boolean := false;
begin
  if coalesce((select auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_user_id is null or p_service_id is null
     or p_service_type not in ('nin','bvn','nin_retrieval','bvn_retrieval','nin_ipe','nin_slip','bvn_slip')
     or p_idempotency_key is null or length(p_idempotency_key)<16 or length(p_idempotency_key)>128
     or p_request_hash !~ '^[a-f0-9]{64}$' or p_amount is null or p_amount<=0 then
    raise exception 'Invalid verification reservation';
  end if;

  select (role='super_admin') into v_is_super_admin
  from public.profiles where id=p_user_id;
  v_is_super_admin := coalesce(v_is_super_admin,false);

  select * into v_service from public.services where id=p_service_id;
  if not found or round(v_service.price,2)<>round(p_amount,2) then
    raise exception 'Service price changed; refresh and try again';
  end if;
  v_service_allowed := case p_service_type
    when 'nin' then v_service.name in ('NIN Basic Verification','NIN Advanced Verification')
    when 'bvn' then v_service.name in ('BVN Basic Verification','BVN Advanced Verification','BVN Advanced Verification (V2)')
    when 'nin_retrieval' then v_service.name='NIN Retrieval'
    when 'bvn_retrieval' then v_service.name='BVN Retrieval'
    when 'nin_ipe' then v_service.name='NIN IPE Clearance'
    when 'nin_slip' then v_service.name in ('Regular NIN Slip (S701)','Standard NIN Slip (S702)','Premium NIN Slip (S703)','VNIN Slip (S704)')
    when 'bvn_slip' then v_service.name in ('BVN Plastic ID (S705)','BVN Standard Slip (S706)','BVN Premium Slip (S707)','BVN VIP Slip (S708)')
    else false end;
  if not v_service_allowed then raise exception 'Service does not match verification type'; end if;

  select * into v_wallet from public.wallet_accounts where user_id=p_user_id for update;
  if not found and not v_is_super_admin then raise exception 'Wallet account not found'; end if;

  select * into v_request from public.wallet_verification_requests
  where user_id=p_user_id and idempotency_key=p_idempotency_key for update;
  if found then
    if v_request.request_hash<>p_request_hash or v_request.service_id<>p_service_id
       or round(v_request.charged_amount,2)<>round(p_amount,2) then
      raise exception 'Idempotency key was reused with different request details';
    end if;
    return jsonb_build_object('request_id',v_request.id,'status',v_request.status,
      'charged_amount',v_request.charged_amount,'updated_at',v_request.updated_at,
      'existing',true,'safe_result',v_request.safe_result,'wallet_charged',v_request.wallet_charged);
  end if;

  if not v_is_super_admin then
    select coalesce(sum(case when direction='credit' then amount else -amount end),0)::numeric(12,2)
    into v_balance from public.wallet_ledger where user_id=p_user_id;
    if v_balance<p_amount then raise exception 'INSUFFICIENT_WALLET_BALANCE'; end if;
  end if;

  insert into public.wallet_verification_requests(
    user_id,service_id,service_type,idempotency_key,request_hash,charged_amount,status,wallet_charged
  ) values(p_user_id,p_service_id,p_service_type,p_idempotency_key,p_request_hash,p_amount,'processing',not v_is_super_admin)
  returning * into v_request;

  if not v_is_super_admin then
    insert into public.wallet_ledger(wallet_id,user_id,entry_type,direction,amount,reference,description,metadata)
    values(v_wallet.id,p_user_id,'verification_charge','debit',p_amount,
      'verification-charge:'||v_request.id::text,'Identity verification service charge',
      jsonb_build_object('service_type',p_service_type,'request_id',v_request.id,'provider','Arewa Smart'));
  end if;
  return jsonb_build_object('request_id',v_request.id,'status',v_request.status,
    'charged_amount',v_request.charged_amount,'existing',false,'safe_result','{}'::jsonb,
    'wallet_charged',v_request.wallet_charged);
end;
$function$;

create or replace function public.wallet_refund_verification(p_request_id uuid,p_failure_code text)
returns boolean language plpgsql security definer set search_path to ''
as $function$
declare v_request public.wallet_verification_requests%rowtype; v_wallet_id uuid;
begin
  if coalesce((select auth.jwt()->>'role'),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  select * into v_request from public.wallet_verification_requests where id=p_request_id for update;
  if not found then raise exception 'Verification request not found'; end if;
  if v_request.status='failed' then return true; end if;
  if v_request.status='succeeded' then raise exception 'Successful verification cannot be refunded'; end if;
  if v_request.status not in ('processing','unknown') then raise exception 'Verification request is not refundable'; end if;
  if v_request.wallet_charged then
    select id into v_wallet_id from public.wallet_accounts where user_id=v_request.user_id for update;
    if v_wallet_id is null then raise exception 'Wallet account not found'; end if;
    insert into public.wallet_ledger(wallet_id,user_id,entry_type,direction,amount,reference,description,metadata)
    values(v_wallet_id,v_request.user_id,'verification_refund','credit',v_request.charged_amount,
      'verification-refund:'||v_request.id::text,'Verification refund',
      jsonb_build_object('request_id',v_request.id,'failure_code',left(coalesce(p_failure_code,'provider_failed'),80)))
    on conflict(reference) do nothing;
  end if;
  update public.wallet_verification_requests set status='failed',
    failure_code=left(coalesce(p_failure_code,'provider_failed'),80),updated_at=now(),completed_at=now()
  where id=v_request.id;
  return true;
end;
$function$;

revoke all on function public.wallet_reserve_verification(uuid,uuid,text,text,text,numeric) from public,anon,authenticated;
revoke all on function public.wallet_refund_verification(uuid,text) from public,anon,authenticated;
grant execute on function public.wallet_reserve_verification(uuid,uuid,text,text,text,numeric) to service_role;
grant execute on function public.wallet_refund_verification(uuid,text) to service_role;
