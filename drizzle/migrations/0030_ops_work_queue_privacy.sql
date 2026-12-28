-- Correcting the queue never widens the audience of a direct or sensitive owner-only case.
CREATE OR REPLACE FUNCTION public.work_move(_case uuid, _queue text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.work_scoped_cases; uid uuid := auth.uid(); mine boolean := COALESCE(auth.uid() = public.work_private_owner(), false);
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification)
    OR NOT (mine OR public.has_role(uid,'super_admin') OR public.has_role(uid,'admin') OR public.has_role(uid,'team_supervisor'))
    OR (c.classification IN ('claims','quarantine') AND NOT mine) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF _queue IS NULL OR _queue NOT IN ('claims','support','issuance') THEN RAISE EXCEPTION 'unknown_queue' USING ERRCODE = '22023'; END IF;
  IF c.state IN ('resolved','lost','suppressed') THEN RAISE EXCEPTION 'case_closed' USING ERRCODE = '22023'; END IF;
  IF _queue = 'claims' THEN
    UPDATE public.work_scoped_cases SET queue = 'claims', classification = CASE WHEN c.classification = 'private' THEN 'private' ELSE 'claims' END,
      intent = 'claim', reason = 'Claim — moved here by hand', summary = NULL, summary_source = NULL,
      ambiguous = false, ambiguity_note = NULL, evidence_refs = '{}', owner_id = public.work_private_owner() WHERE id = _case;
    PERFORM public.work_scrub_case(_case);
  ELSE
    UPDATE public.work_scoped_cases SET queue = _queue, classification = CASE WHEN c.classification = 'standard' THEN 'standard' ELSE 'private' END,
      ambiguous = false, ambiguity_note = NULL WHERE id = _case;
  END IF;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'moved', 'staff', now(), uid, jsonb_build_object('from', c.queue, 'to', _queue));
  RETURN true;
END $$;
