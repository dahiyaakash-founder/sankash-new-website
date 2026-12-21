-- 1. Retire first-admin provisioning: inert, no side effects. Existing service-only EXECUTE is kept.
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
  'DEPRECATED: first-admin provisioning is retired. Always returns false and changes nothing.';

-- 2. One rule for who may import leads (mirrors OpsLeads.canImport).
CREATE FUNCTION private.current_user_can_import_leads()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL
    AND private.current_profile_is_active()
    AND (
      public.has_role((SELECT auth.uid()), 'super_admin'::public.app_role)
      OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role)
      OR public.has_role((SELECT auth.uid()), 'team_supervisor'::public.app_role)
    );
$$;

REVOKE ALL ON FUNCTION private.current_user_can_import_leads() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.current_user_can_import_leads() TO authenticated;

-- 3. Direct lead inserts: import-capable staff only. Public forms use upsert_lead_with_dedup.
DROP POLICY IF EXISTS "Public can insert leads" ON public.leads;
DROP POLICY IF EXISTS "Ops members can insert leads" ON public.leads;

CREATE POLICY "Import-capable staff can insert leads"
  ON public.leads
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT private.current_user_can_import_leads()));

-- 4. Import batches: import-capable staff, recorded under their own id.
DROP POLICY IF EXISTS "Ops members can insert import batches" ON public.import_batches;

CREATE POLICY "Import-capable staff can insert import batches"
  ON public.import_batches
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT private.current_user_can_import_leads())
    AND imported_by = (SELECT auth.uid())
  );

-- 5. Only import-capable staff may change a lead's import batch link.
--    Trusted callers (service role, owner-run functions and jobs) are not restricted.
CREATE FUNCTION private.guard_lead_import_batch_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.import_batch_id IS NOT DISTINCT FROM OLD.import_batch_id THEN
    RETURN NEW;
  END IF;

  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF current_user = 'authenticated' AND private.current_user_can_import_leads() THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Not allowed to change the import batch of a lead'
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION private.guard_lead_import_batch_change() FROM PUBLIC;

CREATE TRIGGER guard_leads_import_batch_change
  BEFORE UPDATE ON public.leads
  FOR EACH ROW
  WHEN (OLD.import_batch_id IS DISTINCT FROM NEW.import_batch_id)
  EXECUTE FUNCTION private.guard_lead_import_batch_change();