-- Keep installations restored from Supabase migrations alone consistent with
-- the first-admin restriction applied by Drizzle 0004. Safe to run after it.
CREATE OR REPLACE FUNCTION public.bootstrap_first_admin(_user_id uuid)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT false;
$$;

REVOKE ALL ON FUNCTION public.bootstrap_first_admin(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bootstrap_first_admin(uuid) TO service_role;

COMMENT ON FUNCTION public.bootstrap_first_admin(uuid) IS
