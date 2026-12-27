CREATE OR REPLACE FUNCTION public.work_commitment_update(_id uuid, _state text DEFAULT NULL, _due timestamptz DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t public.work_commitments; c public.work_cases; uid uuid := auth.uid();
BEGIN
  SELECT * INTO t FROM public.work_commitments WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.work_cases WHERE id = t.case_id;
  IF NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF _state IS NOT NULL AND _state NOT IN ('fulfilled','cancelled') THEN RAISE EXCEPTION 'unknown_state' USING ERRCODE = '22023'; END IF;
  IF _state IS NULL AND (_due IS NULL OR _due <= now()) THEN RAISE EXCEPTION 'next_action_time_required' USING ERRCODE = '22023'; END IF;
  IF _state IS NOT NULL THEN
    UPDATE public.work_cases SET promised_at=CASE WHEN promised_at=t.due_at THEN NULL ELSE promised_at END,
      next_action_due_at=CASE WHEN next_action_due_at=t.due_at THEN NULL ELSE next_action_due_at END WHERE id=t.case_id;
    UPDATE public.work_commitments SET state = _state, verified_at = CASE WHEN _state = 'fulfilled' THEN now() END WHERE id = _id;
  ELSE
    UPDATE public.work_commitments SET due_at = _due, state = 'open', reminded_at = NULL, missed_at = NULL, escalated_at = NULL, verified_at = NULL WHERE id = _id;
    UPDATE public.work_cases SET promised_at = _due, next_action_due_at = _due WHERE id = t.case_id;
  END IF;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (t.case_id, 'staff', gen_random_uuid()::text, 'commitment_updated', 'staff', now(), uid, jsonb_build_object('state', _state, 'due', _due));
  RETURN true;
END $$;
