-- EIS Arewa Smart customer activation bridge.
-- DRAFT ONLY: apply to an isolated development database after reviewing the schema.
-- Does not enable any catalogue item. Both supported NIN products remain hidden
-- until Admin sets provider_status='ready' and is_active=true after full testing.

begin;

-- Customers may read only explicitly enabled and reviewed catalogue rows.
-- Admins retain access to all rows through the existing Admin ALL policy.
drop policy if exists "Customers read active Arewa catalogue entries" on public.arewasmart_service_catalog;
create policy "Customers read active Arewa catalogue entries"
on public.arewasmart_service_catalog
for select
to authenticated
using (is_active = true and provider_status = 'ready');

-- Explicit Data API grant is required on current Supabase projects.
grant select on public.arewasmart_service_catalog to authenticated;

-- Bridge the two supported NIN products into the existing service records,
-- which the current dashboard and wallet ledger use as their service identity.
insert into public.services (name, price, form_schema, form_schema_version)
select
  case c.service_name
    when 'NIN Basic Verification' then 'NIN Basic Verification'
    when 'NIN Advanced Verification (V2)' then 'NIN Advanced Verification'
  end,
  c.retail_price,
  '[]'::jsonb,
  1
from public.arewasmart_service_catalog c
where c.service_name in ('NIN Basic Verification', 'NIN Advanced Verification (V2)')
  and not exists (
    select 1
    from public.services s
    where s.name = case c.service_name
      when 'NIN Basic Verification' then 'NIN Basic Verification'
      when 'NIN Advanced Verification (V2)' then 'NIN Advanced Verification'
    end
  );

-- Keep the existing service-card price in sync with the Admin-controlled
-- catalogue retail price. Provider wholesale cost remains a separate value.
create or replace function public.eis_sync_arewa_catalog_retail_price()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  eis_service_name text;
begin
  eis_service_name := case new.service_name
    when 'NIN Basic Verification' then 'NIN Basic Verification'
    when 'NIN Advanced Verification (V2)' then 'NIN Advanced Verification'
    else null
  end;

  if eis_service_name is not null then
    update public.services
    set price = new.retail_price
    where name = eis_service_name;
  end if;

  return new;
end;
$$;

revoke all on function public.eis_sync_arewa_catalog_retail_price() from public, anon, authenticated;

drop trigger if exists trg_eis_sync_arewa_catalog_retail_price on public.arewasmart_service_catalog;
create trigger trg_eis_sync_arewa_catalog_retail_price
after update of retail_price on public.arewasmart_service_catalog
for each row
when (old.retail_price is distinct from new.retail_price)
execute function public.eis_sync_arewa_catalog_retail_price();

-- Synchronize the service records on first application / re-application.
update public.services s
set price = c.retail_price
from public.arewasmart_service_catalog c
where (
  (c.service_name = 'NIN Basic Verification' and s.name = 'NIN Basic Verification')
  or
  (c.service_name = 'NIN Advanced Verification (V2)' and s.name = 'NIN Advanced Verification')
)
and s.price is distinct from c.retail_price;

commit;
