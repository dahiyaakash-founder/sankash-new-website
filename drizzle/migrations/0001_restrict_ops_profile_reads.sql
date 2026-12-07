-- Check the caller's status without re-entering the profiles SELECT policy.
-- Keep this caller-only helper outside the public API schema.
CREATE SCHEMA IF NOT EXISTS private;

CREATE FUNCTION private.current_profile_is_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS me
    JOIN auth.users AS account ON account.id = me.user_id
    WHERE me.user_id = (SELECT auth.uid())
      AND me.status = 'active'
      AND (account.banned_until IS NULL OR account.banned_until <= now())
  );
$$;

REVOKE ALL ON FUNCTION private.current_profile_is_active() FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_profile_is_active() TO authenticated;

ALTER POLICY "Ops members can view profiles"
ON public.profiles
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  OR (
    (SELECT private.current_profile_is_active())
    AND public.is_ops_member(user_id)
    AND (
      (SELECT public.has_role(auth.uid(), 'super_admin'))
      OR (SELECT public.has_role(auth.uid(), 'admin'))
      OR (
        (SELECT public.has_role(auth.uid(), 'team_supervisor'))
        AND supervisor_id = (SELECT auth.uid())
      )
    )
  )
);
