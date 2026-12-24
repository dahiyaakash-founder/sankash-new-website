-- Protect late staff-entered claims and sensitive text, and keep merged cases out of new-unique counts.
ALTER TABLE public.work_cases ADD COLUMN merged_into uuid REFERENCES public.work_cases(id);
CREATE INDEX work_cases_merged_into_idx ON public.work_cases(merged_into);
CREATE FUNCTION public.work_sensitive_text(_text text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT COALESCE(_text,'') ~* 'claims?|medical|hospital|cashless|reimbursement|discharge|surgery|diagnos|accident|deceased|injur|illness'
$$;
REVOKE EXECUTE ON FUNCTION public.work_sensitive_text(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.work_sensitive_text(text) TO service_role;
CREATE FUNCTION public.work_redact_text(_text text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT regexp_replace(regexp_replace(regexp_replace(regexp_replace(COALESCE(_text,''),
   '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[email]', 'g'),
   '(password|otp|pin|cvv|secret|token|api[ _-]?key)[ :=-]+[^ ]+', '[credential removed]', 'gi'),
   '[A-Z]{5}[0-9]{4}[A-Z]|[A-Z][0-9]{7}', '[id]', 'g'),
   '[+]?[0-9][0-9 -]{7,}[0-9]', '[number]', 'g')
$$;
REVOKE EXECUTE ON FUNCTION public.work_redact_text(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.work_redact_text(text) TO service_role;

CREATE OR REPLACE FUNCTION public.work_record_outcome(_case uuid, _outcome text, _note text DEFAULT NULL, _due timestamptz DEFAULT NULL,
  _evidence_kind text DEFAULT NULL, _evidence_ref text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.work_cases; uid uuid := auth.uid(); note text := NULLIF(btrim(COALESCE(_note,'')),''); ref text := NULLIF(btrim(COALESCE(_evidence_ref,'')),'');
  target uuid;
BEGIN
  SELECT * INTO c FROM public.work_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN
    RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501';
  END IF;
  IF c.classification = 'standard' AND (public.work_sensitive_text(note) OR _evidence_kind = 'claim_registered') THEN
    PERFORM public.work_restrict_linked(_case,'quarantine');
    RETURN jsonb_build_object('ok',false,'restricted',true);
  END IF;
  note := public.work_redact_text(note); ref := public.work_redact_text(ref);
  IF c.state IN ('resolved','lost','suppressed') THEN RAISE EXCEPTION 'case_closed' USING ERRCODE = '22023'; END IF;
  IF _outcome NOT IN ('connected','no_answer','call_later','quote_shared','pending','resolved','lost','escalate') THEN
    RAISE EXCEPTION 'unknown_outcome' USING ERRCODE = '22023'; END IF;
  IF length(COALESCE(note,'')) > 500 OR length(COALESCE(ref,'')) > 120 THEN RAISE EXCEPTION 'too_long' USING ERRCODE = '22023'; END IF;
  IF _outcome IN ('connected','no_answer','call_later','quote_shared','pending') AND (_due IS NULL OR _due <= now()) THEN
    RAISE EXCEPTION 'next_action_time_required' USING ERRCODE = '22023'; END IF;

  IF _outcome = 'resolved' THEN
    IF _evidence_kind IS NULL OR _evidence_kind NOT IN ('purchase_confirmed','policy_delivered','claim_registered','refund_confirmed','customer_confirmed') OR ref IS NULL OR length(ref) < 3 THEN
      RAISE EXCEPTION 'resolution_proof_required' USING ERRCODE = '22023'; END IF;
    UPDATE public.work_cases SET state = 'resolved', resolved_at = now(), resolution_kind = _evidence_kind, resolution_ref = ref,
      milestones = CASE WHEN _evidence_kind = ANY(milestones) THEN milestones ELSE milestones || _evidence_kind END,
      next_action_due_at = NULL, first_human_response_at = COALESCE(first_human_response_at, now()) WHERE id = _case;
    UPDATE public.work_commitments SET state = 'cancelled' WHERE case_id = _case AND state = 'open';
  ELSIF _outcome = 'lost' THEN
    IF note IS NULL OR length(note) < 3 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
    UPDATE public.work_cases SET state = 'lost', next_action_due_at = NULL WHERE id = _case;
    UPDATE public.work_commitments SET state = 'cancelled' WHERE case_id = _case AND state = 'open';
  ELSIF _outcome = 'escalate' THEN
    IF note IS NULL OR length(note) < 3 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
    UPDATE public.work_cases SET escalation_level = GREATEST(escalation_level, 2) WHERE id = _case;
    IF c.classification = 'standard' THEN
      FOR target IN
        SELECT p.supervisor_id FROM public.profiles p WHERE p.user_id = c.owner_id AND p.supervisor_id IS NOT NULL
        UNION SELECT r.user_id FROM public.user_roles r WHERE r.role IN ('super_admin','admin')
          AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = c.owner_id AND p.supervisor_id IS NOT NULL)
      LOOP
        INSERT INTO public.work_alerts (case_id, recipient_id, audience, kind, body, dedupe_key)
        VALUES (_case, target, 'supervisor', 'manual_escalation', c.reference || ' escalated by staff', 'manual:' || _case || ':' || to_char(now(),'YYYYMMDDHH24'))
        ON CONFLICT DO NOTHING;
      END LOOP;
    END IF;
  ELSE
    UPDATE public.work_cases SET
      state = CASE WHEN _outcome = 'quote_shared' THEN 'waiting_customer' ELSE 'in_progress' END,
      attempts = attempts + CASE WHEN _outcome = 'no_answer' THEN 1 ELSE 0 END,
      first_human_response_at = CASE WHEN _outcome IN ('connected','call_later','quote_shared') THEN COALESCE(first_human_response_at, now()) ELSE first_human_response_at END,
      milestones = CASE WHEN _outcome = 'quote_shared' AND NOT ('quote_shared' = ANY(milestones)) THEN milestones || 'quote_shared'::text ELSE milestones END,
      promised_at = CASE WHEN _outcome = 'call_later' THEN _due ELSE promised_at END,
      next_action_due_at = _due WHERE id = _case;
    IF _outcome = 'call_later' THEN
      UPDATE public.work_commitments SET state = 'cancelled' WHERE case_id = _case AND state = 'open';
      INSERT INTO public.work_commitments (case_id, text, due_at, source, created_by) VALUES (_case, COALESCE(note,'Call back as promised'), _due, 'staff', uid);
    END IF;
  END IF;

  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, snippet, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'outcome', 'staff', now(), uid,
    CASE WHEN c.classification = 'standard' THEN note END,
    jsonb_build_object('outcome', _outcome, 'due', _due, 'evidence_kind', _evidence_kind, 'evidence_ref', CASE WHEN c.classification = 'standard' THEN ref END));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.work_correct(_case uuid, _summary text DEFAULT NULL, _tier text DEFAULT NULL, _reason text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.work_cases; uid uuid := auth.uid();
BEGIN
  SELECT * INTO c FROM public.work_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF c.classification = 'standard' AND (public.work_sensitive_text(_summary) OR public.work_sensitive_text(_reason)) THEN
    PERFORM public.work_restrict_linked(_case,'quarantine'); RETURN true;
  END IF;
  _summary := public.work_redact_text(_summary); _reason := public.work_redact_text(_reason);
  IF c.classification <> 'standard'  AND _summary IS NOT NULL THEN RAISE EXCEPTION 'restricted_case' USING ERRCODE = '42501'; END IF;
  IF _tier IS NOT NULL AND _tier NOT IN ('critical','urgent','callback','regular','support','info') THEN RAISE EXCEPTION 'unknown_tier' USING ERRCODE = '22023'; END IF;
  IF length(COALESCE(_summary,'')) > 600 OR length(COALESCE(_reason,'')) > 120 THEN RAISE EXCEPTION 'too_long' USING ERRCODE = '22023'; END IF;
  UPDATE public.work_cases SET
    summary = COALESCE(NULLIF(btrim(_summary),''), summary),
    summary_source = CASE WHEN NULLIF(btrim(COALESCE(_summary,'')),'') IS NOT NULL THEN 'staff' ELSE summary_source END,
    tier = COALESCE(_tier, tier), reason = COALESCE(NULLIF(btrim(_reason),''), reason), ambiguous = false WHERE id = _case;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'corrected', 'staff', now(), uid, jsonb_build_object('tier_from', c.tier, 'tier_to', COALESCE(_tier, c.tier)));
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.work_merge_cases(_keep uuid, _other uuid) RETURNS boolean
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
  UPDATE public.work_cases SET merged_into = _keep, state = 'lost', reason = 'Merged into ' || a.reference, next_action_due_at = NULL WHERE id = _other;
  INSERT INTO public.work_events(case_id,source,source_event_id,kind,actor,occurred_at,staff_id,meta)
    VALUES (_keep,'staff',gen_random_uuid()::text,'merged','staff',now(),uid,jsonb_build_object('from',_other,'owner_retained',a.owner_id));
  RETURN true;
END $$;

CREATE OR REPLACE VIEW public.work_queue WITH (security_invoker = true) AS
SELECT c.id, c.reference, c.queue, c.classification, c.origin, c.channels, c.website_handoff, c.origin_hint, c.lead_id, c.owner_id, c.display_name, c.reason, c.intent, c.tier, c.state, c.sales_suppressed, c.ambiguous, c.ambiguity_note, c.received_at, c.last_inbound_at, c.first_response_due_at, c.supervisor_due_at, c.management_due_at, c.first_human_response_at, c.attempts, c.next_action, c.next_action_due_at, c.promised_at, c.escalation_level, c.out_of_hours, c.coverage_gap, c.departure_at, c.milestones, c.evidence_refs, c.summary, c.summary_source, c.summary_event_count, c.hello_channel_id, c.thread_keys, c.phone_tail, c.has_phone, c.has_email, c.resolved_at, c.resolution_kind, c.resolution_ref, c.created_at, c.updated_at, d.due_at,
  (d.due_at IS NOT NULL AND d.due_at < now()) AS overdue,
  CASE
    WHEN c.state IN ('resolved','lost','suppressed') THEN 'done'
    WHEN (d.due_at IS NOT NULL AND d.due_at <= now() + interval '15 minutes') OR c.tier IN ('critical','urgent') OR c.escalation_level > 0 THEN 'now'
    WHEN d.due_at IS NOT NULL AND d.due_at < ((date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + interval '1 day') AT TIME ZONE 'Asia/Kolkata') THEN 'today'
    ELSE 'later'
  END AS bucket,
  (CASE WHEN c.state IN ('resolved','lost','suppressed') THEN 9000 ELSE 0 END
   + CASE WHEN d.due_at IS NOT NULL AND d.due_at < now() THEN 0 ELSE 100 END
   + CASE c.tier WHEN 'critical' THEN 0 WHEN 'urgent' THEN 10 WHEN 'callback' THEN 20 WHEN 'regular' THEN 30 WHEN 'support' THEN 40 ELSE 50 END
   - LEAST(c.escalation_level,3)) AS sort_rank, c.merged_into
FROM public.work_cases c
CROSS JOIN LATERAL (SELECT CASE WHEN c.state IN ('resolved','lost','suppressed') THEN NULL
  ELSE COALESCE(c.next_action_due_at, CASE WHEN c.first_human_response_at IS NULL THEN c.first_response_due_at END) END AS due_at) d;

CREATE OR REPLACE FUNCTION public.work_overview() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'now', count(*) FILTER (WHERE bucket = 'now' AND owner_id = auth.uid()),
    'today', count(*) FILTER (WHERE bucket = 'today' AND owner_id = auth.uid()),
    'later', count(*) FILTER (WHERE bucket = 'later' AND owner_id = auth.uid()),
    'overdue', count(*) FILTER (WHERE overdue AND owner_id = auth.uid()),
    'new_unique_today', count(*) FILTER (WHERE merged_into IS NULL AND NOT ambiguous AND received_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')),
    'possible_duplicates', count(*) FILTER (WHERE ambiguous AND bucket <> 'done'),
    'outstanding', count(*) FILTER (WHERE bucket <> 'done'),
    'restricted', public.work_restricted_summary())
  FROM public.work_queue
$$;

CREATE OR REPLACE FUNCTION public.work_website_feed(_since timestamptz, _limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(r ORDER BY r->>'created_at',r->>'lead_id'), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('lead_id', l.id, 'created_at', r.contact_at, 'source_type', l.lead_source_type, 'owner_id', l.assigned_to,
      'name', l.full_name, 'message', l.message, 'phone', l.mobile_number, 'email', l.email, 'insurance', l.insurance_flag, 'emi', l.emi_flag,
      'origin_hint', l.metadata_json->>'enquiry_origin', 'reference', j.reference, 'opted_in', j.opted_in,
      'accepted_at', j.accepted_at, 'brief_at', t.brief_at, 'reply_at', t.reply_at, 'wa_ticket', t.wa_ticket, 'phase', t.phase) AS r
    FROM public.work_website_receipts r JOIN public.leads l ON l.id = r.lead_id
    LEFT JOIN private.website_hello_jobs j ON j.lead_id = l.id
    LEFT JOIN private.website_desk_tasks t ON t.lead_id = l.id
    WHERE (r.contact_at >= _since OR t.brief_at >= _since OR t.reply_at >= _since OR j.accepted_at >= _since)
      AND l.import_batch_id IS NULL AND public.work_public_source(l.lead_source_type::text,l.lead_source_page)
    ORDER BY r.contact_at,l.id LIMIT LEAST(GREATEST(_limit,1),500)) x
$$;


