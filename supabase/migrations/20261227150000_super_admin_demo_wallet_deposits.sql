create or replace function public.wallet_demo_deposit_super_admin(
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
  v_reference text;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  if not exists (
    select 1 from public.profiles
    where id = v_user_id and role = 'super_admin'
  ) then
    raise exception 'Only the Super Admin can make demo deposits' using errcode='42501';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > 5000000
     or p_amount <> round(p_amount, 2) then
    raise exception 'Enter a demo deposit between NGN 0.01 and NGN 5,000,000';
  end if;

  if p_reference is null or p_reference !~ '^EIS-DEMO-[a-f0-9-]{36}$' then
    raise exception 'Invalid demo deposit reference';
  end if;

  v_amount := round(p_amount, 2);
  v_reference := 'demo-deposit:' || p_reference;

  insert into public.wallet_accounts(user_id)
  values (v_user_id)
  on conflict (user_id) do nothing;

  select id into v_wallet_id
  from public.wallet_accounts
  where user_id = v_user_id
  for update;

  if v_wallet_id is null then
    raise exception 'Super Admin wallet could not be found';
  end if;

  if exists (select 1 from public.wallet_ledger where reference = v_reference) then
    raise exception 'This demo deposit has already been processed';
  end if;

  insert into public.wallet_ledger(
    wallet_id, user_id, entry_type, direction, amount, reference, description, metadata
  ) values (
    v_wallet_id, v_user_id, 'admin_adjustment', 'credit', v_amount, v_reference,
    'Super Admin demo wallet deposit',
    jsonb_build_object('source','admin_demo_deposit','real_payment',false,'created_by',v_user_id)
  );

  select coalesce(sum(case when direction='credit' then amount else -amount end),0)::numeric(12,2)
  into v_balance
  from public.wallet_ledger
  where user_id = v_user_id;

  return jsonb_build_object(
    'success', true,
    'credited_amount', v_amount,
    'balance', v_balance,
    'reference', p_reference,
    'real_payment', false
  );
end;
$function$;

revoke all on function public.wallet_demo_deposit_super_admin(numeric,text) from public;
revoke all on function public.wallet_demo_deposit_super_admin(numeric,text) from anon;
grant execute on function public.wallet_demo_deposit_super_admin(numeric,text) to authenticated;
