-- Notify the customer whenever an administrator posts a progress update.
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
  v_user_id uuid;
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
  where id = p_request_id
  returning user_id into v_user_id;

  if v_user_id is null then
    return false;
  end if;

  insert into public.notifications(user_id,title,message,is_read,created_at)
  values (
    v_user_id,
    'Update on your verification request',
    v_message,
    false,
    now()
  );

  return true;
end;
$function$;

revoke all on function public.admin_update_verification_progress(uuid,text) from anon, public;
grant execute on function public.admin_update_verification_progress(uuid,text) to authenticated;
