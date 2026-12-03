begin;
alter table public.wallet_ledger drop constraint if exists wallet_ledger_entry_type_check;
alter table public.wallet_ledger add constraint wallet_ledger_entry_type_check
check (entry_type in ('topup','verification_charge','verification_refund','admin_adjustment','withdrawal','withdrawal_refund'));

create table if not exists public.wallet_beneficiaries (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete restrict,
 bank_code text not null,
 bank_name text not null,
 account_name text not null,
 account_number_last4 char(4) not null,
 recipient_code text not null unique,
 is_active boolean not null default true,
 created_at timestamptz not null default now()
);
create index if not exists wallet_beneficiaries_user_created_idx on public.wallet_beneficiaries(user_id,created_at desc);

create table if not exists public.wallet_withdrawals (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete restrict,
 beneficiary_id uuid not null references public.wallet_beneficiaries(id) on delete restrict,
 amount numeric(12,2) not null check (amount > 0),
 reference text not null unique,
 idempotency_key text not null,
 request_hash text not null,
 status text not null default 'processing' check (status in ('processing','pending','otp_required','unknown','successful','failed','reversed')),
 provider_transfer_code text,
 provider_session_id text,
 error_message text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 completed_at timestamptz,
 unique(user_id,idempotency_key)
);
create index if not exists wallet_withdrawals_user_created_idx on public.wallet_withdrawals(user_id,created_at desc);
create index if not exists wallet_withdrawals_status_created_idx on public.wallet_withdrawals(status,created_at);

alter table public.wallet_beneficiaries enable row level security;
alter table public.wallet_withdrawals enable row level security;
drop policy if exists "Customers can view own wallet beneficiaries" on public.wallet_beneficiaries;
create policy "Customers can view own wallet beneficiaries" on public.wallet_beneficiaries for select to authenticated using (user_id=(select auth.uid()));
drop policy if exists "Customers can view own wallet withdrawals" on public.wallet_withdrawals;
create policy "Customers can view own wallet withdrawals" on public.wallet_withdrawals for select to authenticated using (user_id=(select auth.uid()));
revoke all on public.wallet_beneficiaries,public.wallet_withdrawals from anon,authenticated;
grant select on public.wallet_beneficiaries,public.wallet_withdrawals to authenticated;
grant all on public.wallet_beneficiaries,public.wallet_withdrawals to service_role;

create or replace function public.wallet_request_withdrawal(
 p_user_id uuid,p_beneficiary_id uuid,p_amount numeric,p_reference text,p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_wallet_id uuid; v_beneficiary public.wallet_beneficiaries%rowtype;
 v_existing public.wallet_withdrawals%rowtype; v_withdrawal public.wallet_withdrawals%rowtype;
 v_balance numeric(12,2);
begin
 if coalesce((select auth.jwt()->>'role'),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
 if p_user_id is null or p_beneficiary_id is null or p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) then raise exception 'Invalid withdrawal details'; end if;
 if p_reference !~ '^EISWD-[a-f0-9]{32}$' or p_idempotency_key !~ '^[a-f0-9-]{36}$' or length(coalesce(p_request_hash,''))<>64 then raise exception 'Invalid withdrawal reference'; end if;
 insert into public.wallet_accounts(user_id) values(p_user_id) on conflict(user_id) do nothing;
 select id into v_wallet_id from public.wallet_accounts where user_id=p_user_id for update;
 if v_wallet_id is null then raise exception 'Wallet account not found'; end if;
 select * into v_existing from public.wallet_withdrawals where user_id=p_user_id and idempotency_key=p_idempotency_key;
 if found then
  if v_existing.request_hash<>p_request_hash then raise exception 'Idempotency key was already used for another request'; end if;
  return to_jsonb(v_existing);
 end if;
 select * into v_beneficiary from public.wallet_beneficiaries where id=p_beneficiary_id and user_id=p_user_id and is_active=true;
 if not found then raise exception 'Bank beneficiary not found'; end if;
 select coalesce(sum(case when direction='credit' then amount else -amount end),0) into v_balance from public.wallet_ledger where user_id=p_user_id;
 if v_balance<p_amount then raise exception 'Insufficient wallet balance'; end if;
 insert into public.wallet_withdrawals(user_id,beneficiary_id,amount,reference,idempotency_key,request_hash,status)
 values(p_user_id,p_beneficiary_id,round(p_amount,2),p_reference,p_idempotency_key,p_request_hash,'processing') returning * into v_withdrawal;
 insert into public.wallet_ledger(wallet_id,user_id,entry_type,direction,amount,reference,description,metadata)
 values(v_wallet_id,p_user_id,'withdrawal','debit',round(p_amount,2),'withdrawal:'||p_reference,
  'Bank withdrawal to '||v_beneficiary.bank_name||' ••••'||v_beneficiary.account_number_last4,
  jsonb_build_object('withdrawal_id',v_withdrawal.id,'beneficiary_id',v_beneficiary.id,'bank_name',v_beneficiary.bank_name,'account_last4',v_beneficiary.account_number_last4));
 return to_jsonb(v_withdrawal);
end; $$;
revoke all on function public.wallet_request_withdrawal(uuid,uuid,numeric,text,text,text) from public,anon,authenticated;
grant execute on function public.wallet_request_withdrawal(uuid,uuid,numeric,text,text,text) to service_role;

create or replace function public.wallet_update_withdrawal_status(
 p_reference text,p_status text,p_transfer_code text default null,p_session_id text default null,p_error_message text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_withdrawal public.wallet_withdrawals%rowtype; v_wallet_id uuid;
begin
 if coalesce((select auth.jwt()->>'role'),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
 if p_status not in ('pending','otp_required','unknown','successful','failed','reversed') then raise exception 'Invalid withdrawal status'; end if;
 select * into v_withdrawal from public.wallet_withdrawals where reference=p_reference for update;
 if not found then raise exception 'Withdrawal not found'; end if;
 if v_withdrawal.status in ('failed','reversed') then return to_jsonb(v_withdrawal); end if;
 if v_withdrawal.status='successful' and p_status='failed' then return to_jsonb(v_withdrawal); end if;
 update public.wallet_withdrawals set status=p_status,
  provider_transfer_code=coalesce(p_transfer_code,provider_transfer_code),
  provider_session_id=coalesce(p_session_id,provider_session_id),
  error_message=case when p_error_message is null then error_message else left(p_error_message,500) end,
  updated_at=now(),completed_at=case when p_status in ('successful','failed','reversed') then now() else completed_at end
 where id=v_withdrawal.id returning * into v_withdrawal;
 if p_status in ('failed','reversed') then
  select id into v_wallet_id from public.wallet_accounts where user_id=v_withdrawal.user_id for update;
  insert into public.wallet_ledger(wallet_id,user_id,entry_type,direction,amount,reference,description,metadata)
  values(v_wallet_id,v_withdrawal.user_id,'withdrawal_refund','credit',v_withdrawal.amount,
   'withdrawal-refund:'||v_withdrawal.reference,'Refund for unsuccessful bank withdrawal',
   jsonb_build_object('withdrawal_id',v_withdrawal.id,'original_reference',v_withdrawal.reference))
  on conflict(reference) do nothing;
 end if;
 return to_jsonb(v_withdrawal);
end; $$;
revoke all on function public.wallet_update_withdrawal_status(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.wallet_update_withdrawal_status(text,text,text,text,text) to service_role;
commit;