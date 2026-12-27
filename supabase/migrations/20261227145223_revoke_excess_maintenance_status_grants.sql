-- Remove unnecessary privileges from the public maintenance-status row.
-- Anonymous visitors only need SELECT so the edge middleware can read the status.
-- Authenticated users retain SELECT/UPDATE; RLS limits UPDATE to Super Admin.
REVOKE ALL PRIVILEGES ON TABLE public.site_runtime_status FROM anon;
GRANT SELECT ON TABLE public.site_runtime_status TO anon;

REVOKE ALL PRIVILEGES ON TABLE public.site_runtime_status FROM authenticated;
GRANT SELECT, UPDATE ON TABLE public.site_runtime_status TO authenticated;

-- Keep service-role and postgres privileges unchanged.
