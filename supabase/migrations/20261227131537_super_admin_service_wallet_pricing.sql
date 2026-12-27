begin;

create table if not exists public.super_admin_service_prices (
  service_id uuid primary key references public.services(id) on delete cascade,
  service_type text not null check (service_type in (
    'nin','bvn','nin_retrieval','bvn_retrieval','nin_ipe','nin_personalisation',
    'nin_slip','bvn_slip','cac','tin','tin_corporate'
  )),
  charge_amount numeric(12,2) check (charge_amount is null or charge_amount between 0.01 and 5000000),
  is_enabled boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.super_admin_service_prices enable row level security;
revoke all on table public.super_admin_service_prices from anon, authenticated;
grant select, insert, update on table public.super_admin_service_prices to authenticated;
grant all on table public.super_admin_service_prices to service_role;

drop policy if exists "Super Admins can view their service charges" on public.super_admin_service_prices;
create policy "Super Admins can view their service charges"
on public.super_admin_service_prices for select to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = (select auth.uid()) and p.role = 'super_admin'
));

drop policy if exists "Super Admins can create their service charges" on public.super_admin_service_prices;
create policy "Super Admins can create their service charges"
on public.super_admin_service_prices for insert to authenticated
with check (
  updated_by = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'super_admin'
  )
);

drop policy if exists "Super Admins can update their service charges" on public.super_admin_service_prices;
create policy "Super Admins can update their service charges"
on public.super_admin_service_prices for update to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = (select auth.uid()) and p.role = 'super_admin'
))
with check (
  updated_by = (select auth.uid())
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'super_admin'
  )
);

insert into public.super_admin_service_prices (service_id, service_type, charge_amount, is_enabled)
select s.id,
  case s.name
    when 'NIN Basic Verification' then 'nin'
    when 'NIN Advanced Verification' then 'nin'
    when 'BVN Basic Verification' then 'bvn'
    when 'BVN Advanced Verification' then 'bvn'
    when 'BVN Advanced Verification (V2)' then 'bvn'
    when 'NIN Retrieval' then 'nin_retrieval'
    when 'BVN Retrieval' then 'bvn_retrieval'
    when 'NIN IPE Clearance' then 'nin_ipe'
    when 'NIN Personalisation' then 'nin_personalisation'
    when 'Regular NIN Slip (S701)' then 'nin_slip'
    when 'Standard NIN Slip (S702)' then 'nin_slip'
    when 'Premium NIN Slip (S703)' then 'nin_slip'
    when 'VNIN Slip (S704)' then 'nin_slip'
    when 'BVN Plastic ID (S705)' then 'bvn_slip'
    when 'BVN Standard Slip (S706)' then 'bvn_slip'
    when 'BVN Premium Slip (S707)' then 'bvn_slip'
    when 'BVN VIP Slip (S708)' then 'bvn_slip'
    when 'CAC Corporate Verification' then 'cac'
    when 'TIN Individual Verification' then 'tin'
    when 'TIN Corporate Verification' then 'tin_corporate'
  end,
  null,
  false
from public.services s
where s.name in (
  'NIN Basic Verification','NIN Advanced Verification',
  'BVN Basic Verification','BVN Advanced Verification','BVN Advanced Verification (V2)',
  'NIN Retrieval','BVN Retrieval','NIN IPE Clearance','NIN Personalisation',
  'Regular NIN Slip (S701)','Standard NIN Slip (S702)','Premium NIN Slip (S703)','VNIN Slip (S704)',
  'BVN Plastic ID (S705)','BVN Standard Slip (S706)','BVN Premium Slip (S707)','BVN VIP Slip (S708)',
  'CAC Corporate Verification','TIN Individual Verification','TIN Corporate Verification'
)
on conflict (service_id) do nothing;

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
  v_charge_amount numeric(12,2);
  v_price_enabled boolean := false;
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

  v_service_allowed := case p_service_type
    when 'nin' then v_service.name in ('NIN Basic Verification','NIN Advanced Verification')
    when 'bvn' then v_service.name in ('BVN Basic Verification','BVN Advanced Verification','BVN Advanced Verification (V2)')
    when 'nin_retrieval' then v_service.name='NIN Retrieval'
    when 'bvn_retrieval' then v_service.name='BVN Retrieval'
    when 'nin_ipe' then v_service.name='NIN IPE Clearance'
    when 'nin_personalisation' then v_service.name='NIN Personalisation'
    when 'nin_slip' then v_service.name in ('Regular NIN Slip (S701)','Standard NIN Slip (S702)','Premium NIN Slip (S703)','VNIN Slip (S704)')
    when 'bvn_slip' then v_service.name in ('BVN Plastic ID (S705)','BVN Standard Slip (S706)','BVN Premium Slip (S707)','BVN VIP Slip (S708)')
    when 'cac' then v_service.name='CAC Corporate Verification'
    when 'tin' then v_service.name='TIN Individual Verification'
    when 'tin_corporate' then v_service.name='TIN Corporate Verification'
    else false
  end;
  if not v_service_allowed then raise exception 'Service does not match verification type'; end if;

  v_charge_amount := round(p_amount,2);
  if v_is_super_admin then
    select charge_amount, is_enabled
      into v_charge_amount, v_price_enabled
    from public.super_admin_service_prices
    where service_id=p_service_id and service_type=p_service_type
    for share;

    if not found or not v_price_enabled or v_charge_amount is null or v_charge_amount<=0 then
      raise exception 'SUPER_ADMIN_SERVICE_PRICE_NOT_CONFIGURED';
    end if;
    v_charge_amount := round(v_charge_amount,2);
  end if;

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
      'request_id',v_request.id,'status',v_request.status,
      'charged_amount',v_request.charged_amount,'updated_at',v_request.updated_at,
      'existing',true,'safe_result',v_request.safe_result,
      'wallet_charged',v_request.wallet_charged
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
    case when v_is_super_admin then 'Super Admin verification service charge' else 'Identity verification service charge' end,
    jsonb_build_object(
      'service_type',p_service_type,
      'request_id',v_request.id,
      'service_name',v_service.name,
      'charge_mode',case when v_is_super_admin then 'super_admin_configured' else 'customer_service_price' end
    )
  );

  return jsonb_build_object(
    'request_id',v_request.id,'status',v_request.status,
    'charged_amount',v_request.charged_amount,'existing',false,
    'safe_result','{}'::jsonb,'wallet_charged',v_request.wallet_charged
  );
end;
$function$;

create or replace function public.wallet_complete_arewasmart_verification(
  p_request_id uuid, p_provider_reference text, p_provider_cost numeric, p_safe_result jsonb
) returns boolean
language plpgsql security definer set search_path to ''
as $function$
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
  if v_is_async and (
    v_request.result_data_path is null
    or coalesce(p_safe_result->>'result_saved','false') <> 'true'
  ) then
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
$function$;

revoke all on function public.wallet_reserve_verification(uuid,uuid,text,text,text,numeric) from public,anon,authenticated;
grant execute on function public.wallet_reserve_verification(uuid,uuid,text,text,text,numeric) to service_role;
revoke all on function public.wallet_complete_arewasmart_verification(uuid,text,numeric,jsonb) from public,anon,authenticated;
grant execute on function public.wallet_complete_arewasmart_verification(uuid,text,numeric,jsonb) to service_role;

commit;
