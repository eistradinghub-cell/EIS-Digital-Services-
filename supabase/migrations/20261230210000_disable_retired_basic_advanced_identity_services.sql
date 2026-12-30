-- Retired Basic and Advanced verification products are no longer part of the customer catalogue.
-- Use immutable service IDs so later Admin label edits cannot bypass this policy.
UPDATE public.services
SET is_enabled = false
WHERE id IN (
  '865a1e1d-410c-4e6a-92f5-2b6cb2936bf5'::uuid, -- NIN Basic
  '5cb70873-9106-4f31-8c43-b8ae59bd7730'::uuid, -- NIN Advanced
  '31402b31-c780-41d0-8d6e-f7c7c596dcc7'::uuid, -- BVN Basic
  '42e4d905-ceef-4558-89ee-b52219f014a5'::uuid  -- BVN Advanced
)
AND is_enabled IS DISTINCT FROM false;
