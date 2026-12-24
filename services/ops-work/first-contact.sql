-- Prospective contact receipts only. No backfill, sender, wake or schedule.
CREATE TABLE public.work_website_receipts (
  lead_id uuid PRIMARY KEY REFERENCES public.leads(id) ON DELETE CASCADE,
  contact_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.work_website_receipts ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.work_website_receipts TO service_role;
CREATE FUNCTION public.work_public_source(_type text, _page text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT (_type IN ('contact_form','demo_request','support_request','insurance_query') AND _page='contact')
    OR (_type='traveler_emi_enquiry' AND _page='/for-travelers')
    OR (_type='agent_quote_review' AND _page='for-travel-agents')
    OR (_type='traveler_quote_unlock' AND _page='for-travelers')
    OR (_type='integration_query' AND _page='developers')
    OR (_type IN ('sandbox_access_request','production_access_request') AND _page='integrations')
$$;
REVOKE EXECUTE ON FUNCTION public.work_public_source(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_public_source(text,text) TO service_role;
CREATE FUNCTION public.work_capture_first_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'anon' OR NEW.import_batch_id IS NOT NULL
    OR NOT public.work_public_source(NEW.lead_source_type::text,NEW.lead_source_page) THEN RETURN NEW; END IF;
  IF (NULLIF(btrim(COALESCE(NEW.mobile_number,'')),'') IS NOT NULL OR NEW.email ~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') THEN
    INSERT INTO public.work_website_receipts(lead_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_capture_first_contact() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER work_first_contact AFTER INSERT OR UPDATE OF mobile_number,email,lead_source_type ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.work_capture_first_contact();
CREATE OR REPLACE FUNCTION public.work_website_feed(_since timestamptz, _limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(r ORDER BY r->>'created_at',r->>'lead_id'), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('lead_id', l.id, 'created_at', r.contact_at, 'source_type', l.lead_source_type, 'owner_id', l.assigned_to,
      'name', l.full_name, 'phone', l.mobile_number, 'email', l.email, 'insurance', l.insurance_flag, 'emi', l.emi_flag,
      'origin_hint', l.metadata_json->>'enquiry_origin', 'reference', j.reference, 'opted_in', j.opted_in,
      'accepted_at', j.accepted_at, 'brief_at', t.brief_at, 'reply_at', t.reply_at, 'wa_ticket', t.wa_ticket, 'phase', t.phase) AS r
    FROM public.work_website_receipts r JOIN public.leads l ON l.id = r.lead_id
    LEFT JOIN private.website_hello_jobs j ON j.lead_id = l.id
    LEFT JOIN private.website_desk_tasks t ON t.lead_id = l.id
    WHERE (r.contact_at >= _since OR t.brief_at >= _since OR t.reply_at >= _since OR j.accepted_at >= _since)
      AND l.import_batch_id IS NULL AND public.work_public_source(l.lead_source_type::text,l.lead_source_page)
    ORDER BY r.contact_at,l.id LIMIT LEAST(GREATEST(_limit,1),500)) x
$$;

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
    UPDATE public.work_cases SET promised_at=NULL WHERE id=t.case_id AND promised_at=t.due_at;
    UPDATE public.work_commitments SET state = _state, verified_at = CASE WHEN _state = 'fulfilled' THEN now() END WHERE id = _id;
  ELSE
    UPDATE public.work_commitments SET due_at = _due, state = 'open', reminded_at = NULL, missed_at = NULL, escalated_at = NULL, verified_at = NULL WHERE id = _id;
    UPDATE public.work_cases SET promised_at = _due, next_action_due_at = _due WHERE id = t.case_id;
  END IF;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (t.case_id, 'staff', gen_random_uuid()::text, 'commitment_updated', 'staff', now(), uid, jsonb_build_object('state', _state, 'due', _due));
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.work_recovery() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH mine AS (
    SELECT c.*, k.contact_key FROM public.work_cases c LEFT JOIN public.work_contacts k ON k.case_id = c.id
    WHERE c.classification = 'standard' AND NOT c.sales_suppressed
      AND public.can_view_work_case(auth.uid(), c.owner_id, c.classification)
      AND NOT EXISTS (SELECT 1 FROM public.work_stops s WHERE s.contact_key = encode(extensions.digest(k.contact_key,'sha256'),'hex'))
  ), items AS (
    SELECT 1 AS ord, 'travel_48h' AS kind, id, reference, display_name, reason FROM mine
      WHERE state NOT IN ('resolved','lost','suppressed') AND departure_at BETWEEN now() AND now() + interval '48 hours'
    UNION ALL SELECT 2, 'missed_follow_up', id, reference, display_name, reason FROM mine
      WHERE state NOT IN ('resolved','lost','suppressed') AND next_action_due_at < now()
    UNION ALL SELECT 3, 'quiet_commitment', m.id, m.reference, m.display_name, m.reason FROM mine m
      WHERE m.state NOT IN ('resolved','lost','suppressed') AND EXISTS (SELECT 1 FROM public.work_commitments t WHERE t.case_id = m.id AND t.state = 'missed')
    UNION ALL SELECT 4, 'unsold_quote', id, reference, display_name, reason FROM mine
      WHERE state = 'waiting_customer' AND 'quote_shared' = ANY(milestones) AND NOT ('purchase_confirmed' = ANY(milestones))
    UNION ALL SELECT 5, 'repeat_issue', m.id, m.reference, m.display_name, m.reason FROM mine m
      WHERE m.state NOT IN ('resolved','lost','suppressed') AND m.queue = 'support' AND m.contact_key IS NOT NULL
        AND (SELECT count(*) FROM public.work_contacts k2 JOIN public.work_cases c2 ON c2.id = k2.case_id
             WHERE k2.contact_key = m.contact_key AND c2.queue = 'support' AND c2.classification = 'standard' AND c2.received_at > now() - interval '14 days') > 1
  )
  SELECT CASE WHEN public.is_ops_member(auth.uid()) THEN jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('kind',kind,'id',id,'reference',reference,'name',display_name,'reason',reason) ORDER BY ord, reference) FROM items), '[]'::jsonb),
    'unsupported', jsonb_build_array('inactive_one_time_purchasers'),
    'unsupported_reason', 'No policy or payment evidence feed is connected, so past purchasers are unknown, not zero.')
  ELSE NULL END
$$;

CREATE OR REPLACE FUNCTION public.work_team_summary() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT CASE WHEN public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'team_supervisor') THEN jsonb_build_object(
    'unassigned', (SELECT count(*) FROM public.work_queue WHERE bucket <> 'done' AND owner_id IS NULL),
    'overdue', (SELECT count(*) FROM public.work_queue WHERE overdue),
    'escalated', (SELECT count(*) FROM public.work_queue WHERE bucket <> 'done' AND escalation_level > 0),
    'coverage_gaps', (SELECT count(*) FROM public.work_queue WHERE bucket <> 'done' AND coverage_gap),
    'first_response_minutes', (SELECT round(avg(extract(epoch FROM first_human_response_at - received_at))/60) FROM public.work_cases
        WHERE first_human_response_at IS NOT NULL AND received_at > now() - interval '7 days'),
    'first_response_sample', (SELECT count(*) FROM public.work_cases WHERE first_human_response_at IS NOT NULL AND received_at > now() - interval '7 days'),
    'resolution_minutes', (SELECT round(avg(extract(epoch FROM resolved_at - received_at))/60) FROM public.work_cases
        WHERE state = 'resolved' AND received_at > now() - interval '7 days'),
    'resolution_sample', (SELECT count(*) FROM public.work_cases WHERE state = 'resolved' AND received_at > now() - interval '7 days'),
    'owners', COALESCE((SELECT jsonb_agg(o ORDER BY o->>'name') FROM (
        SELECT jsonb_build_object('owner_id', q.owner_id, 'name', COALESCE(p.full_name,'Team member'),
          'open', count(*), 'overdue', count(*) FILTER (WHERE q.overdue), 'escalated', count(*) FILTER (WHERE q.escalation_level > 0)) AS o
        FROM public.work_queue q LEFT JOIN public.profiles p ON p.user_id = q.owner_id
        WHERE q.bucket <> 'done' AND q.owner_id IS NOT NULL GROUP BY q.owner_id, p.full_name) x), '[]'::jsonb),
    'restricted', public.work_restricted_summary()) ELSE NULL END
$$;

CREATE FUNCTION public.work_safety_status() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
 SELECT jsonb_build_object('workers_enabled',(SELECT workers_enabled FROM public.work_settings WHERE id),
   'ai_enabled',(SELECT ai_enabled FROM public.work_settings WHERE id),
   'sources_enabled',(SELECT count(*) FROM public.work_sources WHERE enabled),
   'claims_staff',(SELECT count(*) FROM public.work_claims_staff),
   'leases_active',(SELECT count(*) FROM public.work_lease WHERE until_at>now()))
$$;
REVOKE EXECUTE ON FUNCTION public.work_safety_status() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.work_safety_status() TO service_role;
