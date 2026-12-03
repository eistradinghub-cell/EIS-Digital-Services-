begin;
alter table public.wallet_withdrawals
  add constraint wallet_withdrawals_ngn_amount_limits
  check (amount >= 50 and amount <= 10000000);

create or replace function public.wallet_request_withdrawal(
 p_user_id uuid,p_beneficiary_id uuid,p_amount numeric,p_reference text,p_idempotency_key text,p_request_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_wallet_id uuid; v_beneficiary public.wallet_beneficiaries%rowtype;
 v_existing public.wallet_withdrawals%rowtype; v_withdrawal public.wallet_withdrawals%rowtype;
 v_balance numeric(12,2);
begin
 if coalesce((select auth.jwt()->>'role'),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
 if p_user_id is null or p_beneficiary_id is null or p_amount is null or p_amount<50 or p_amount>10000000 or p_amount<>round(p_amount,2) then
  raise exception 'Withdrawal amount must be between NGN 50 and NGN 10,000,000';
 end if;
 if p_reference !~ '^EISWD-[a-f0-9]{32}$' or p_idempotency_key !~ '^[a-f0-9-]{36}$' or length(coalesce(p_request_hash,''))<>64 then
  raise exception 'Invalid withdrawal reference';
 end if;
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
commit;