-- Arewa Smart provider-cost accounting for the isolated EIS wallet draft.
-- Draft only: do NOT apply to the live Supabase project until reviewed and tested.

alter table public.wallet_verification_requests
  add column if not exists provider_name text,
  add column if not exists provider_cost numeric(12,2),
  add column if not exists gross_margin numeric(12,2),
  add column if not exists provider_transaction_ref text;

alter table public.wallet_verification_requests
  drop constraint if exists wallet_verification_provider_cost_nonnegative;

alter table public.wallet_verification_requests
  add constraint wallet_verification_provider_cost_nonnegative
  check (provider_cost is null or provider_cost >= 0);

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
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_provider_cost is null or p_provider_cost < 0
     or p_safe_result is null or jsonb_typeof(p_safe_result) <> 'object' then
    raise exception 'Invalid provider settlement';
  end if;


  select * into v_request
  from public.wallet_verification_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Verification request not found';
  end if;

  -- Defence in depth: never record a negative gross margin. If the provider
  -- has already charged more than the customer was charged, the caller must
  -- leave the request unknown for manual reconciliation.
  if p_provider_cost > v_request.charged_amount then
    raise exception 'Provider cost exceeds customer charge; manual reconciliation required';
  end if;

  if v_request.status = 'succeeded' then
    return true;
  end if;

  if v_request.status not in ('processing','unknown') then
    raise exception 'Verification request is not completable';
  end if;

  update public.wallet_verification_requests
  set status = 'succeeded',
      provider_name = 'Arewa Smart',
      provider_cost = round(p_provider_cost, 2),
      gross_margin = round(charged_amount - p_provider_cost, 2),
      provider_transaction_ref = nullif(left(coalesce(p_provider_reference,''),160),''),
      provider_reference = nullif(left(coalesce(p_provider_reference,''),160),''),
      safe_result = p_safe_result,
      updated_at = now(),
      completed_at = now()
  where id = p_request_id;

  return true;
end;
$$;

revoke all on function public.wallet_complete_arewasmart_verification(uuid,text,numeric,jsonb)
  from public, anon, authenticated;
grant execute on function public.wallet_complete_arewasmart_verification(uuid,text,numeric,jsonb)
  to service_role;
