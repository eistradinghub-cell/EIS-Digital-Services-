-- These catalogue rows are intentionally classified as unconfigured in
-- service-workflow-contract.ts. They have no provider route or application
-- workflow, no customer form schema, and a zero retail price. Keep them
-- unavailable until a complete, tested workflow is implemented.
-- Historical rows are preserved; only future ordering is disabled.
UPDATE public.services
SET is_enabled = false
WHERE id IN (
  'd673ad70-bb53-43ba-ae86-1647d977a30a', -- BVN Central Risk Management
  'a7289cb2-0a57-4488-934b-30a0328b13b0', -- BVN CRM
  '731eba3b-5d0f-4a4a-98b6-a205378c32fa'  -- BVN Phone Number Search
)
AND is_enabled IS DISTINCT FROM false;
