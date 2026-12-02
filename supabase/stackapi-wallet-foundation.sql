-- EIS Digital Services: isolated wallet foundation for StackAPI verification.
-- Review and apply only after the application code and payment flow are approved.
-- This migration is intentionally NOT executed against the live Supabase project.

create table if not exists public.wallet_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete restrict,
  currency text not null default 'NGN' check (currency = 'NGN'),
  created_at timestamptz not null default now()
);

create table if not exists public.wallet_topups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  reference text not null unique,
  amount numeric(12,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','successful','failed')),
  customer_email text not null,
  provider_transaction_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz
);

create table if not exists public.wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  wallet_id uuid not null references public.wallet_accounts(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  entry_type text not null check (entry_type in ('topup','verification_charge','verification_refund','admin_adjustment')),
  direction text not null check (direction in ('credit','debit')),
  amount numeric(12,2) not null check (amount > 0),
  reference text not null unique,
  description text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists wallet_ledger_user_created_idx
  on public.wallet_ledger(user_id, created_at desc);
create index if not exists wallet_topups_user_created_idx
  on public.wallet_topups(user_id, created_at desc);

create table if not exists public.wallet_verification_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  service_id uuid not null references public.services(id) on delete restrict,
  service_type text not null check (service_type in ('nin','bvn')),
  idempotency_key text not null,
  request_hash text not null,
  charged_amount numeric(12,2) not null check (charged_amount > 0),
  status text not null default 'processing'
    check (status in ('processing','succeeded','failed','unknown')),
  provider_reference text,
  safe_result jsonb not null default '{}'::jsonb,
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  unique(user_id, idempotency_key)
);

create index if not exists wallet_verification_user_created_idx
  on public.wallet_verification_requests(user_id, created_at desc);

alter table public.wallet_accounts enable row level security;
alter table public.wallet_topups enable row level security;
alter table public.wallet_ledger enable row level security;
alter table public.wallet_verification_requests enable row level security;

drop policy if exists "Customers can view own wallet account" on public.wallet_accounts;
create policy "Customers can view own wallet account"
  on public.wallet_accounts for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Customers can view own wallet topups" on public.wallet_topups;
create policy "Customers can view own wallet topups"
  on public.wallet_topups for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Customers can view own wallet ledger" on public.wallet_ledger;
create policy "Customers can view own wallet ledger"
  on public.wallet_ledger for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Customers can view own verification requests" on public.wallet_verification_requests;
create policy "Customers can view own verification requests"
  on public.wallet_verification_requests for select to authenticated
  using (user_id = (select auth.uid()));

-- No direct client writes to financial tables.
revoke insert, update, delete on public.wallet_accounts from anon, authenticated;
revoke insert, update, delete on public.wallet_topups from anon, authenticated;
revoke insert, update, delete on public.wallet_ledger from anon, authenticated;
revoke insert, update, delete on public.wallet_verification_requests from anon, authenticated;
grant select on public.wallet_accounts, public.wallet_topups, public.wallet_ledger,
  public.wallet_verification_requests to authenticated;

create or replace function public.wallet_create_account_after_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.wallet_accounts(user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists wallet_create_account_after_signup on auth.users;
create trigger wallet_create_account_after_signup
  after insert on auth.users
  for each row execute function public.wallet_create_account_after_signup();

-- Trigger-only helper: prevent direct RPC execution by API roles.
revoke all on function public.wallet_create_account_after_signup() from public, anon, authenticated;

-- Backfill existing customers safely.
insert into public.wallet_accounts(user_id)
select id from auth.users
on conflict (user_id) do nothing;

create or replace function public.wallet_get_my_balance()
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(
    case when l.direction = 'credit' then l.amount else -l.amount end
  ), 0)::numeric(12,2)
  from public.wallet_ledger l
  where l.user_id = (select auth.uid());
$$;

revoke all on function public.wallet_get_my_balance() from public, anon;
grant execute on function public.wallet_get_my_balance() to authenticated;

create or replace function public.wallet_mark_topup_paid(
  p_reference text,
  p_amount numeric,
  p_provider_transaction_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_topup public.wallet_topups%rowtype;
  v_wallet_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  select * into v_topup
  from public.wallet_topups
  where reference = p_reference
  for update;

  if not found then
    raise exception 'Wallet top-up not found';
  end if;

  if round(v_topup.amount, 2) <> round(p_amount, 2) then
    raise exception 'Wallet top-up amount mismatch';
  end if;

  if v_topup.status = 'successful' then
    return true;
  end if;

  if v_topup.status <> 'pending' then
    raise exception 'Wallet top-up is not pending';
  end if;

  select id into v_wallet_id
  from public.wallet_accounts
  where user_id = v_topup.user_id
  for update;

  if v_wallet_id is null then
    raise exception 'Wallet account not found';
  end if;

  update public.wallet_topups
  set status = 'successful',
      provider_transaction_id = p_provider_transaction_id,
      updated_at = now(),
      paid_at = now()
  where id = v_topup.id and status = 'pending';

  insert into public.wallet_ledger(
    wallet_id, user_id, entry_type, direction, amount, reference, description, metadata
  ) values (
    v_wallet_id, v_topup.user_id, 'topup', 'credit', v_topup.amount,
    'topup:' || v_topup.reference, 'Wallet top-up', jsonb_build_object('provider','paystack')
  )
  on conflict (reference) do nothing;

  return true;
end;
$$;

revoke all on function public.wallet_mark_topup_paid(text,numeric,text) from public, anon, authenticated;
grant execute on function public.wallet_mark_topup_paid(text,numeric,text) to service_role;

-- Prevent accidental ledger history changes even from normal authenticated roles.
create or replace function public.wallet_ledger_reject_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Wallet ledger entries are immutable';
end;
$$;

drop trigger if exists wallet_ledger_immutable on public.wallet_ledger;
create trigger wallet_ledger_immutable
  before update or delete on public.wallet_ledger
  for each row execute function public.wallet_ledger_reject_mutation();

revoke all on function public.wallet_ledger_reject_mutation() from public, anon, authenticated;
