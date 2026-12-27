-- Staff verification of a reference. Message content and agent QR metadata never establish evidence by themselves.
CREATE FUNCTION public.work_verify_evidence(_case uuid,_kind text,_reference text,_proof text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE c public.work_cases; uid uuid:=auth.uid(); ref text:=upper(btrim(_reference));
BEGIN
  SELECT * INTO c FROM public.work_cases WHERE id=_case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid,c.owner_id,c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
  IF _kind NOT IN ('booking','policy','request') OR ref !~ '^[A-Z0-9][A-Z0-9-]{5,40}$' OR length(btrim(COALESCE(_proof,'')))<5 OR length(_proof)>200 THEN
    RAISE EXCEPTION 'checked_evidence_required' USING ERRCODE='22023'; END IF;
  IF c.classification='standard' AND public.work_sensitive_text(_proof) THEN
    PERFORM public.work_restrict_linked(_case,'quarantine'); RETURN false;
  END IF;
  INSERT INTO public.work_links(case_id,key_hash,kind) VALUES(_case,encode(extensions.digest('reference:'||ref,'sha256'),'hex'),'reference') ON CONFLICT DO NOTHING;
  IF c.classification='standard' AND NOT (ref=ANY(c.evidence_refs)) THEN UPDATE public.work_cases SET evidence_refs=evidence_refs||ref WHERE id=_case; END IF;
  INSERT INTO public.work_events(case_id,source,source_event_id,kind,actor,occurred_at,staff_id,meta)
    VALUES(_case,'staff',gen_random_uuid()::text,'evidence_checked','staff',now(),uid,
      CASE WHEN c.classification='standard' THEN jsonb_build_object('kind',_kind,'reference',ref,'proof',public.work_redact_text(_proof)) ELSE '{}'::jsonb END);
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_verify_evidence(uuid,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.work_verify_evidence(uuid,text,text,text) TO authenticated;

CREATE FUNCTION public.work_merge_by_reference(_keep uuid,_reference text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE other uuid;
BEGIN
  SELECT id INTO other FROM public.work_cases WHERE reference=upper(btrim(_reference))
    AND public.can_view_work_case(auth.uid(),owner_id,classification);
  IF other IS NULL THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
  RETURN public.work_merge_cases(_keep,other);
END $$;
REVOKE EXECUTE ON FUNCTION public.work_merge_by_reference(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.work_merge_by_reference(uuid,text) TO authenticated;
