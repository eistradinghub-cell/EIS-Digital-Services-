-- Keep the retired Basic and Advanced identity verification products
-- disabled in production and in future database environments. Historical
-- verification requests remain intact because service rows are not deleted.
UPDATE public.services
SET is_enabled = false
WHERE name IN (
  'BVN Basic Verification',
  'BVN Advanced Verification',
  'NIN Basic Verification',
  'NIN Advanced Verification'
)
AND is_enabled IS DISTINCT FROM false;
