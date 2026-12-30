-- Prevent a new client idempotency key from charging the same customer again
-- while the same immutable service + HMAC request fingerprint is unresolved.
-- Keep retries available after a definitive failed/refunded request or a historical success later held for missing result persistence.
CREATE OR REPLACE FUNCTION public.wallet_reserve_verification(p_user_id uuid, p_service_id uuid, p_service_type text, p_idempotency_key text, p_request_hash text, p_amount numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_wallet public.wallet_accounts%rowtype;
  v_request public.wallet_verification_requests%rowtype;
  v_balance numeric(12,2);
  v_service public.services%rowtype;
  v_service_allowed boolean := false;
  v_is_super_admin boolean := false;
  v_charge_amount numeric(12,2);
begin
  if coalesce((select auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;

  if p_user_id is null or p_service_id is null or p_service_type is null
    or p_service_type not in (
      'nin','bvn','nin_retrieval','bvn_retrieval','nin_ipe',
      'nin_personalisation','nin_slip','bvn_slip','cac','tin','tin_corporate'
    )
    or p_idempotency_key is null or length(p_idempotency_key)<16 or length(p_idempotency_key)>128
    or p_request_hash is null or p_request_hash !~ '^[a-f0-9]{64}$'
    or p_amount is null or p_amount<=0 then
    raise exception 'Invalid verification reservation';
  end if;

  select (role='super_admin') into v_is_super_admin
  from public.profiles where id=p_user_id;
  v_is_super_admin := coalesce(v_is_super_admin,false);

  select * into v_service from public.services where id=p_service_id;
  if not found or round(v_service.price,2)<>round(p_amount,2) then
    raise exception 'Service price changed; refresh and try again';
  end if;

  -- Enforce Admin service switches at the database boundary.
  -- Preserve the existing Super Admin exception for controlled testing.
  if not v_service.is_enabled and not v_is_super_admin then
    raise exception 'SERVICE_DISABLED' using errcode='42501';
  end if;

  -- Resolve the verification contract by immutable services.id, never by the
  -- editable customer-facing services.name. Catalogue label changes therefore
  -- cannot break provider routing or wallet reservations.
  v_service_allowed := case p_service_type
    when 'nin' then p_service_id in (
      '865a1e1d-410c-4e6a-92f5-2b6cb2936bf5'::uuid,
      '5cb70873-9106-4f31-8c43-b8ae59bd7730'::uuid
    )
    when 'bvn' then p_service_id in (
      '31402b31-c780-41d0-8d6e-f7c7c596dcc7'::uuid,
      '42e4d905-ceef-4558-89ee-b52219f014a5'::uuid
    )
    when 'nin_retrieval' then p_service_id = '44b772c9-8d98-445b-a04f-1fc2608570db'::uuid
    when 'bvn_retrieval' then p_service_id = '9eab09bd-d4ac-4021-897d-9b32891fba9b'::uuid
    when 'nin_ipe' then p_service_id = '203fa5cb-e2cb-48c6-ac98-3f54f660d77e'::uuid
    when 'nin_personalisation' then p_service_id = '4af0ea4d-8832-401f-8ce5-892207e4c54f'::uuid
    when 'nin_slip' then p_service_id in (
      '195fa9f1-3e67-4f8c-875d-26087723e9b3'::uuid,
      '12abf8e3-c7c7-4793-a628-1e5072bb4218'::uuid,
      '3c351550-a268-4b52-9d35-bfc681cf8cd9'::uuid,
      '66b96fa6-b12f-4f83-a996-2ab24c0322e6'::uuid
    )
    when 'bvn_slip' then p_service_id in (
      '103d8f3f-c7f3-46a4-b6c9-605f230d497f'::uuid,
      '6af8f90d-b8aa-4129-ba31-b55bcf7b1fa0'::uuid,
      'fc48016f-acdd-416f-929b-17159355b1f7'::uuid,
      'f63a3ca3-0bed-4cf9-8fd3-e3486ec91655'::uuid
    )
    when 'cac' then p_service_id = 'c014a6f2-3612-40fd-86eb-b0ddf6dfe6c9'::uuid
    when 'tin' then p_service_id = 'aa06c2fd-eb8b-4b4a-81e3-4d8de8c90653'::uuid
    when 'tin_corporate' then p_service_id = '43c54975-3287-46a6-923b-8bd6813a946b'::uuid
    else false
  end;
  if not v_service_allowed then raise exception 'Service does not match verification type'; end if;

  -- Every account, including Super Admin, uses the same catalogue price
  -- shown on the customer dashboard. The private Super Admin price table
  -- is not part of verification charging.
  v_charge_amount := round(v_service.price,2);

  select * into v_wallet from public.wallet_accounts where user_id=p_user_id for update;
  if not found then raise exception 'Wallet account not found'; end if;

  select * into v_request from public.wallet_verification_requests
  where user_id=p_user_id and idempotency_key=p_idempotency_key for update;
  if found then
    if v_request.request_hash<>p_request_hash or v_request.service_id<>p_service_id
      or round(v_request.charged_amount,2)<>v_charge_amount then
      raise exception 'Idempotency key was reused with different request details';
    end if;
    return jsonb_build_object(
      'request_id',v_request.id,'idempotency_key',v_request.idempotency_key,'status',v_request.status,
      'charged_amount',v_request.charged_amount,'updated_at',v_request.updated_at,
      'existing',true,'safe_result',v_request.safe_result,
      'wallet_charged',v_request.wallet_charged
    );
  end if;

  -- A fresh client idempotency key must not create another paid provider
  -- request while the same user/service/input is already unresolved.
  -- The wallet row is already locked above, serializing concurrent submissions
  -- from the same customer before this lookup and the eventual debit.
  select candidate.* into v_request
  from public.wallet_verification_requests candidate
  where candidate.user_id=p_user_id
    and candidate.service_id=p_service_id
    and candidate.request_hash=p_request_hash
    and candidate.status in ('processing','unknown')
    -- Historical successful requests may be moved to unknown only because
    -- EIS did not persist the old result/PDF. Their event history proves that
    -- the provider request completed, so they must not block a fresh request.
    and not exists (
      select 1
      from public.wallet_verification_request_events evidence
      where evidence.request_id=candidate.id
        and evidence.old_status='succeeded'
        and evidence.new_status='unknown'
    )
  order by candidate.created_at desc
  limit 1
  for update;

  if found then
    return jsonb_build_object(
      'request_id',v_request.id,'idempotency_key',v_request.idempotency_key,'status',v_request.status,
      'charged_amount',v_request.charged_amount,'updated_at',v_request.updated_at,
      'existing',true,'safe_result',v_request.safe_result,
      'wallet_charged',v_request.wallet_charged,
      'duplicate_blocked',true
    );
  end if;

  select coalesce(sum(case when direction='credit' then amount else -amount end),0)::numeric(12,2)
    into v_balance
  from public.wallet_ledger where user_id=p_user_id;

  if v_balance<v_charge_amount then
    raise exception 'INSUFFICIENT_WALLET_BALANCE';
  end if;

  insert into public.wallet_verification_requests(
    user_id,service_id,service_type,idempotency_key,request_hash,charged_amount,status,wallet_charged
  ) values(
    p_user_id,p_service_id,p_service_type,p_idempotency_key,p_request_hash,
    v_charge_amount,'processing',true
  ) returning * into v_request;

  insert into public.wallet_ledger(
    wallet_id,user_id,entry_type,direction,amount,reference,description,metadata
  ) values(
    v_wallet.id,p_user_id,'verification_charge','debit',v_charge_amount,
    'verification-charge:'||v_request.id::text,
    'Identity verification service charge',
    jsonb_build_object(
      'service_type',p_service_type,
      'request_id',v_request.id,
      'service_name',v_service.name,
      'charge_mode','service_catalogue_price'
    )
  );

  return jsonb_build_object(
    'request_id',v_request.id,'idempotency_key',v_request.idempotency_key,'status',v_request.status,
    'charged_amount',v_request.charged_amount,'existing',false,
    'safe_result','{}'::jsonb,'wallet_charged',v_request.wallet_charged
  );
end;
$function$
