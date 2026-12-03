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
 -- A late API response must never downgrade a final success delivered by the webhook.
 if v_withdrawal.status='successful' and p_status in ('pending','otp_required','unknown','failed') then
  return to_jsonb(v_withdrawal);
 end if;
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