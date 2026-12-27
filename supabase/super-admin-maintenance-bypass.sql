-- Allow Super Admin to continue using customer-facing dashboard workflows during maintenance.
-- All other authenticated roles remain subject to the existing maintenance guard.

do $migration$
declare
  v_name text;
  v_definition text;
  v_old text;
  v_new text;
begin
  foreach v_name in array array[
    'submit_application_with_payment',
    'submit_application_without_payment'
  ]
  loop
    select pg_get_functiondef(p.oid)
      into v_definition
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = v_name;

    if v_definition is null then
      raise exception 'Required function public.% was not found', v_name;
    end if;

    if v_name = 'submit_application_with_payment' then
      v_old := $old$if exists (
    select 1 from public.site_runtime_status
    where id = true and maintenance_enabled = true
  ) then$old$;
      v_new := $new$if not exists (
    select 1 from public.profiles
    where id = v_user_id and role = 'super_admin'
  ) and exists (
    select 1 from public.site_runtime_status
    where id = true and maintenance_enabled = true
  ) then$new$;
    else
      v_old := $old$if exists (select 1 from public.site_runtime_status where id = true and maintenance_enabled = true) then$old$;
      v_new := $new$if not exists (select 1 from public.profiles where id = v_user_id and role = 'super_admin')
     and exists (select 1 from public.site_runtime_status where id = true and maintenance_enabled = true) then$new$;
    end if;

    if position(v_new in v_definition) = 0 then
      if position(v_old in v_definition) = 0 then
        raise exception 'Expected maintenance guard was not found in public.%', v_name;
      end if;
      v_definition := replace(v_definition, v_old, v_new);
      execute v_definition;
    end if;
  end loop;
end;
$migration$;
