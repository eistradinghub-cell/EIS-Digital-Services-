-- EIS Digital Services: StackAPI verification catalogue seed.
-- Prepared for the reviewed release process; NOT executed against production.
-- Safe to run repeatedly: service names are unique and only their retail prices
-- are updated. Existing modification/Kegow/Parkway products are untouched.

insert into public.services (name, price)
values
  ('BVN Basic Verification', 100),
  ('BVN Advanced Verification', 150),
  ('NIN Basic Verification', 100),
  ('NIN Advanced Verification', 150)
on conflict (name) do update
set price = excluded.price;
