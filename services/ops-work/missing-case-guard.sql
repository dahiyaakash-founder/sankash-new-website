-- A missing or out-of-scope case must fail all checked actions, even for the owner.
CREATE OR REPLACE FUNCTION public.can_view_work_case(_uid uuid, _owner uuid, _classification text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(_uid IS NOT NULL AND _classification IN ('standard','private','claims','quarantine')
    AND public.is_ops_member(_uid)
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _uid AND p.status = 'active')
    AND CASE _classification
      WHEN 'standard' THEN public.can_view_lead(_uid, _owner)
      WHEN 'private' THEN _uid = public.work_private_owner()
      ELSE _uid = public.work_private_owner() OR EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = _uid) END, false)
$$;
