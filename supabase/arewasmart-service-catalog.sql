-- EIS Arewa Smart NIN/BVN provider catalogue.
-- DRAFT ONLY: does not alter public.services and does not expose products to customers.
-- All entries start inactive. Provider cost is the published reference price;
-- EIS retail price initially matches provider cost. Admin must review and activate
-- only after the endpoint, live account charge, form, and status workflow are tested.

create table if not exists public.arewasmart_service_catalog (
  id uuid primary key default gen_random_uuid(),
  service_name text not null unique,
  provider_endpoint text not null,
  provider_field_code text not null,
  provider_cost numeric(12,2) not null check (provider_cost >= 0),
  retail_price numeric(12,2) not null check (retail_price >= 0),
  is_active boolean not null default false,
  provider_status text not null default 'documentation_review',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint arewasmart_service_category_endpoint_check check (
    provider_endpoint like '/nin/%' or provider_endpoint like '/bvn/%'
  )
);

create index if not exists arewasmart_service_catalog_active_idx
  on public.arewasmart_service_catalog (is_active, service_name);

alter table public.arewasmart_service_catalog enable row level security;
revoke all on public.arewasmart_service_catalog from public, anon, authenticated;

drop policy if exists "EIS admins manage Arewa catalogue" on public.arewasmart_service_catalog;
create policy "EIS admins manage Arewa catalogue"
on public.arewasmart_service_catalog for all to authenticated
using (exists (select 1 from public.profiles p where p.id = auth.uid() and lower(p.role) in ('admin','super_admin')))
with check (exists (select 1 from public.profiles p where p.id = auth.uid() and lower(p.role) in ('admin','super_admin')));

grant select, insert, update, delete on public.arewasmart_service_catalog to authenticated;

insert into public.arewasmart_service_catalog
  (service_name, provider_endpoint, provider_field_code, provider_cost, retail_price, is_active, provider_status, notes)
values
  ('NIN Basic Verification', '/nin/verify', '610', 100, 100, false, 'documentation_review', 'Existing EIS retail ₦100; endpoint adapter exists; provider/account price must be checked''),
  ('NIN Advanced Verification (V2)', '/nin/v2', 'V606', 120, 120, false, 'documentation_review', 'Existing EIS retail ₦150; endpoint adapter exists; provider/account price must be checked''),
  ('NIN Phone Lookup', '/nin/phone', '605', 150, 150, false, 'documentation_review', 'Hold: price discrepancy; confirm account charge''),
  ('NIN Demo Verification', '/nin/demo', '604', 200, 200, false, 'documentation_review', 'Hold: price discrepancy; confirm account charge''),
  ('NIN Personalisation / Tracking ID Lookup', '/nin/personalisation', '005', 250, 250, false, 'documentation_review', 'Hold: add form and confirm current account price''),
  ('NIN Name Correction', '/nin/modification', '032', 8000, 8000, false, 'documentation_review', 'Hold: customer price and document requirements needed''),
  ('NIN Phone Number Update', '/nin/modification', '033', 8000, 8000, false, 'documentation_review', 'Hold''),
  ('NIN Gender Update', '/nin/modification', '034', 30000, 30000, false, 'documentation_review', 'Hold''),
  ('NIN DOB Update (below 5 years)', '/nin/modification', '035', 60000, 60000, false, 'documentation_review', 'Hold''),
  ('NIN DOB Update (above 5 years)', '/nin/modification', '036', 150000, 150000, false, 'documentation_review', 'Hold''),
  ('NIN Residence Address Change', '/nin/modification', '037', 8000, 8000, false, 'documentation_review', 'Hold''),
  ('NIN State of Origin Change', '/nin/modification', '0141', 35000, 35000, false, 'documentation_review', 'Hold''),
  ('NIN Marriage Status Update', '/nin/modification', 'NIN100', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('NIN Origin Address Change', '/nin/modification', 'NIN1001', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('NIN Validation — No Record Found', '/nin/validation', '015', 1000, 1000, false, 'documentation_review', 'Hold; asynchronous status check required''),
  ('NIN Validation — Photographic Error', '/nin/validation', '016', 1000, 1000, false, 'documentation_review', 'Hold; asynchronous status check required''),
  ('NIN Validation — NIN Suspension', '/nin/validation', '017', 2500, 2500, false, 'documentation_review', 'Hold; asynchronous status check required''),
  ('NIN Validation — Record Update', '/nin/validation', '018', 1000, 1000, false, 'documentation_review', 'Hold; asynchronous status check required''),
  ('NIN Validation — Modification Validation', '/nin/validation', '019', 1200, 1200, false, 'documentation_review', 'Hold; asynchronous status check required''),
  ('NIN Validation — SIM Registration', '/nin/validation', '020', 1000, 1000, false, 'documentation_review', 'Hold; asynchronous status check required''),
  ('NIN Validation — Pending Modification', '/nin/validation', '0140', 1200, 1200, false, 'documentation_review', 'Hold; asynchronous status check required''),
  ('NIN Revalidation', '/nin/validation', '0142', 1500, 1500, false, 'documentation_review', 'Hold; asynchronous status check required''),
  ('NIN IPE Clearance', '/nin/ipe', '002', 800, 800, false, 'documentation_review', 'Hold; tracking ID form and status check required''),
  ('NIN Modification IPE', '/nin/ipe', '500', 1000, 1000, false, 'documentation_review', 'Hold; tracking ID form and status check required''),
  ('BVN Basic Verification', '/bvn/verify', '600', 70, 70, false, 'documentation_review', 'Hold: provider price discrepancy''),
  ('BVN CRM / Central Risk Management', '/bvn/crm', '063', 800, 800, false, 'documentation_review', 'Hold: account authorization and ticket/batch workflow required''),
  ('BVN Central Risk Management (extended)', '/bvn/crm', '021', 1500, 1500, false, 'documentation_review', 'Hold: account authorization and ticket/batch workflow required''),
  ('BVN Modification — First Bank: Name correction', '/bvn/modification', '003', 12000, 12000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — First Bank: DOB update', '/bvn/modification', '004', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — First Bank: Name + DOB', '/bvn/modification', '006', 15000, 15000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — First Bank: Complete name change', '/bvn/modification', '007', 50000, 50000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — First Bank: Gender update', '/bvn/modification', '008', 5000, 5000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — First Bank: Revalidation', '/bvn/modification', '009', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — First Bank: Whitelist BVN', '/bvn/modification', '010', 15000, 15000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — First Bank: Deletion request', '/bvn/modification', '060', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — First Bank: Name + DOB + phone', '/bvn/modification', '050', 18000, 18000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Agency Banking: Name correction', '/bvn/modification', '022', 6500, 6500, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Agency Banking: DOB update', '/bvn/modification', '023', 6000, 6000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Agency Banking: Name + DOB', '/bvn/modification', '024', 8000, 8000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Agency Banking: Phone update', '/bvn/modification', '025', 6000, 6000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Agency Banking: Gender update', '/bvn/modification', '026', 6000, 6000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Agency Banking: Revalidation', '/bvn/modification', '027', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Agency Banking: Full alignment with ID', '/bvn/modification', '028', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Agency Banking: Deletion request', '/bvn/modification', '66', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Agency Banking: Complete name change', '/bvn/modification', 'A109', 60000, 60000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — NIBSS: DOB update', '/bvn/modification', '55', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — NIBSS: Name correction', '/bvn/modification', '56', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — NIBSS: Phone + email update', '/bvn/modification', '57', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — NIBSS: Name + DOB', '/bvn/modification', '58', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — NIBSS: Gender update', '/bvn/modification', '59', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — NIBSS: Revalidation', '/bvn/modification', '60', 5000, 5000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — NIBSS: Deletion request', '/bvn/modification', '61', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Heritage Bank: DOB update', '/bvn/modification', '48', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Heritage Bank: Name correction', '/bvn/modification', '49', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Heritage Bank: Phone + email update', '/bvn/modification', '50', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Heritage Bank: Name + DOB', '/bvn/modification', '51', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Heritage Bank: Gender update', '/bvn/modification', '52', 5000, 5000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Heritage Bank: Revalidation', '/bvn/modification', '53', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Heritage Bank: Address change', '/bvn/modification', '54', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Heritage Bank: Deletion request', '/bvn/modification', '63', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Bank of Agriculture: DOB update', '/bvn/modification', '41', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Bank of Agriculture: Name correction', '/bvn/modification', '42', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Bank of Agriculture: Phone + email update', '/bvn/modification', '43', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Bank of Agriculture: Name + DOB', '/bvn/modification', '44', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Bank of Agriculture: Gender update', '/bvn/modification', '46', 7000, 7000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Bank of Agriculture: Revalidation', '/bvn/modification', '47', 5000, 5000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Bank of Agriculture: Deletion request', '/bvn/modification', '62', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Keystone Bank: Deletion request', '/bvn/modification', '67', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Keystone Bank: DOB update', '/bvn/modification', '68', 8000, 8000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Keystone Bank: Name correction', '/bvn/modification', '69', 15000, 15000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Keystone Bank: Phone + email update', '/bvn/modification', '70', 8000, 8000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Keystone Bank: Name + DOB', '/bvn/modification', '71', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Keystone Bank: Gender update', '/bvn/modification', '72', 5000, 5000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Keystone Bank: Revalidation', '/bvn/modification', '73', 8000, 8000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Access Bank: Name correction', '/bvn/modification', 'AC001', 15000, 15000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Access Bank: DOB update', '/bvn/modification', 'AC002', 15000, 15000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Access Bank: Gender update', '/bvn/modification', 'AC003', 15000, 15000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Access Bank: Phone + email update', '/bvn/modification', 'AC004', 15000, 15000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Access Bank: Name + DOB', '/bvn/modification', 'AC005', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Access Bank: Complete name change', '/bvn/modification', 'AC006', 120000, 120000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Access Bank: Multiple updates', '/bvn/modification', 'AC007', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Access Bank: Name + phone', '/bvn/modification', 'AC008', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Fidelity Bank: Name correction', '/bvn/modification', 'F001', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Fidelity Bank: DOB update', '/bvn/modification', 'F002', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Fidelity Bank: Gender update', '/bvn/modification', 'F003', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Fidelity Bank: Phone + email update', '/bvn/modification', 'F004', 10000, 10000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Fidelity Bank: Name + DOB', '/bvn/modification', 'F005', 15000, 15000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Fidelity Bank: Complete name change', '/bvn/modification', 'F006', 120000, 120000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Fidelity Bank: Multiple updates', '/bvn/modification', 'F007', 20000, 20000, false, 'documentation_review', 'Hold''),
  ('BVN Modification — Fidelity Bank: Name + phone', '/bvn/modification', 'F008', 15000, 15000, false, 'documentation_review', 'Hold'')
on conflict (service_name) do update set
  provider_endpoint = excluded.provider_endpoint,
  provider_field_code = excluded.provider_field_code,
  provider_cost = excluded.provider_cost,
  provider_status = excluded.provider_status,
  notes = excluded.notes,
  updated_at = now();

-- Retail prices are initialized to the published Arewa Smart reference costs.
-- On re-running this seed, administrator retail_price and is_active are preserved.
update public.arewasmart_service_catalog
set retail_price = provider_cost
where retail_price is null;
