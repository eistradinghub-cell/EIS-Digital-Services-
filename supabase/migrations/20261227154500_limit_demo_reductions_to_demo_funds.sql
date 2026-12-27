create or replace function public.wallet_demo_balance_super_admin()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_deposits numeric(12,2);
  v_reductions numeric(12,2);
  v_service_charges numeric(12,2);
  v_available numeric(12,2);
begin
  if v_user_id is null or not exists (
    select 1 from public.profiles
    where id = v_user_id and role = 'super_admin'
  ) then
    raise exception 'Only the Super Admin can view demo wallet funds' using errcode='42501';
  end if;

  select coalesce(sum(amount),0)::numeric(12,2) into v_deposits
  from public.wallet_ledger
  where user_id=v_user_id and direction='credit'
    and metadata->>'source'='admin_demo_deposit';

  select coalesce(sum(amount),0)::numeric(12,2) into v_reductions
  from public.wallet_ledger
  where user_id=v_user_id and direction='debit'
    and metadata->>'source'='admin_demo_reduction';

  select coalesce(sum(amount),0)::numeric(12,2) into v_service_charges
  from public.wallet_ledger
  where user_id=v_user_id and direction='debit'
    and metadata->>'charge_mode'='super_admin_configured';

  v_available := greatest(0, v_deposits-v_reductions-v_service_charges);
  return jsonb_build_object(
    'success',true,
    'demo_deposited',v_deposits,
    'demo_reduced',v_reductions,
    'service_charges',v_service_charges,
    'available_demo_balance',v_available,
    'real_payment',false
  );
end;
$function$;

revoke all on function public.wallet_demo_balance_super_admin() from public;
revoke all on function public.wallet_demo_balance_super_admin() from anon;
grant execute on function public.wallet_demo_balance_super_admin() to authenticated;

create or replace function public.wallet_demo_reduce_super_admin(
  p_amount numeric,
  p_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_wallet_id uuid;
  v_amount numeric(12,2);
  v_balance numeric(12,2);
  v_demo_balance numeric(12,2);
  v_reference text;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = v_user_id and role = 'super_admin'
  ) then
    raise exception 'Only the Super Admin can reduce this demo wallet' using errcode='42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 5000000
     or p_amount <> round(p_amount, 2) then
    raise exception 'Enter a valid amount between NGN 0.01 and NGN 5,000,000';
  end if;
  if p_reference is null or p_reference !~ '^EIS-DEMO-REDUCE-[a-f0-9-]{36}$' then
    raise exception 'Invalid demo wallet adjustment reference';
  end if;

  v_amount := round(p_amount, 2);
  v_reference := 'demo-reduction:' || p_reference;

  select id into v_wallet_id
  from public.wallet_accounts
  where user_id = v_user_id
  for update;
  if v_wallet_id is null then
    raise exception 'Super Admin wallet could not be found';
  end if;

  if exists (select 1 from public.wallet_ledger where reference = v_reference) then
    raise exception 'This demo wallet reduction has already been processed';
  end if;

  select coalesce(sum(amount),0)::numeric(12,2) into v_demo_balance
  from public.wallet_ledger
  where user_id=v_user_id and direction='credit'
    and metadata->>'source'='admin_demo_deposit';

  v_demo_balance := v_demo_balance - (
    select coalesce(sum(amount),0)::numeric(12,2)
    from public.wallet_ledger
    where user_id=v_user_id and direction='debit'
      and (metadata->>'source'='admin_demo_reduction'
        or metadata->>'charge_mode'='super_admin_configured')
  );

  v_demo_balance := greatest(0,v_demo_balance);
  if v_amount > v_demo_balance then
    raise exception 'Insufficient demo balance. Available demo balance is NGN %', v_demo_balance;
  end if;

  select coalesce(sum(case when direction='credit' then amount else -amount end),0)::numeric(12,2)
  into v_balance
  from public.wallet_ledger
  where user_id = v_user_id;

  if v_amount > v_balance then
    raise exception 'Insufficient total wallet balance';
  end if;

  insert into public.wallet_ledger(
    wallet_id, user_id, entry_type, direction, amount, reference, description, metadata
  ) values (
    v_wallet_id, v_user_id, 'admin_adjustment', 'debit', v_amount, v_reference,
    'Super Admin demo wallet balance reduction',
    jsonb_build_object('source','admin_demo_reduction','real_payment',false,'created_by',v_user_id)
  );

  v_balance := v_balance - v_amount;
  v_demo_balance := v_demo_balance - v_amount;
  return jsonb_build_object(
    'success', true,
    'reduced_amount', v_amount,
    'balance', v_balance,
    'available_demo_balance', v_demo_balance,
    'reference', p_reference,
    'real_payment', false
  );
end;
$function$;