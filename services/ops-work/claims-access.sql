-- My work release candidate: every approved Ops user can see and act on claims from safe facts only. Additive: nobody is granted anything here, nothing is deleted,
-- and no source, worker, AI or schedule is turned on.

-- 1. Who is who. Being listed is not enough: the person must still be an active Ops user every single time.
CREATE FUNCTION public.work_claims_member(_uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(_uid IS NOT NULL AND public.is_ops_member(_uid)
    AND EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = _uid)
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _uid AND p.status = 'active'), false)
$$;
-- Reading a stored case, its history and its promises directly. Claims, quarantine and private rows are for the verified owner only; staff get claims through the safe list below.
CREATE OR REPLACE FUNCTION public.can_view_work_case(_uid uuid, _owner uuid, _classification text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(_uid IS NOT NULL AND _classification IN ('standard','private','claims','quarantine')
    AND public.is_ops_member(_uid)
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _uid AND p.status = 'active')
    AND CASE WHEN _classification = 'standard' THEN public.can_view_lead(_uid, _owner) ELSE _uid = public.work_private_owner() END, false)
$$;
-- Working a case: whoever may read it, plus the assigned handler of a claim.
CREATE FUNCTION public.work_can_act(_uid uuid, _owner uuid, _classification text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(public.can_view_work_case(_uid, _owner, _classification)
    OR (_classification = 'claims' AND _owner = _uid AND public.work_claims_member(_uid)), false)
$$;
CREATE FUNCTION public.work_claims_members() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.user_id FROM public.work_claims_staff s WHERE public.work_claims_member(s.user_id)
$$;
REVOKE EXECUTE ON FUNCTION public.work_claims_member(uuid), public.work_can_act(uuid,uuid,text), public.work_claims_members() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_claims_members() TO service_role;

-- 2. The safe claims list. Built from an allow-list, so a column added later stays hidden. Contact, chat, references in the message, notes and thread links are never in it.
CREATE FUNCTION public.work_claims_safe() RETURNS SETOF public.work_cases LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (jsonb_populate_record(NULL::public.work_cases, jsonb_build_object(
    'id', c.id, 'reference', c.reference, 'queue', 'claims', 'classification', 'claims', 'origin', c.origin, 'source_key', c.source_key, 'channels', c.channels,
    'owner_id', c.owner_id, 'display_name', 'Claim',
    'reason', CASE WHEN c.reason IN ('Claim — disputes a rejection','Claim — asks about settlement','Claim — asks for status','Claim — new claim to register','Claim — documents to review','Claim — needs review','Claim — moved here by hand') THEN c.reason ELSE 'Claim — needs review' END, 'intent', 'claim',
    'summary', CASE WHEN c.origin = 'email' AND c.summary_source = 'rules' THEN c.summary END, 'summary_source', CASE WHEN c.origin = 'email' AND c.summary_source = 'rules' THEN 'rules' END,
    'summary_event_count', 0, 'tier', c.tier, 'state', c.state, 'website_handoff', false, 'sales_suppressed', c.sales_suppressed, 'ambiguous', false,
    'received_at', c.received_at, 'last_inbound_at', c.last_inbound_at, 'first_response_due_at', c.first_response_due_at, 'supervisor_due_at', c.supervisor_due_at,
    'management_due_at', c.management_due_at, 'first_human_response_at', c.first_human_response_at, 'attempts', c.attempts, 'next_action', c.next_action,
    'next_action_due_at', c.next_action_due_at, 'promised_at', c.promised_at, 'escalation_level', c.escalation_level, 'escalation_reason', c.escalation_reason,
    'out_of_hours', c.out_of_hours, 'coverage_gap', c.coverage_gap, 'historic', c.historic, 'milestones', '[]'::jsonb, 'evidence_refs', '[]'::jsonb, 'thread_keys', '[]'::jsonb,
    'has_phone', c.has_phone AND c.owner_id = auth.uid(), 'has_email', c.has_email AND c.owner_id = auth.uid(),
    'resolved_at', c.resolved_at, 'merged_into', c.merged_into, 'created_at', c.created_at, 'updated_at', c.updated_at))).*
  FROM public.work_cases c
  WHERE c.in_scope AND c.classification = 'claims' AND public.work_claims_member(auth.uid()) AND auth.uid() IS DISTINCT FROM public.work_private_owner()
$$;
CREATE FUNCTION public.work_claim_last_reply(_case uuid) RETURNS timestamptz LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT max(e.occurred_at) FROM public.work_events e JOIN public.work_cases c ON c.id = e.case_id
  WHERE e.case_id = _case AND c.in_scope AND c.classification = 'claims' AND (auth.uid() = public.work_private_owner() OR public.work_claims_member(auth.uid()))
    AND e.actor = 'staff' AND (e.kind = 'staff_message' OR (e.kind = 'outcome' AND (e.meta->>'outcome') IN ('connected','call_later','quote_shared','resolved')))
$$;
-- History and promises of a claim for the handler and the owner; other claims staff get neither.
CREATE FUNCTION public.work_claim_detail(_case uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.work_cases; uid uuid := auth.uid();
BEGIN
  SELECT * INTO c FROM public.work_cases WHERE id = _case AND in_scope AND classification = 'claims';
  IF NOT FOUND OR NOT (public.work_can_act(uid, c.owner_id, c.classification) OR public.work_claims_member(uid)) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF NOT public.work_can_act(uid, c.owner_id, c.classification) THEN RETURN jsonb_build_object('events', '[]'::jsonb, 'commitments', '[]'::jsonb); END IF;
  RETURN jsonb_build_object(
    'events', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'actor', e.actor, 'occurred_at', e.occurred_at, 'meta', jsonb_strip_nulls(jsonb_build_object('outcome', e.meta->'outcome')))
      ORDER BY e.occurred_at DESC) FROM (SELECT * FROM public.work_events WHERE case_id = _case ORDER BY occurred_at DESC LIMIT 100) e), '[]'::jsonb),
    'commitments', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'text', 'Promised follow-up', 'due_at', t.due_at, 'state', t.state) ORDER BY t.due_at) FROM public.work_commitments t WHERE t.case_id = _case), '[]'::jsonb));
END $$;
REVOKE EXECUTE ON FUNCTION public.work_claims_safe(), public.work_claim_last_reply(uuid), public.work_claim_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_claims_safe(), public.work_claim_last_reply(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.work_claim_detail(uuid) TO authenticated;

-- Message thread links are for the server only, on every case. All other columns stay readable exactly where the row itself is.
REVOKE SELECT ON public.work_cases FROM authenticated;
GRANT SELECT (id, reference, queue, classification, origin, channels, website_handoff, origin_hint, lead_id, owner_id, display_name, reason, intent, tier, state, sales_suppressed, ambiguous, ambiguity_note, received_at, last_inbound_at, first_response_due_at, supervisor_due_at, management_due_at, first_human_response_at, attempts, next_action, next_action_due_at, promised_at, escalation_level, out_of_hours, coverage_gap, departure_at, milestones, evidence_refs, summary, summary_source, summary_event_count, hello_channel_id, phone_tail, has_phone, has_email, resolved_at, resolution_kind, resolution_ref, created_at, updated_at, merged_into, source_key, historic, escalation_reason, in_scope) ON public.work_cases TO authenticated;

-- 3. One list for the inbox, the counts and the team view: rows the person may read, plus safe claims.
CREATE OR REPLACE VIEW public.work_queue WITH (security_invoker = true) AS
SELECT c.id,
    c.reference,
    c.queue,
    c.classification,
    c.origin,
    c.channels,
    c.website_handoff,
    c.origin_hint,
    c.lead_id,
    c.owner_id,
    c.display_name,
    c.reason,
    c.intent,
    c.tier,
    c.state,
    c.sales_suppressed,
    c.ambiguous,
    c.ambiguity_note,
    c.received_at,
    c.last_inbound_at,
    c.first_response_due_at,
    c.supervisor_due_at,
    c.management_due_at,
    c.first_human_response_at,
    c.attempts,
    c.next_action,
    c.next_action_due_at,
    c.promised_at,
    c.escalation_level,
    c.out_of_hours,
    c.coverage_gap,
    c.departure_at,
    c.milestones,
    c.evidence_refs,
    c.summary,
    c.summary_source,
    c.summary_event_count,
    c.hello_channel_id,
    '{}'::text[] AS thread_keys,
    c.phone_tail,
    c.has_phone,
    c.has_email,
    c.resolved_at,
    c.resolution_kind,
    c.resolution_ref,
    c.created_at,
    c.updated_at,
    d.due_at,
    ((d.due_at IS NOT NULL) AND (d.due_at < now())) AS overdue,
        CASE
            WHEN (c.state = ANY (ARRAY['resolved'::text, 'lost'::text, 'suppressed'::text])) THEN 'done'::text
            WHEN (c.historic AND c.next_action_due_at IS NULL) THEN 'older'::text
            WHEN (((d.due_at IS NOT NULL) AND (d.due_at <= (now() + '00:15:00'::interval))) OR (c.tier = ANY (ARRAY['critical'::text, 'urgent'::text])) OR (c.escalation_level > 0) OR (c.escalation_reason IS NOT NULL)) THEN 'now'::text
            WHEN ((d.due_at IS NOT NULL) AND (d.due_at < ((date_trunc('day'::text, (now() AT TIME ZONE 'Asia/Kolkata'::text)) + '1 day'::interval) AT TIME ZONE 'Asia/Kolkata'::text))) THEN 'today'::text
            ELSE 'later'::text
        END AS bucket,
    (((
        CASE
            WHEN (c.state = ANY (ARRAY['resolved'::text, 'lost'::text, 'suppressed'::text])) THEN 9000
            WHEN c.historic THEN 1000
            ELSE 0
        END +
        CASE
            WHEN ((d.due_at IS NOT NULL) AND (d.due_at < now())) THEN 0
            ELSE 100
        END) +
        CASE c.tier
            WHEN 'critical'::text THEN 0
            WHEN 'urgent'::text THEN 10
            WHEN 'callback'::text THEN 20
            WHEN 'regular'::text THEN 30
            WHEN 'support'::text THEN 40
            ELSE 50
        END) - LEAST(c.escalation_level, 3)) AS sort_rank,
    c.merged_into,
    c.source_key,
    CASE WHEN c.classification = 'claims' THEN public.work_claim_last_reply(c.id) ELSE h.last_human_response_at END AS last_human_response_at,
    c.historic,
    c.escalation_reason,
    (c.state <> ALL (ARRAY['resolved'::text, 'lost'::text, 'suppressed'::text]) AND NOT (c.historic AND c.next_action_due_at IS NULL)
      AND (c.escalation_level > 0 OR c.escalation_reason IS NOT NULL OR c.tier IN ('critical','urgent'))) AS is_escalated
   FROM (((SELECT w.id, w.reference, w.queue, w.classification, w.origin, w.channels, w.website_handoff, w.origin_hint, w.lead_id, w.owner_id, w.display_name, w.reason, w.intent, w.tier, w.state, w.sales_suppressed, w.ambiguous, w.ambiguity_note, w.received_at, w.last_inbound_at, w.first_response_due_at, w.supervisor_due_at, w.management_due_at, w.first_human_response_at, w.attempts, w.next_action, w.next_action_due_at, w.promised_at, w.escalation_level, w.out_of_hours, w.coverage_gap, w.departure_at, w.milestones, w.evidence_refs, w.summary, w.summary_source, w.summary_event_count, w.hello_channel_id, w.phone_tail, w.has_phone, w.has_email, w.resolved_at, w.resolution_kind, w.resolution_ref, w.created_at, w.updated_at, w.merged_into, w.source_key, w.historic, w.escalation_reason FROM public.work_cases w WHERE w.in_scope
     UNION ALL SELECT w.id, w.reference, w.queue, w.classification, w.origin, w.channels, w.website_handoff, w.origin_hint, w.lead_id, w.owner_id, w.display_name, w.reason, w.intent, w.tier, w.state, w.sales_suppressed, w.ambiguous, w.ambiguity_note, w.received_at, w.last_inbound_at, w.first_response_due_at, w.supervisor_due_at, w.management_due_at, w.first_human_response_at, w.attempts, w.next_action, w.next_action_due_at, w.promised_at, w.escalation_level, w.out_of_hours, w.coverage_gap, w.departure_at, w.milestones, w.evidence_refs, w.summary, w.summary_source, w.summary_event_count, w.hello_channel_id, w.phone_tail, w.has_phone, w.has_email, w.resolved_at, w.resolution_kind, w.resolution_ref, w.created_at, w.updated_at, w.merged_into, w.source_key, w.historic, w.escalation_reason FROM public.work_claims_safe() w) c
     CROSS JOIN LATERAL ( SELECT
                CASE
                    WHEN (c.state = ANY (ARRAY['resolved'::text, 'lost'::text, 'suppressed'::text])) THEN NULL::timestamp with time zone
                    ELSE COALESCE(c.next_action_due_at,
                    CASE
                        WHEN (c.first_human_response_at IS NULL) THEN c.first_response_due_at
                        ELSE NULL::timestamp with time zone
                    END)
                END AS due_at) d)
     CROSS JOIN LATERAL ( SELECT max(e.occurred_at) AS last_human_response_at FROM public.work_events e
        WHERE e.case_id = c.id AND e.actor = 'staff' AND (e.kind = 'staff_message' OR (e.kind = 'outcome' AND (e.meta->>'outcome') IN ('connected','call_later','quote_shared','resolved')))) h);

CREATE OR REPLACE FUNCTION public.work_restricted_summary() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN auth.uid() = public.work_private_owner() THEN (SELECT jsonb_build_object('open', count(*), 'unowned', count(*) FILTER (WHERE owner_id IS NULL),
      'quarantined', count(*) FILTER (WHERE classification = 'quarantine'), 'authorised_staff', (SELECT count(*) FROM public.work_claims_members()))
      FROM public.work_scoped_cases WHERE classification <> 'standard' AND state NOT IN ('resolved','lost','suppressed'))
    WHEN public.work_claims_member(auth.uid()) THEN (SELECT jsonb_build_object('open', count(*), 'unowned', count(*) FILTER (WHERE owner_id IS NULL))
      FROM public.work_scoped_cases WHERE classification = 'claims' AND state NOT IN ('resolved','lost','suppressed')) END
$$;

-- 4. Actions. Take an unassigned claim: one statement, one winner.
CREATE FUNCTION public.work_take_claim(_case uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF NOT (public.work_claims_member(uid) OR COALESCE(uid = public.work_private_owner(), false))
    OR NOT EXISTS (SELECT 1 FROM public.work_scoped_cases WHERE id = _case AND classification = 'claims') THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  UPDATE public.work_scoped_cases SET owner_id = uid WHERE id = _case AND classification = 'claims' AND owner_id IS NULL AND merged_into IS NULL AND state NOT IN ('resolved','lost','suppressed');
  IF NOT FOUND THEN RAISE EXCEPTION 'already_taken' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'taken', 'staff', now(), uid, '{}'::jsonb);
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_take_claim(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_take_claim(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.work_reassign(_case uuid, _owner uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c public.work_scoped_cases; uid uuid := auth.uid(); is_admin boolean; level text;
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  is_admin := public.has_role(uid,'super_admin') OR public.has_role(uid,'admin');
  IF NOT (is_admin OR (public.has_role(uid,'team_supervisor') AND (_owner = uid OR public.is_supervisor_of(uid, _owner)))) THEN
    RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF NOT public.is_ops_member(_owner) OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _owner AND p.status = 'active') THEN
    RAISE EXCEPTION 'owner_unavailable' USING ERRCODE = '22023'; END IF;
  -- Anything that is not ordinary team work is handed over by the verified owner alone, and what is shared is the fixed facts and the contact.
  level := c.classification;
  IF c.classification <> 'standard' AND uid IS DISTINCT FROM public.work_private_owner() THEN RAISE EXCEPTION 'owner_only' USING ERRCODE = '42501'; END IF;
  IF c.classification <> 'standard' AND _owner IS DISTINCT FROM uid THEN
    IF c.classification = 'quarantine' THEN RAISE EXCEPTION 'choose_queue_first' USING ERRCODE = '22023'; END IF;
    IF c.queue = 'claims' THEN
      IF NOT public.work_claims_member(_owner) THEN RAISE EXCEPTION 'owner_not_authorised' USING ERRCODE = '42501'; END IF;
      level := 'claims';
    ELSIF c.queue IN ('support','issuance') THEN level := 'standard';
    ELSE RAISE EXCEPTION 'choose_support_or_issuance_first' USING ERRCODE = '22023'; END IF;
  END IF;
  IF c.owner_id IS NOT DISTINCT FROM _owner THEN RETURN false; END IF;
  UPDATE public.work_scoped_cases SET owner_id = _owner, classification = level WHERE id = _case;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'reassigned', 'staff', now(), uid, jsonb_build_object('from', c.owner_id, 'to', _owner, 'shared', level <> c.classification));
  RETURN true;
END $function$;

-- Moving work into Claims takes it out of the old team at once and leaves it for the claims team to take. A private case stays private until the owner,
-- seeing it already in Claims, shares it. Only the owner takes a claim out, and it then stays with the owner.
CREATE OR REPLACE FUNCTION public.work_move(_case uuid, _queue text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.work_scoped_cases; uid uuid := auth.uid(); mine boolean := COALESCE(auth.uid() = public.work_private_owner(), false); level text;
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification)
    OR NOT (mine OR public.has_role(uid,'super_admin') OR public.has_role(uid,'admin') OR public.has_role(uid,'team_supervisor')) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF _queue IS NULL OR _queue NOT IN ('claims','support','issuance') THEN RAISE EXCEPTION 'unknown_queue' USING ERRCODE = '22023'; END IF;
  IF c.state IN ('resolved','lost','suppressed') THEN RAISE EXCEPTION 'case_closed' USING ERRCODE = '22023'; END IF;
  IF _queue = 'claims' THEN
    level := CASE WHEN c.classification = 'private' AND c.queue <> 'claims' THEN 'private' ELSE 'claims' END;
    IF c.classification = 'claims' THEN RETURN false; END IF;
    UPDATE public.work_scoped_cases SET queue = 'claims', classification = level, intent = 'claim',
      reason = CASE WHEN c.classification = 'private' AND c.queue = 'claims' THEN c.reason ELSE 'Claim — moved here by hand' END,
      summary = CASE WHEN c.classification = 'private' AND c.queue = 'claims' THEN c.summary END, summary_source = CASE WHEN c.classification = 'private' AND c.queue = 'claims' THEN c.summary_source END,
      display_name = CASE WHEN level = 'claims' THEN 'Claim' ELSE c.display_name END, ambiguous = false, ambiguity_note = NULL, evidence_refs = '{}',
      owner_id = CASE WHEN level = 'private' THEN public.work_private_owner() WHEN c.classification = 'standard' AND public.work_claims_member(c.owner_id) THEN c.owner_id END WHERE id = _case;
    PERFORM public.work_scrub_case(_case);
  ELSE
    UPDATE public.work_scoped_cases SET queue = _queue, classification = CASE WHEN c.classification = 'standard' THEN 'standard' ELSE 'private' END,
      owner_id = CASE WHEN c.classification = 'standard' THEN c.owner_id ELSE public.work_private_owner() END, ambiguous = false, ambiguity_note = NULL WHERE id = _case;
  END IF;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'moved', 'staff', now(), uid, jsonb_build_object('from', c.queue, 'to', _queue));
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.work_contact(_case uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c public.work_scoped_cases; k public.work_contacts; uid uuid := auth.uid();
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id = _case;
  IF NOT FOUND OR NOT public.work_can_act(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  SELECT * INTO k FROM public.work_contacts WHERE case_id = _case;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'contact_opened', 'staff', now(), uid, jsonb_build_object('verified_call', false));
  RETURN jsonb_build_object('phone', k.phone, 'email', k.email, 'hello_channel_id', c.hello_channel_id);
END $function$;

CREATE OR REPLACE FUNCTION public.work_commitment_update(_id uuid, _state text DEFAULT NULL::text, _due timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t public.work_commitments; c public.work_scoped_cases; uid uuid := auth.uid();
BEGIN
  SELECT * INTO t FROM public.work_commitments WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM public.work_scoped_cases WHERE id = t.case_id;
  IF NOT public.work_can_act(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF _state IS NOT NULL AND _state NOT IN ('fulfilled','cancelled') THEN RAISE EXCEPTION 'unknown_state' USING ERRCODE = '22023'; END IF;
  IF _state IS NULL AND (_due IS NULL OR _due <= now()) THEN RAISE EXCEPTION 'next_action_time_required' USING ERRCODE = '22023'; END IF;
  IF _state IS NOT NULL THEN
    UPDATE public.work_scoped_cases SET promised_at=CASE WHEN promised_at=t.due_at THEN NULL ELSE promised_at END,
      next_action_due_at=CASE WHEN next_action_due_at=t.due_at THEN NULL ELSE next_action_due_at END WHERE id=t.case_id;
    UPDATE public.work_commitments SET state = _state, verified_at = CASE WHEN _state = 'fulfilled' THEN now() END WHERE id = _id;
  ELSE
    UPDATE public.work_commitments SET due_at = _due, state = 'open', reminded_at = NULL, missed_at = NULL, escalated_at = NULL, verified_at = NULL WHERE id = _id;
    UPDATE public.work_scoped_cases SET promised_at = _due, next_action_due_at = _due WHERE id = t.case_id;
  END IF;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (t.case_id, 'staff', gen_random_uuid()::text, 'commitment_updated', 'staff', now(), uid, jsonb_build_object('state', _state, 'due', _due));
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.work_correct(_case uuid, _summary text DEFAULT NULL::text, _tier text DEFAULT NULL::text, _reason text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c public.work_scoped_cases; uid uuid := auth.uid();
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT public.work_can_act(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF c.classification = 'standard' AND (public.work_sensitive_text(_summary) OR public.work_sensitive_text(_reason)) THEN
    PERFORM public.work_restrict_linked(_case,'quarantine'); RETURN true;
  END IF;
  _summary := public.work_redact_text(_summary); _reason := public.work_redact_text(_reason);
  IF c.classification <> 'standard' AND (_summary IS NOT NULL OR _reason IS NOT NULL) THEN RAISE EXCEPTION 'restricted_case' USING ERRCODE = '42501'; END IF;
  IF _tier IS NOT NULL AND _tier NOT IN ('critical','urgent','callback','regular','support','info') THEN RAISE EXCEPTION 'unknown_tier' USING ERRCODE = '22023'; END IF;
  IF length(COALESCE(_summary,'')) > 600 OR length(COALESCE(_reason,'')) > 120 THEN RAISE EXCEPTION 'too_long' USING ERRCODE = '22023'; END IF;
  UPDATE public.work_scoped_cases SET
    summary = COALESCE(NULLIF(btrim(_summary),''), summary),
    summary_source = CASE WHEN NULLIF(btrim(COALESCE(_summary,'')),'') IS NOT NULL THEN 'staff' ELSE summary_source END,
    tier = COALESCE(_tier, tier), reason = COALESCE(NULLIF(btrim(_reason),''), reason), ambiguous = false WHERE id = _case;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'corrected', 'staff', now(), uid, jsonb_build_object('tier_from', c.tier, 'tier_to', COALESCE(_tier, c.tier)));
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.work_verify_evidence(_case uuid, _kind text, _reference text, _proof text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c public.work_scoped_cases; uid uuid:=auth.uid(); ref text:=upper(btrim(_reference));
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id=_case FOR UPDATE;
  IF NOT FOUND OR NOT public.work_can_act(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
  IF _kind NOT IN ('booking','policy','request') OR ref !~ '^[A-Z0-9][A-Z0-9-]{5,40}$' OR length(btrim(COALESCE(_proof,'')))<5 OR length(_proof)>200 THEN
    RAISE EXCEPTION 'checked_evidence_required' USING ERRCODE='22023'; END IF;
  IF c.classification='standard' AND public.work_sensitive_text(_proof) THEN
    PERFORM public.work_restrict_linked(_case,'quarantine'); RETURN false;
  END IF;
  INSERT INTO public.work_links(case_id,key_hash,kind) VALUES(_case,encode(extensions.digest('reference:'||ref,'sha256'),'hex'),'reference') ON CONFLICT DO NOTHING;
  IF c.classification='standard' AND NOT (ref=ANY(c.evidence_refs)) THEN UPDATE public.work_scoped_cases SET evidence_refs=evidence_refs||ref WHERE id=_case; END IF;
  INSERT INTO public.work_events(case_id,source,source_event_id,kind,actor,occurred_at,staff_id,meta)
    VALUES(_case,'staff',gen_random_uuid()::text,'evidence_checked','staff',now(),uid,
      CASE WHEN c.classification='standard' THEN jsonb_build_object('kind',_kind,'reference',ref,'proof',public.work_redact_text(_proof)) ELSE '{}'::jsonb END);
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.work_record_outcome(_case uuid, _outcome text, _note text DEFAULT NULL::text, _due timestamp with time zone DEFAULT NULL::timestamp with time zone, _evidence_kind text DEFAULT NULL::text, _evidence_ref text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c public.work_scoped_cases; uid uuid := auth.uid(); note text := NULLIF(btrim(COALESCE(_note,'')),''); ref text := NULLIF(btrim(COALESCE(_evidence_ref,'')),'');
  target uuid;
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT (public.work_can_act(uid, c.owner_id, c.classification)
    OR (_outcome = 'escalate' AND c.classification = 'claims' AND public.work_claims_member(uid))) THEN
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
    UPDATE public.work_scoped_cases SET state = 'resolved', resolved_at = now(), resolution_kind = _evidence_kind, resolution_ref = ref,
      milestones = CASE WHEN _evidence_kind = ANY(milestones) THEN milestones ELSE milestones || _evidence_kind END,
      next_action_due_at = NULL, first_human_response_at = COALESCE(first_human_response_at, now()) WHERE id = _case;
    UPDATE public.work_commitments SET state = 'cancelled' WHERE case_id = _case AND state = 'open';
  ELSIF _outcome = 'lost' THEN
    -- No free text is kept on a claim, so a claim is closed as lost by the owner only.
    IF c.classification = 'claims' AND uid IS DISTINCT FROM public.work_private_owner() THEN RAISE EXCEPTION 'owner_only' USING ERRCODE = '42501'; END IF;
    IF note IS NULL OR length(note) < 3 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
    UPDATE public.work_scoped_cases SET state = 'lost', next_action_due_at = NULL WHERE id = _case;
    UPDATE public.work_commitments SET state = 'cancelled' WHERE case_id = _case AND state = 'open';
  ELSIF _outcome = 'escalate' THEN
    IF c.classification = 'standard' AND (note IS NULL OR length(note) < 3) THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
    UPDATE public.work_scoped_cases SET escalation_level = GREATEST(escalation_level, 2) WHERE id = _case;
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
    ELSIF c.classification = 'claims' AND public.work_private_owner() IS NOT NULL THEN
      INSERT INTO public.work_alerts (case_id, recipient_id, audience, kind, body, dedupe_key)
      VALUES (_case, public.work_private_owner(), 'management', 'manual_escalation', 'Claim ' || c.reference || ' escalated by staff', 'manual:' || _case || ':' || to_char(now(),'YYYYMMDDHH24'))
      ON CONFLICT DO NOTHING;
    END IF;
  ELSE
    UPDATE public.work_scoped_cases SET
      state = CASE WHEN _outcome = 'quote_shared' THEN 'waiting_customer' ELSE 'in_progress' END,
      attempts = attempts + CASE WHEN _outcome = 'no_answer' THEN 1 ELSE 0 END,
      first_human_response_at = CASE WHEN _outcome IN ('connected','call_later','quote_shared') THEN COALESCE(first_human_response_at, now()) ELSE first_human_response_at END,
      milestones = CASE WHEN _outcome = 'quote_shared' AND NOT ('quote_shared' = ANY(milestones)) THEN milestones || 'quote_shared'::text ELSE milestones END,
      promised_at = CASE WHEN _outcome = 'call_later' THEN _due ELSE promised_at END,
      next_action_due_at = _due WHERE id = _case;
    IF _outcome = 'call_later' THEN
      UPDATE public.work_commitments SET state = 'cancelled' WHERE case_id = _case AND state = 'open';
      INSERT INTO public.work_commitments (case_id, text, due_at, source, created_by) VALUES (_case, CASE WHEN c.classification = 'standard' THEN COALESCE(note,'Call back as promised') ELSE 'Promised call' END, _due, 'staff', uid);
    END IF;
  END IF;

  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, snippet, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'outcome', 'staff', now(), uid,
    CASE WHEN c.classification = 'standard' THEN note END,
    jsonb_build_object('outcome', _outcome, 'due', _due, 'evidence_kind', _evidence_kind, 'evidence_ref', CASE WHEN c.classification = 'standard' THEN ref END));
  RETURN jsonb_build_object('ok', true);
END $function$;

CREATE OR REPLACE FUNCTION public.work_restrict_linked(_case uuid, _level text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE target uuid; c public.work_cases;
BEGIN
  IF _level NOT IN ('claims','quarantine') THEN RAISE EXCEPTION 'bad_classification'; END IF;
  FOR target IN SELECT DISTINCT l.case_id FROM public.work_links l WHERE l.kind <> 'contact' AND l.key_hash IN
    (SELECT key_hash FROM public.work_links WHERE case_id = _case AND kind <> 'contact') UNION SELECT _case
  LOOP
    SELECT * INTO c FROM public.work_cases WHERE id = target FOR UPDATE;
    CONTINUE WHEN c.classification = 'private'; -- already owner-only, which is stricter
    UPDATE public.work_cases SET classification = CASE WHEN classification = 'claims' OR _level = 'claims' THEN 'claims' ELSE 'quarantine' END,
      queue = CASE WHEN _level = 'claims' OR classification = 'claims' THEN 'claims' ELSE queue END, display_name = CASE WHEN _level = 'claims' OR classification = 'claims' THEN 'Claim' ELSE 'Restricted case' END,
      reason = CASE WHEN _level = 'claims' OR classification = 'claims' THEN 'Claim — needs review' ELSE 'Restricted — owner review' END, intent = CASE WHEN _level = 'claims' OR classification = 'claims' THEN 'claim' ELSE 'restricted' END,
      summary = NULL, summary_source = NULL, origin_hint = NULL, ambiguity_note = NULL, evidence_refs = '{}',
      owner_id = CASE WHEN _level = 'claims' OR classification = 'claims' THEN CASE WHEN public.work_claims_member(c.owner_id) THEN c.owner_id END ELSE public.work_private_owner() END WHERE id = target;
    PERFORM public.work_scrub_case(target);
  END LOOP;
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.work_privatise_linked(_case uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE target uuid;
BEGIN
  FOR target IN WITH RECURSIVE linked(id) AS (
    SELECT _case UNION
    SELECT b.case_id FROM linked a JOIN public.work_links x ON x.case_id = a.id AND x.kind IN ('thread','reference')
      JOIN public.work_links b ON b.key_hash = x.key_hash AND b.kind = x.kind
  ) SELECT id FROM linked
  LOOP
    -- A linked claim already holds fixed safe facts only, so it stays with the claims team.
    CONTINUE WHEN target <> _case AND EXISTS (SELECT 1 FROM public.work_cases k WHERE k.id = target AND k.classification = 'claims');
    UPDATE public.work_cases SET classification = 'private', owner_id = public.work_private_owner(),
      display_name = CASE WHEN origin = 'email' THEN 'Email request' ELSE 'Restricted case' END,
      summary = CASE WHEN id = _case THEN summary ELSE NULL END, summary_source = CASE WHEN id = _case THEN 'rules' ELSE NULL END,
      ambiguity_note = NULL, origin_hint = NULL, evidence_refs = '{}' WHERE id = target;
    PERFORM public.work_scrub_case(target);
  END LOOP;
  RETURN true;
END $$;

-- 5. One-time claims activation. Run once by the database operator with the exact approved list. No app role can call it, it never looks up people by itself,
-- and nobody who joins later is added. Any difference between the list and today's active Ops users stops it with nothing changed.
ALTER TABLE public.work_settings ADD COLUMN claims_activated_at timestamptz;
CREATE FUNCTION public.work_activate_claims(_users uuid[]) RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE owner_id uuid := public.work_private_owner(); n integer;
BEGIN
  LOCK TABLE public.work_claims_staff IN ACCESS EXCLUSIVE MODE;
  PERFORM 1 FROM public.work_settings WHERE id AND claims_activated_at IS NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM public.work_claims_staff) THEN RAISE EXCEPTION 'already_activated'; END IF;
  IF EXISTS (SELECT 1 FROM public.work_demo_owner) THEN RAISE EXCEPTION 'example_owner_present'; END IF;
  IF owner_id IS NULL THEN RAISE EXCEPTION 'owner_unverified'; END IF;
  IF _users IS NULL OR array_position(_users, NULL) IS NOT NULL OR cardinality(_users) <> 9 OR (SELECT count(DISTINCT u) FROM unnest(_users) u) <> 9 THEN RAISE EXCEPTION 'exactly_nine_required'; END IF;
  IF NOT owner_id = ANY(_users) THEN RAISE EXCEPTION 'owner_missing_from_list'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(_users) u WHERE NOT (public.is_ops_member(u) AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = u AND p.status = 'active'))) THEN RAISE EXCEPTION 'not_an_active_ops_user'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles p WHERE p.status = 'active' AND public.is_ops_member(p.user_id) AND NOT p.user_id = ANY(_users)) THEN RAISE EXCEPTION 'active_ops_users_changed'; END IF;
  INSERT INTO public.work_claims_staff (user_id) SELECT unnest(_users);
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE public.work_settings SET claims_activated_at = now() WHERE id;
  RETURN n;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_activate_claims(uuid[]) FROM PUBLIC, anon, authenticated, service_role;
