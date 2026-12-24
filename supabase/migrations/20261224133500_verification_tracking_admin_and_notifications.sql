-- Admin-facing verification queue, auditable customer updates and lifecycle notifications.
-- The customer SELECT policies remain scoped to auth.uid(); these policies add admin read access.

alter table public.wallet_verification_request_events
  drop constraint if exists wallet_verification_request_events_event_type_check;
alter table public.wallet_verification_request_events
  add constraint wallet_verification_request_events_event_type_check
  check (event_type = any (array[
    'request_created'::text,
    'status_changed'::text,
    'progress_updated'::text,
    'result_ready'::text,
    'tracking_activated'::text
  ]));

drop policy if exists "Admins can view all verification requests" on public.wallet_verification_requests;
create policy "Admins can view all verification requests"
on public.wallet_verification_requests
for select
to authenticated
using (
  exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and lower(coalesce(p.role,'')) in ('admin','super_admin')
  )
);

drop policy if exists "Admins can view all verification request events" on public.wallet_verification_request_events;
create policy "Admins can view all verification request events"
on public.wallet_verification_request_events
for select
to authenticated
using (
  exists (
    select 1
    from public.wallet_verification_requests r
    join public.profiles p on p.id = (select auth.uid())
    where r.id = wallet_verification_request_events.request_id
      and lower(coalesce(p.role,'')) in ('admin','super_admin')
  )
);

create or replace function public.admin_update_verification_progress(
  p_request_id uuid,
  p_message text
) returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_message text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if lower(coalesce(v_role,'')) not in ('admin','super_admin') then
    raise exception 'Administrator access required' using errcode='42501';
  end if;

  v_message := left(trim(coalesce(p_message,'')),400);
  if length(v_message) < 5 then
    raise exception 'Enter an update of at least 5 characters';
  end if;

  update public.wallet_verification_requests
  set progress_message = v_message, updated_at = now()
  where id = p_request_id;

  return found;
end;
$function$;

revoke all on function public.admin_update_verification_progress(uuid,text) from anon, public;
grant execute on function public.admin_update_verification_progress(uuid,text) to authenticated;

create or replace function public.log_wallet_verification_request_event()
returns trigger
language plpgsql
security definer
set search_path = ''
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

  -- Notify only when the provider lifecycle changes to a meaningful customer state.
  -- Completion is only set after the result has been stored by the server.
  if tg_op = 'UPDATE'
     and new.user_id is not null
     and (
       (new.status is distinct from old.status and new.status in ('unknown','succeeded','failed'))
       or (new.status = 'succeeded' and (
         new.result_storage_path is distinct from old.result_storage_path
         or new.result_data_path is distinct from old.result_data_path
       ))
     ) then
    insert into public.notifications(user_id,title,message,is_read,created_at)
    values (
      new.user_id,
      case new.status
        when 'succeeded' then 'Verification result ready'
        when 'failed' then 'Verification request failed'
        else 'Verification status updated'
      end,
      case new.status
        when 'succeeded' then 'Your verification is complete. Open My Verifications to view or download your saved result.'
        when 'failed' then 'Your verification could not be completed. Check your wallet history for the refund status.'
        else 'Your request is awaiting provider confirmation. You can follow its progress in My Verifications.'
      end,
      false,
      now()
    );
  end if;

  return new;
end;
$function$;

-- Give existing requests a clear starting point without inventing earlier status history.
insert into public.wallet_verification_request_events
  (request_id,event_type,old_status,new_status,message,metadata)
select
  r.id,
  'tracking_activated',
  null,
  r.status,
  'Tracking is active. Current recorded status: ' || replace(r.status,'_',' ') || '.',
  jsonb_build_object('source','tracking_rollout')
from public.wallet_verification_requests r
where not exists (
  select 1 from public.wallet_verification_request_events e where e.request_id = r.id
);
