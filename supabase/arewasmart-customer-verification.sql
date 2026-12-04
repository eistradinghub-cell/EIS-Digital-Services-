-- EIS Arewa Smart verification: atomic wallet accounting and the four approved services.
-- Customer retail prices are fixed by EIS: NIN Basic 100, NIN Advanced 150,
-- BVN Basic 100, BVN Advanced 150. Provider costs are checked at request time.

begin;

-- Keep existing BVN service rows and their identifiers; add the two NIN rows.
update public.services set price = 100
where name = 'BVN Basic Verification';

update public.services set price = 150
where name = 'BVN Advanced Verification (V2)';

insert into public.services (name, price, form_schema, form_schema_version)
values
  ('NIN Basic Verification', 100, '[]'::jsonb, 1),
  ('NIN Advanced Verification', 150, '[]'::jsonb, 1)
on conflict (name) do update
set price = excluded.price;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.wallet_verification_requests'::regclass
      and conname = 'wallet_verification_provider_cost_nonnegative'
  ) then
    alter table public.wallet_verification_requests
      add constraint wallet_verification_provider_cost_nonnegative
      check (provider_cost is null or provider_cost >= 0);
  end if;
end
$$;

create or replace function public.wallet_reserve_verification(
  p_user_id uuid,
  p_service_id uuid,
  p_service_type text,
  p_idempotency_key text,
  p_request_hash text,
  p_amount numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet public.wallet_accounts%rowtype;
  v_request public.wallet_verification_requests%rowtype;
  v_balance numeric(12,2);
  v_service public.services%rowtype;
begin
  if coalesce((select auth.jwt()->>'role'), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_service_id is null
     or p_service_type not in ('nin','bvn')
     or p_idempotency_key is null
     or length(p_idempotency_key) < 16 or length(p_idempotency_key) > 128
     or p_request_hash !~ '^[a-f0-9]{64}$'
     or p_amount is null or p_amount <= 0 then
    raise exception 'Invalid verification reservation';
  end if;

  select * into v_service
  from public.services
  where id = p_service_id;
  if not found or round(v_service.price,2) <> round(p_amount,2) then
    raise exception 'Service price changed; refresh and try again';
  end if;
  if (p_service_type = 'nin' and v_service.name not in ('NIN Basic Verification','NIN Advanced Verification'))
     or (p_service_type = 'bvn' and v_service.name not in ('BVN Basic Verification','BVN Advanced Verification (V2)')) then
    raise exception 'Service does not match verification type';
  end if;

  select * into v_wallet
  from public.wallet_accounts
  where user_id = p_user_id
  for update;
  if not found then
    raise exception 'Wallet account not found';
  end if;

  select * into v_request
  from public.wallet_verification_requests
  where user_id = p_user_id and idempotency_key = p_idempotency_key
  for update;

  if found then
    if v_request.request_hash <> p_request_hash
       or v_request.service_id <> p_service_id
       or round(v_request.charged_amount,2) <> round(p_amount,2) then
      raise exception 'Idempotency key was reused with different request details';
    end if;
    return jsonb_build_object(
      'request_id', v_request.id,
      'status', v_request.status,
      'charged_amount', v_request.charged_amount,
      'updated_at', v_request.updated_at,
      'existing', true,
      'safe_result', v_request.safe_result
    );
  end if;

  select coalesce(sum(
    case when direction = 'credit' then amount else -amount end
  ),0)::numeric(12,2)
  into v_balance
  from public.wallet_ledger
  where user_id = p_user_id;

  if v_balance < p_amount then
    raise exception 'INSUFFICIENT_WALLET_BALANCE';
  end if;

  insert into public.wallet_verification_requests(
    user_id, service_id, service_type, idempotency_key, request_hash, charged_amount, status
  ) values (
    p_user_id, p_service_id, p_service_type, p_idempotency_key, p_request_hash, p_amount, 'processing'
  ) returning * into v_request;

  insert into public.wallet_ledger(
    wallet_id, user_id, entry_type, direction, amount, reference, description, metadata
  ) values (
    v_wallet.id, p_user_id, 'verification_charge', 'debit', p_amount,
    'verification-charge:' || v_request.id::text,
    'Identity verification charge',
    jsonb_build_object('service_type', p_service_type, 'request_id', v_request.id, 'provider', 'Arewa Smart')
  );

  return jsonb_build_object(
    'request_id', v_request.id,
    'status', v_request.status,
    'charged_amount', v_request.charged_amount,
    'existing', false,
    'safe_result', '{}'::jsonb
  );
end;
$$;

create or replace function public.wallet_mark_verification_unknown(p_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce((select auth.jwt()->>'role'), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  update public.wallet_verification_requests
  set status = 'unknown', updated_at = now()
  where id = p_request_id and status = 'processing';
  if found then return true; end if;
  return exists (
    select 1 from public.wallet_verification_requests
    where id = p_request_id and status = 'unknown'
  );
end;
$$;

create or replace function public.wallet_refund_verification(
  p_request_id uuid,
  p_failure_code text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.wallet_verification_requests%rowtype;
  v_user_id uuid;
  v_wallet_id uuid;
begin
  if coalesce((select auth.jwt()->>'role'), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  select user_id into v_user_id
  from public.wallet_verification_requests
  where id = p_request_id;
  if v_user_id is null then raise exception 'Verification request not found'; end if;

  select id into v_wallet_id
  from public.wallet_accounts
  where user_id = v_user_id
  for update;
  if v_wallet_id is null then raise exception 'Wallet account not found'; end if;

  select * into v_request
  from public.wallet_verification_requests
  where id = p_request_id
  for update;
  if not found then raise exception 'Verification request not found'; end if;
  if v_request.status = 'failed' then return true; end if;
  if v_request.status = 'succeeded' then
    raise exception 'Successful verification cannot be refunded';
  end if;
  if v_request.status not in ('processing','unknown') then
    raise exception 'Verification request is not refundable';
  end if;

  insert into public.wallet_ledger(
    wallet_id, user_id, entry_type, direction, amount, reference, description, metadata
  ) values (
    v_wallet_id, v_request.user_id, 'verification_refund', 'credit', v_request.charged_amount,
    'verification-refund:' || v_request.id::text,
    'Verification refund',
    jsonb_build_object('request_id', v_request.id, 'failure_code', left(coalesce(p_failure_code,'provider_failed'),80))
  )
  on conflict (reference) do nothing;

  update public.wallet_verification_requests
  set status = 'failed',
      failure_code = left(coalesce(p_failure_code,'provider_failed'),80),
      updated_at = now(),
      completed_at = now()
  where id = v_request.id;

  return true;
end;
$$;

create or replace function public.wallet_complete_arewasmart_verification(
  p_request_id uuid,
  p_provider_reference text,
  p_provider_cost numeric,
  p_safe_result jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.wallet_verification_requests%rowtype;
  v_user_id uuid;
  v_wallet_id uuid;
begin
  if coalesce((select auth.jwt()->>'role'), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_provider_cost is null or p_provider_cost < 0
     or p_safe_result is null or jsonb_typeof(p_safe_result) <> 'object' then
    raise exception 'Invalid provider settlement';
  end if;

  select user_id into v_user_id
  from public.wallet_verification_requests
  where id = p_request_id;
  if v_user_id is null then raise exception 'Verification request not found'; end if;

  select id into v_wallet_id
  from public.wallet_accounts
  where user_id = v_user_id
  for update;
  if v_wallet_id is null then raise exception 'Wallet account not found'; end if;

  select * into v_request
  from public.wallet_verification_requests
  where id = p_request_id
  for update;
  if not found then raise exception 'Verification request not found'; end if;
  if p_provider_cost > v_request.charged_amount then
    raise exception 'Provider cost exceeds customer charge; manual reconciliation required';
  end if;
  if v_request.status = 'succeeded' then return true; end if;
  if v_request.status not in ('processing','unknown') then
    raise exception 'Verification request is not completable';
  end if;

  update public.wallet_verification_requests
  set status = 'succeeded',
      provider_name = 'Arewa Smart',
      provider_cost = round(p_provider_cost,2),
      gross_margin = round(charged_amount - p_provider_cost,2),
      provider_transaction_ref = nullif(left(coalesce(p_provider_reference,''),160),''),
      provider_reference = nullif(left(coalesce(p_provider_reference,''),160),''),
      safe_result = p_safe_result,
      failure_code = null,
      updated_at = now(),
      completed_at = now()
  where id = p_request_id;

  return true;
end;
$$;

revoke all on function public.wallet_reserve_verification(uuid,uuid,text,text,text,numeric) from public, anon, authenticated;
revoke all on function public.wallet_mark_verification_unknown(uuid) from public, anon, authenticated;
revoke all on function public.wallet_refund_verification(uuid,text) from public, anon, authenticated;
revoke all on function public.wallet_complete_arewasmart_verification(uuid,text,numeric,jsonb) from public, anon, authenticated;

grant execute on function public.wallet_reserve_verification(uuid,uuid,text,text,text,numeric) to service_role;
grant execute on function public.wallet_mark_verification_unknown(uuid) to service_role;
grant execute on function public.wallet_refund_verification(uuid,text) to service_role;
grant execute on function public.wallet_complete_arewasmart_verification(uuid,text,numeric,jsonb) to service_role;

commit;
