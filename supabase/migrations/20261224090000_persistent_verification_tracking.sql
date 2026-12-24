-- Persistent customer verification tracking, private result storage and provider polling.
-- This migration is additive and keeps the existing wallet/idempotency workflow intact.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
grant usage on schema net to postgres;

alter table public.wallet_verification_requests
  add column if not exists progress_message text not null default 'Your request has been received.',
  add column if not exists last_provider_status text,
  add column if not exists last_provider_check_at timestamptz,
  add column if not exists next_provider_check_at timestamptz default (now() + interval '15 seconds'),
  add column if not exists provider_check_attempts integer not null default 0,
  add column if not exists result_storage_path text,
  add column if not exists result_data_path text,
  add column if not exists result_filename text,
  add column if not exists result_mime_type text;

alter table public.wallet_verification_requests
  drop constraint if exists wallet_verification_requests_service_type_check;
alter table public.wallet_verification_requests
  add constraint wallet_verification_requests_service_type_check
  check (service_type = any (array[
    'nin','bvn','nin_retrieval','bvn_retrieval','nin_ipe',
    'nin_personalisation','nin_slip','bvn_slip','cac','tin','tin_corporate'
  ]::text[]));

create index if not exists wallet_verification_poll_due_idx
  on public.wallet_verification_requests (next_provider_check_at, created_at)
  where status in ('processing','unknown') and provider_reference is not null;

create table if not exists public.wallet_verification_request_events (
  id bigint generated always as identity primary key,
  request_id uuid not null references public.wallet_verification_requests(id) on delete cascade,
  event_type text not null check (event_type in ('request_created','status_changed','progress_updated','result_ready')),
  old_status text,
  new_status text not null,
  message text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists wallet_verification_events_request_idx
  on public.wallet_verification_request_events (request_id, created_at desc);

alter table public.wallet_verification_request_events enable row level security;
revoke all on public.wallet_verification_request_events from anon, authenticated;
grant select on public.wallet_verification_request_events to authenticated;
drop policy if exists "Customers can view own verification request events" on public.wallet_verification_request_events;
create policy "Customers can view own verification request events"
  on public.wallet_verification_request_events
  for select to authenticated
  using (
    exists (
      select 1
      from public.wallet_verification_requests r
      where r.id = request_id
        and r.user_id = (select auth.uid())
    )
  );

create or replace function public.log_wallet_verification_request_event()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_event_type text;
  v_message text;
begin
  if tg_op = 'INSERT' then
    v_event_type := 'request_created';
    v_message := coalesce(nullif(new.progress_message,''),'Your request has been received.');
  elsif new.status is distinct from old.status then
    v_event_type := 'status_changed';
    v_message := coalesce(nullif(new.progress_message,''),case new.status
      when 'processing' then 'Your request is being processed.'
      when 'unknown' then 'Your request is awaiting provider confirmation.'
      when 'succeeded' then 'Your verification is ready.'
      when 'failed' then 'Your request could not be completed. Check the wallet refund status.'
      else 'Your request status has been updated.' end);
  elsif new.result_storage_path is distinct from old.result_storage_path
     or new.result_data_path is distinct from old.result_data_path then
    v_event_type := 'result_ready';
    v_message := coalesce(nullif(new.progress_message,''),'Your result is ready.');
  elsif new.progress_message is distinct from old.progress_message
     or new.last_provider_status is distinct from old.last_provider_status then
    v_event_type := 'progress_updated';
    v_message := coalesce(nullif(new.progress_message,''),'Your request has been updated.');
  else
    return new;
  end if;

  insert into public.wallet_verification_request_events
    (request_id,event_type,old_status,new_status,message,metadata)
  values
    (new.id,v_event_type,case when tg_op='INSERT' then null else old.status end,
     new.status,v_message,jsonb_build_object('service_type',new.service_type));

  return new;
end;
$function$;

revoke all on function public.log_wallet_verification_request_event() from public, anon, authenticated;
drop trigger if exists wallet_verification_request_event_log on public.wallet_verification_requests;
create trigger wallet_verification_request_event_log
  after insert or update of status, progress_message, last_provider_status, result_storage_path, result_data_path
  on public.wallet_verification_requests
  for each row execute function public.log_wallet_verification_request_event();

create or replace function public.wallet_mark_verification_unknown(p_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if coalesce((select auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;

  update public.wallet_verification_requests
  set status='unknown',
      progress_message=case
        when result_storage_path is not null or result_data_path is not null
          then 'Your result has been received. Final wallet reconciliation is in progress.'
        else 'Your request has reached the provider and is awaiting final confirmation. Please do not submit it again.'
      end,
      next_provider_check_at=coalesce(next_provider_check_at,now()+interval '20 seconds'),
      updated_at=now()
  where id=p_request_id and status in ('processing','unknown');

  if found then return true; end if;
  return exists(select 1 from public.wallet_verification_requests where id=p_request_id and status='unknown');
end;
$function$;

create or replace function public.wallet_complete_arewasmart_verification(
  p_request_id uuid,
  p_provider_reference text,
  p_provider_cost numeric,
  p_safe_result jsonb
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_request public.wallet_verification_requests%rowtype;
  v_user_id uuid;
  v_wallet_id uuid;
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

  select id into v_wallet_id
  from public.wallet_accounts where user_id=v_user_id for update;
  select * into v_request
  from public.wallet_verification_requests where id=p_request_id for update;
  if not found then raise exception 'Verification request not found'; end if;
  if p_provider_cost > v_request.charged_amount then
    raise exception 'Provider cost exceeds customer charge; manual reconciliation required';
  end if;
  if v_request.status='succeeded' then return true; end if;
  if v_request.status not in ('processing','unknown') then
    raise exception 'Verification request is not completable';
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
      progress_message='Your verification is complete. Your result is ready.',
      next_provider_check_at=null,
      failure_code=null,
      updated_at=now(),
      completed_at=now()
  where id=p_request_id;
  return true;
end;
$function$;

create or replace function public.wallet_refund_verification(p_request_id uuid,p_failure_code text)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_request public.wallet_verification_requests%rowtype;
  v_wallet_id uuid;
begin
  if coalesce((select auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;

  select * into v_request
  from public.wallet_verification_requests
  where id=p_request_id
  for update;

  if not found then raise exception 'Verification request not found'; end if;
  if v_request.status='failed' then return true; end if;
  if v_request.status='succeeded' then raise exception 'Successful verification cannot be refunded'; end if;
  if v_request.status not in ('processing','unknown') then
    raise exception 'Verification request is not refundable';
  end if;

  if v_request.wallet_charged then
    select id into v_wallet_id
    from public.wallet_accounts where user_id=v_request.user_id for update;
    if v_wallet_id is null then raise exception 'Wallet account not found'; end if;

    insert into public.wallet_ledger
      (wallet_id,user_id,entry_type,direction,amount,reference,description,metadata)
    values
      (v_wallet_id,v_request.user_id,'verification_refund','credit',v_request.charged_amount,
       'verification-refund:'||v_request.id::text,'Verification refund',
       jsonb_build_object('request_id',v_request.id,'failure_code',left(coalesce(p_failure_code,'provider_failed'),80)))
    on conflict(reference) do nothing;
  end if;

  update public.wallet_verification_requests
  set status='failed',
      failure_code=left(coalesce(p_failure_code,'provider_failed'),80),
      progress_message=case when wallet_charged
        then 'The provider could not complete this request. Your wallet refund has been processed.'
        else 'The provider could not complete this request. No wallet charge was made.' end,
      next_provider_check_at=null,
      updated_at=now(),
      completed_at=now()
  where id=v_request.id;

  return true;
end;
$function$;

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
set search_path to ''
as $function$
declare
  v_wallet public.wallet_accounts%rowtype;
  v_request public.wallet_verification_requests%rowtype;
  v_balance numeric(12,2);
  v_service public.services%rowtype;
  v_service_allowed boolean := false;
  v_is_super_admin boolean := false;
begin
  if coalesce((select auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_user_id is null or p_service_id is null
    or p_service_type not in (
      'nin','bvn','nin_retrieval','bvn_retrieval','nin_ipe',
      'nin_personalisation','nin_slip','bvn_slip','cac','tin','tin_corporate'
    )
    or p_idempotency_key is null or length(p_idempotency_key)<16 or length(p_idempotency_key)>128
    or p_request_hash !~ '^[a-f0-9]{64}$' or p_amount is null or p_amount<=0 then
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

  select * into v_wallet from public.wallet_accounts where user_id=p_user_id for update;
  if not found and not v_is_super_admin then raise exception 'Wallet account not found'; end if;

  select * into v_request from public.wallet_verification_requests
  where user_id=p_user_id and idempotency_key=p_idempotency_key for update;
  if found then
    if v_request.request_hash<>p_request_hash or v_request.service_id<>p_service_id
      or round(v_request.charged_amount,2)<>round(p_amount,2) then
      raise exception 'Idempotency key was reused with different request details';
    end if;
    return jsonb_build_object(
      'request_id',v_request.id,'status',v_request.status,
      'charged_amount',v_request.charged_amount,'updated_at',v_request.updated_at,
      'existing',true,'safe_result',v_request.safe_result,
      'wallet_charged',v_request.wallet_charged
    );
  end if;

  if not v_is_super_admin then
    select coalesce(sum(case when direction='credit' then amount else -amount end),0)::numeric(12,2)
    into v_balance from public.wallet_ledger where user_id=p_user_id;
    if v_balance<p_amount then raise exception 'INSUFFICIENT_WALLET_BALANCE'; end if;
  end if;

  insert into public.wallet_verification_requests
    (user_id,service_id,service_type,idempotency_key,request_hash,charged_amount,status,wallet_charged)
  values
    (p_user_id,p_service_id,p_service_type,p_idempotency_key,p_request_hash,p_amount,'processing',not v_is_super_admin)
  returning * into v_request;

  if not v_is_super_admin then
    insert into public.wallet_ledger
      (wallet_id,user_id,entry_type,direction,amount,reference,description,metadata)
    values
      (v_wallet.id,p_user_id,'verification_charge','debit',p_amount,
       'verification-charge:'||v_request.id::text,'Identity verification service charge',
       jsonb_build_object('service_type',p_service_type,'request_id',v_request.id,'provider','Arewa Smart'));
  end if;

  return jsonb_build_object(
    'request_id',v_request.id,'status',v_request.status,
    'charged_amount',v_request.charged_amount,'existing',false,
    'safe_result','{}'::jsonb,'wallet_charged',v_request.wallet_charged
  );
end;
$function$;

create or replace function public.wallet_claim_verification_poll_batch(p_limit integer default 5)
returns table (
  request_id uuid,
  user_id uuid,
  service_id uuid,
  service_type text,
  provider_reference text,
  provider_check_attempts integer,
  charged_amount numeric
)
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if coalesce((select auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;

  return query
  with picked as (
    select r.id
    from public.wallet_verification_requests r
    where r.status in ('processing','unknown')
      and r.provider_reference is not null
      and r.service_type in ('bvn_retrieval','nin_ipe','nin_personalisation')
      and coalesce(r.next_provider_check_at,now()) <= now()
    order by coalesce(r.next_provider_check_at,r.created_at),r.created_at
    for update skip locked
    limit greatest(1,least(coalesce(p_limit,5),10))
  ), claimed as (
    update public.wallet_verification_requests r
    set last_provider_check_at=now(),
        provider_check_attempts=r.provider_check_attempts+1,
        next_provider_check_at=now()+interval '45 seconds'
    from picked
    where r.id=picked.id
    returning r.id,r.user_id,r.service_id,r.service_type,r.provider_reference,
      r.provider_check_attempts,r.charged_amount
  )
  select c.id,c.user_id,c.service_id,c.service_type,c.provider_reference,
    c.provider_check_attempts,c.charged_amount
  from claimed c;
end;
$function$;

revoke all on function public.wallet_claim_verification_poll_batch(integer) from public, anon, authenticated;
grant execute on function public.wallet_claim_verification_poll_batch(integer) to service_role;

create or replace function public.get_eis_verification_poller_secret()
returns text
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if coalesce((select auth.jwt()->>'role'),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  return (
    select decrypted_secret
    from vault.decrypted_secrets
    where name='eis_verification_poller_token'
    limit 1
  );
end;
$function$;

revoke all on function public.get_eis_verification_poller_secret() from public, anon, authenticated;
grant execute on function public.get_eis_verification_poller_secret() to service_role;

create table if not exists public.eis_verification_poller_secret_seed (
  id boolean primary key default true check (id),
  created_at timestamptz not null default now()
);
revoke all on public.eis_verification_poller_secret_seed from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from vault.decrypted_secrets where name='eis_verification_poller_token'
  ) then
    perform vault.create_secret(
      replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-',''),
      'eis_verification_poller_token',
      'Internal authentication token for the EIS verification status poller.'
    );
  end if;
end;
$$;

insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('verification-results','verification-results',false,15728640,array['application/pdf','application/json'])
on conflict (id) do update
set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "Customers can read own verification result files" on storage.objects;
create policy "Customers can read own verification result files"
  on storage.objects for select to authenticated
  using (
    bucket_id='verification-results'
    and (storage.foldername(name))[1]=(select auth.uid())::text
  );

drop policy if exists "Customers can upload own verification PDF files" on storage.objects;
create policy "Customers can upload own verification PDF files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id='verification-results'
    and (storage.foldername(name))[1]=(select auth.uid())::text
    and storage.extension(name)='pdf'
  );

do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname='supabase_realtime' and schemaname='public' and tablename='wallet_verification_requests'
    ) then
      alter publication supabase_realtime add table public.wallet_verification_requests;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname='supabase_realtime' and schemaname='public' and tablename='wallet_verification_request_events'
    ) then
      alter publication supabase_realtime add table public.wallet_verification_request_events;
    end if;
  end if;
end;
$$;

do $$
begin
  if exists (select 1 from cron.job where jobname='eis-verification-provider-poller') then
    perform cron.unschedule('eis-verification-provider-poller');
  end if;
  perform cron.schedule(
    'eis-verification-provider-poller',
    '30 seconds',
    $job$
      select net.http_post(
        url:='https://mbihyrbfeatcynspzune.supabase.co/functions/v1/arewasmart-verification-poller',
        headers:=jsonb_build_object(
          'Content-Type','application/json',
          'apikey','sb_publishable_alh5WL2JbOK6yW_5z5Fq4A_kJQHWt1-',
          'x-eis-poller-token',(select decrypted_secret from vault.decrypted_secrets where name='eis_verification_poller_token')
        ),
        body:='{}'::jsonb,
        timeout_milliseconds:=25000
      ) as request_id;
    $job$
  );
end;
$$;
