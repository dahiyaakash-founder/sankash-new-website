CREATE FUNCTION public.work_hello_owner(_agent integer) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT b.staff_id FROM private.website_hello_owner_bindings b JOIN public.profiles p ON p.user_id=b.staff_id
 WHERE b.agent_id=_agent AND b.enabled_from<=now() AND p.status='active' AND public.is_ops_member(b.staff_id)
   AND (SELECT count(*) FROM private.website_hello_owner_bindings x WHERE x.agent_id=_agent)=1
$$;
REVOKE EXECUTE ON FUNCTION public.work_hello_owner(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.work_hello_owner(integer) TO service_role;