
-- Only this draft. No source activation, existing data, worker schedule or existing permission changes.
CREATE TABLE public.work_lease (
  id boolean PRIMARY KEY DEFAULT true CHECK (id), token uuid, until_at timestamptz
);
INSERT INTO public.work_lease DEFAULT VALUES;
ALTER TABLE public.work_lease ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.work_lease TO service_role;

CREATE FUNCTION public.work_claim_worker() RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE tok uuid := gen_random_uuid();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.work_settings WHERE workers_enabled) THEN RETURN NULL; END IF;
  UPDATE public.work_lease SET token = tok, until_at = now() + interval '5 minutes' WHERE id AND (until_at IS NULL OR until_at < now());
  IF FOUND THEN RETURN tok; END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_claim_worker() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_claim_worker() TO service_role;
CREATE FUNCTION public.work_release_worker(_token uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH u AS (UPDATE public.work_lease SET token = NULL, until_at = NULL WHERE id AND token = _token RETURNING 1) SELECT EXISTS (SELECT 1 FROM u)
$$;
REVOKE EXECUTE ON FUNCTION public.work_release_worker(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_release_worker(uuid) TO service_role;

-- Hashed matching keys for restricted and standard cases alike. Only the worker can see them.
CREATE TABLE public.work_links (
  case_id uuid NOT NULL REFERENCES public.work_cases(id) ON DELETE CASCADE,
  key_hash text NOT NULL CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  kind text NOT NULL CHECK (kind IN ('thread','reference','lead','contact')),
  PRIMARY KEY (case_id, key_hash)
);
CREATE INDEX work_links_hash_idx ON public.work_links (key_hash, kind);
ALTER TABLE public.work_links ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.work_links TO service_role;

CREATE FUNCTION public.work_scrub_case(_case uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.work_cases WHERE id = _case AND classification <> 'standard') THEN RETURN false; END IF;
  UPDATE public.work_events SET snippet = NULL, meta = '{}'::jsonb WHERE case_id = _case;
  UPDATE public.work_commitments SET text = 'Restricted commitment' WHERE case_id = _case;
  DELETE FROM public.work_alerts WHERE case_id = _case;
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_scrub_case(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_scrub_case(uuid) TO service_role;

-- Late claims copies must protect every case already sharing the verified link, not only the latest case.
CREATE FUNCTION public.work_restrict_linked(_case uuid, _level text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE target uuid; c public.work_cases;
BEGIN
  IF _level NOT IN ('claims','quarantine') THEN RAISE EXCEPTION 'bad_classification'; END IF;
  FOR target IN SELECT DISTINCT l.case_id FROM public.work_links l WHERE l.kind <> 'contact' AND l.key_hash IN
    (SELECT key_hash FROM public.work_links WHERE case_id = _case AND kind <> 'contact') UNION SELECT _case
  LOOP
    SELECT * INTO c FROM public.work_cases WHERE id = target FOR UPDATE;
    UPDATE public.work_cases SET classification = CASE WHEN classification = 'claims' OR _level = 'claims' THEN 'claims' ELSE 'quarantine' END,
      queue = 'claims', display_name = 'Restricted case', reason = 'Restricted — authorised claims staff only', intent = 'restricted',
      summary = NULL, summary_source = NULL, origin_hint = NULL, ambiguity_note = NULL, evidence_refs = '{}',
      owner_id = CASE WHEN EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = c.owner_id) THEN c.owner_id ELSE NULL END WHERE id = target;
    PERFORM public.work_scrub_case(target);
  END LOOP;
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_restrict_linked(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_restrict_linked(uuid,text) TO service_role;

-- Two selected cases only. Verified shared policy/booking/request/lead evidence required; contact alone never permits merge.
CREATE FUNCTION public.work_merge_cases(_keep uuid, _other uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.work_cases; b public.work_cases; uid uuid := auth.uid(); level text;
BEGIN
  IF _keep = _other THEN RETURN false; END IF;
  PERFORM 1 FROM public.work_cases WHERE id IN (_keep, _other) ORDER BY id FOR UPDATE;
  SELECT * INTO a FROM public.work_cases WHERE id = _keep; SELECT * INTO b FROM public.work_cases WHERE id = _other;
  IF a.id IS NULL OR b.id IS NULL OR NOT public.can_view_work_case(uid,a.owner_id,a.classification)
    OR NOT public.can_view_work_case(uid,b.owner_id,b.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
  IF NOT (public.has_role(uid,'super_admin') OR public.has_role(uid,'admin') OR public.has_role(uid,'team_supervisor')) THEN
    RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
  IF a.state IN ('resolved','lost','suppressed') OR b.state IN ('resolved','lost','suppressed') OR a.queue <> b.queue THEN
    RAISE EXCEPTION 'distinct_or_closed_need' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.work_links x JOIN public.work_links y ON y.key_hash = x.key_hash
    WHERE x.case_id = _keep AND y.case_id = _other AND x.kind IN ('reference','lead') AND y.kind = x.kind) THEN
    RAISE EXCEPTION 'verified_shared_evidence_required' USING ERRCODE='22023'; END IF;
  level := CASE WHEN a.classification = 'claims' OR b.classification = 'claims' THEN 'claims'
    WHEN a.classification = 'quarantine' OR b.classification = 'quarantine' THEN 'quarantine' ELSE 'standard' END;
  IF level <> 'standard' THEN
    IF NOT EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = uid) THEN RAISE EXCEPTION 'claims_authorisation_required' USING ERRCODE='42501'; END IF;
    PERFORM public.work_restrict_linked(_keep,level); PERFORM public.work_restrict_linked(_other,level);
  END IF;
  UPDATE public.work_events SET case_id = _keep WHERE case_id = _other;
  UPDATE public.work_commitments SET case_id = _keep WHERE case_id = _other;
  INSERT INTO public.work_links SELECT _keep, key_hash, kind FROM public.work_links WHERE case_id = _other ON CONFLICT DO NOTHING;
  UPDATE public.work_cases SET channels = ARRAY(SELECT DISTINCT unnest(a.channels || b.channels)),
    thread_keys = ARRAY(SELECT DISTINCT unnest(a.thread_keys || b.thread_keys)),
    evidence_refs = CASE WHEN level = 'standard' THEN ARRAY(SELECT DISTINCT unnest(a.evidence_refs || b.evidence_refs)) ELSE '{}' END,
    received_at = LEAST(a.received_at,b.received_at), first_human_response_at = LEAST(a.first_human_response_at,b.first_human_response_at),
    next_action_due_at = LEAST(a.next_action_due_at,b.next_action_due_at), ambiguous = false, ambiguity_note = NULL WHERE id = _keep;
  -- Keep the other row as an auditable merged item, not a proven resolution. Preserve ownership on the surviving case.
  UPDATE public.work_cases SET state = 'lost', reason = 'Merged into ' || a.reference, next_action_due_at = NULL WHERE id = _other;
  INSERT INTO public.work_events(case_id,source,source_event_id,kind,actor,occurred_at,staff_id,meta)
    VALUES (_keep,'staff',gen_random_uuid()::text,'merged','staff',now(),uid,jsonb_build_object('from',_other,'owner_retained',a.owner_id));
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_merge_cases(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_merge_cases(uuid,uuid) TO authenticated;

CREATE FUNCTION public.work_configure_hours(_start time, _end time, _days integer[], _sla jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k text; arr jsonb; i integer;
BEGIN
  IF NOT (public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'admin')) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
  IF _end <= _start OR cardinality(_days) < 1 OR cardinality(_days) > 7 OR EXISTS (SELECT 1 FROM unnest(_days) d WHERE d < 1 OR d > 7) THEN
    RAISE EXCEPTION 'invalid_working_hours' USING ERRCODE='22023'; END IF;
  FOREACH k IN ARRAY ARRAY['critical','urgent','callback','regular','support','info'] LOOP
    arr := _sla->k;
    IF jsonb_typeof(arr) <> 'array' OR jsonb_array_length(arr) <> 3 OR (arr->>0)::integer < 1 OR (arr->>1)::integer < (arr->>0)::integer
      OR (arr->>1)::integer > 1440 OR (arr->>2 <> 'eod' AND ((arr->>2)::integer < (arr->>1)::integer OR (arr->>2)::integer > 1440)) THEN
      RAISE EXCEPTION 'invalid_response_targets' USING ERRCODE='22023'; END IF;
  END LOOP;
  UPDATE public.work_settings SET work_start = _start, work_end = _end, work_days = _days, sla = _sla, updated_at = now() WHERE id;
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_configure_hours(time,time,integer[],jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_configure_hours(time,time,integer[],jsonb) TO authenticated;
