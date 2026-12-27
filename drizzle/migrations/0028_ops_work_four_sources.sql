-- My work: exactly four sources. Additive only: nothing is deleted, older records stay stored but are outside this dashboard.
-- Installs no schedule and turns nothing on. Sources, workers and AI stay off.

-- 1. The four fixed sources. No other row can ever be connected or enabled, and each fixed row keeps its exact identity.
ALTER TABLE public.work_sources
  ADD COLUMN inbound_coverage text NOT NULL DEFAULT 'unverified' CHECK (inbound_coverage IN ('unverified','partial','verified')),
  ADD COLUMN reply_coverage text NOT NULL DEFAULT 'unknown' CHECK (reply_coverage IN ('unknown','partial','verified'));
UPDATE public.work_sources SET enabled = false, connected = false, label = 'Website enquiries (not part of My work)' WHERE key NOT IN ('whatsapp_8102','gmail_insurance','gmail_support','gmail_claims');
UPDATE public.work_sources SET address = '919289306006', label = 'WhatsApp inbox 8102' WHERE key = 'whatsapp_8102';
UPDATE public.work_sources SET label = 'Issuance group' WHERE key = 'gmail_insurance';
UPDATE public.work_sources SET label = 'Support group' WHERE key = 'gmail_support';
UPDATE public.work_sources SET label = 'Claims group (restricted)' WHERE key = 'gmail_claims';
ALTER TABLE public.work_sources ADD CONSTRAINT work_sources_four_fixed CHECK (CASE key
  WHEN 'whatsapp_8102' THEN kind = 'whatsapp' AND COALESCE(address,'') = '919289306006'
  WHEN 'gmail_insurance' THEN kind = 'gmail' AND COALESCE(address,'') = 'insurance@sankash.in'
  WHEN 'gmail_support' THEN kind = 'gmail' AND COALESCE(address,'') = 'support@sankash.in'
  WHEN 'gmail_claims' THEN kind = 'gmail' AND COALESCE(address,'') = 'insuranceclaims@sankash.in'
  ELSE NOT enabled AND NOT connected END);
COMMENT ON TABLE public.work_sources IS 'Exactly four fixed sources feed My work: WhatsApp inbox 8102 on 919289306006 and the insurance, support and insuranceclaims groups. Any other row is retired and can never be enabled.';
-- Source status is for admins only, and only the four fixed rows.
CREATE POLICY "Admins only, four fixed sources" ON public.work_sources AS RESTRICTIVE FOR SELECT TO authenticated
  USING (key IN ('whatsapp_8102','gmail_insurance','gmail_support','gmail_claims') AND (public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'admin')));
CREATE POLICY "Admins only, four fixed sources" ON public.work_sync_runs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (source IN ('whatsapp_8102','gmail_insurance','gmail_support','gmail_claims') AND (public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'admin')));

-- 2. Every case records which fixed source it came from. in_scope is computed by the database and cannot be set by anyone.
ALTER TABLE public.work_cases ADD COLUMN source_key text CHECK (source_key IN ('whatsapp_8102','gmail_insurance','gmail_support','gmail_claims'));
UPDATE public.work_cases c SET source_key = CASE
  WHEN c.origin = 'whatsapp' THEN 'whatsapp_8102'
  ELSE (SELECT CASE e.meta->>'mailbox' WHEN 'insurance@sankash.in' THEN 'gmail_insurance' WHEN 'support@sankash.in' THEN 'gmail_support' WHEN 'insuranceclaims@sankash.in' THEN 'gmail_claims' END
        FROM public.work_events e WHERE e.case_id = c.id AND e.source = 'gmail' AND e.meta ? 'mailbox' ORDER BY e.occurred_at, e.id LIMIT 1) END
  WHERE c.origin IN ('whatsapp','email') AND NOT c.website_handoff AND c.lead_id IS NULL;
ALTER TABLE public.work_cases ADD COLUMN in_scope boolean GENERATED ALWAYS AS
  (source_key IS NOT NULL AND origin IN ('whatsapp','email') AND NOT website_handoff AND lead_id IS NULL) STORED;
CREATE INDEX work_cases_scope_idx ON public.work_cases (in_scope, state);
-- Applies to every staff read: lists, search, direct lookup, counts, history and promises (which follow case visibility).
CREATE POLICY "Four-source scope" ON public.work_cases AS RESTRICTIVE FOR SELECT TO authenticated USING (in_scope);

CREATE FUNCTION public.work_case_in_scope(_case uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.work_cases WHERE id = _case AND in_scope)
$$;
REVOKE EXECUTE ON FUNCTION public.work_case_in_scope(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_case_in_scope(uuid) TO authenticated, service_role;
CREATE POLICY "Alerts follow source scope" ON public.work_alerts AS RESTRICTIVE FOR SELECT TO authenticated
  USING (case_id IS NULL OR public.work_case_in_scope(case_id));

-- Checked staff actions read and write cases only through this view, so an out-of-scope record cannot be opened, changed, reassigned, merged or counted.
CREATE VIEW public.work_scoped_cases WITH (security_invoker = true) AS SELECT * FROM public.work_cases WHERE in_scope;
REVOKE ALL ON public.work_scoped_cases FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.work_scoped_cases TO service_role;

-- 3. The ordered queue: in-scope cases only, with the source and the latest verified human response.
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
    c.thread_keys,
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
            WHEN (((d.due_at IS NOT NULL) AND (d.due_at <= (now() + '00:15:00'::interval))) OR (c.tier = ANY (ARRAY['critical'::text, 'urgent'::text])) OR (c.escalation_level > 0)) THEN 'now'::text
            WHEN ((d.due_at IS NOT NULL) AND (d.due_at < ((date_trunc('day'::text, (now() AT TIME ZONE 'Asia/Kolkata'::text)) + '1 day'::interval) AT TIME ZONE 'Asia/Kolkata'::text))) THEN 'today'::text
            ELSE 'later'::text
        END AS bucket,
    (((
        CASE
            WHEN (c.state = ANY (ARRAY['resolved'::text, 'lost'::text, 'suppressed'::text])) THEN 9000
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
    h.last_human_response_at
   FROM ((public.work_cases c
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
        WHERE e.case_id = c.id AND e.actor = 'staff' AND (e.kind = 'staff_message' OR (e.kind = 'outcome' AND (e.meta->>'outcome') IN ('connected','call_later','quote_shared','resolved')))) h)
  WHERE c.in_scope;

-- 4. Checked staff actions, unchanged except that they see in-scope cases only.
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
  IF NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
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

CREATE OR REPLACE FUNCTION public.work_contact(_case uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c public.work_scoped_cases; k public.work_contacts; uid uuid := auth.uid();
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id = _case;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  SELECT * INTO k FROM public.work_contacts WHERE case_id = _case;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'contact_opened', 'staff', now(), uid, jsonb_build_object('verified_call', false));
  RETURN jsonb_build_object('phone', k.phone, 'email', k.email, 'hello_channel_id', c.hello_channel_id);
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
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF c.classification = 'standard' AND (public.work_sensitive_text(_summary) OR public.work_sensitive_text(_reason)) THEN
    PERFORM public.work_restrict_linked(_case,'quarantine'); RETURN true;
  END IF;
  _summary := public.work_redact_text(_summary); _reason := public.work_redact_text(_reason);
  IF c.classification <> 'standard'  AND _summary IS NOT NULL THEN RAISE EXCEPTION 'restricted_case' USING ERRCODE = '42501'; END IF;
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

CREATE OR REPLACE FUNCTION public.work_merge_by_reference(_keep uuid, _reference text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE other uuid;
BEGIN
  SELECT id INTO other FROM public.work_scoped_cases WHERE reference=upper(btrim(_reference))
    AND public.can_view_work_case(auth.uid(),owner_id,classification);
  IF other IS NULL THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
  RETURN public.work_merge_cases(_keep,other);
END $function$;

CREATE OR REPLACE FUNCTION public.work_merge_cases(_keep uuid, _other uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE a public.work_scoped_cases; b public.work_scoped_cases; uid uuid := auth.uid(); level text;
BEGIN
  IF _keep = _other THEN RETURN false; END IF;
  PERFORM 1 FROM public.work_scoped_cases WHERE id IN (_keep, _other) ORDER BY id FOR UPDATE;
  SELECT * INTO a FROM public.work_scoped_cases WHERE id = _keep; SELECT * INTO b FROM public.work_scoped_cases WHERE id = _other;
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
  UPDATE public.work_scoped_cases SET channels = ARRAY(SELECT DISTINCT unnest(a.channels || b.channels)),
    thread_keys = ARRAY(SELECT DISTINCT unnest(a.thread_keys || b.thread_keys)),
    evidence_refs = CASE WHEN level = 'standard' THEN ARRAY(SELECT DISTINCT unnest(a.evidence_refs || b.evidence_refs)) ELSE '{}' END,
    received_at = LEAST(a.received_at,b.received_at), first_human_response_at = LEAST(a.first_human_response_at,b.first_human_response_at),
    next_action_due_at = LEAST(a.next_action_due_at,b.next_action_due_at), ambiguous = false, ambiguity_note = NULL WHERE id = _keep;
  -- Keep the other row as an auditable merged item, not a proven resolution. Preserve ownership on the surviving case.
  UPDATE public.work_scoped_cases SET merged_into = _keep, state = 'lost', reason = 'Merged into ' || a.reference, next_action_due_at = NULL WHERE id = _other;
  INSERT INTO public.work_events(case_id,source,source_event_id,kind,actor,occurred_at,staff_id,meta)
    VALUES (_keep,'staff',gen_random_uuid()::text,'merged','staff',now(),uid,jsonb_build_object('from',_other,'owner_retained',a.owner_id));
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION public.work_reassign(_case uuid, _owner uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c public.work_scoped_cases; uid uuid := auth.uid(); is_admin boolean;
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  is_admin := public.has_role(uid,'super_admin') OR public.has_role(uid,'admin');
  IF NOT (is_admin OR (public.has_role(uid,'team_supervisor') AND (_owner = uid OR public.is_supervisor_of(uid, _owner)))) THEN
    RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF NOT public.is_ops_member(_owner) OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _owner AND p.status = 'active') THEN
    RAISE EXCEPTION 'owner_unavailable' USING ERRCODE = '22023'; END IF;
  IF c.classification <> 'standard' AND NOT EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = _owner) THEN
    RAISE EXCEPTION 'owner_not_authorised' USING ERRCODE = '42501'; END IF;
  IF c.owner_id IS NOT DISTINCT FROM _owner THEN RETURN false; END IF;
  UPDATE public.work_scoped_cases SET owner_id = _owner WHERE id = _case;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'reassigned', 'staff', now(), uid, jsonb_build_object('from', c.owner_id, 'to', _owner));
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
    UPDATE public.work_scoped_cases SET state = 'resolved', resolved_at = now(), resolution_kind = _evidence_kind, resolution_ref = ref,
      milestones = CASE WHEN _evidence_kind = ANY(milestones) THEN milestones ELSE milestones || _evidence_kind END,
      next_action_due_at = NULL, first_human_response_at = COALESCE(first_human_response_at, now()) WHERE id = _case;
    UPDATE public.work_commitments SET state = 'cancelled' WHERE case_id = _case AND state = 'open';
  ELSIF _outcome = 'lost' THEN
    IF note IS NULL OR length(note) < 3 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
    UPDATE public.work_scoped_cases SET state = 'lost', next_action_due_at = NULL WHERE id = _case;
    UPDATE public.work_commitments SET state = 'cancelled' WHERE case_id = _case AND state = 'open';
  ELSIF _outcome = 'escalate' THEN
    IF note IS NULL OR length(note) < 3 THEN RAISE EXCEPTION 'reason_required' USING ERRCODE = '22023'; END IF;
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
      INSERT INTO public.work_commitments (case_id, text, due_at, source, created_by) VALUES (_case, COALESCE(note,'Call back as promised'), _due, 'staff', uid);
    END IF;
  END IF;

  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, snippet, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'outcome', 'staff', now(), uid,
    CASE WHEN c.classification = 'standard' THEN note END,
    jsonb_build_object('outcome', _outcome, 'due', _due, 'evidence_kind', _evidence_kind, 'evidence_ref', CASE WHEN c.classification = 'standard' THEN ref END));
  RETURN jsonb_build_object('ok', true);
END $function$;

CREATE OR REPLACE FUNCTION public.work_recovery()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH mine AS (
    SELECT c.*, k.contact_key FROM public.work_scoped_cases c LEFT JOIN public.work_contacts k ON k.case_id = c.id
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
        AND (SELECT count(*) FROM public.work_contacts k2 JOIN public.work_scoped_cases c2 ON c2.id = k2.case_id
             WHERE k2.contact_key = m.contact_key AND c2.queue = 'support' AND c2.classification = 'standard' AND c2.received_at > now() - interval '14 days') > 1
  )
  SELECT CASE WHEN public.is_ops_member(auth.uid()) THEN jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('kind',kind,'id',id,'reference',reference,'name',display_name,'reason',reason) ORDER BY ord, reference) FROM items), '[]'::jsonb),
    'unsupported', jsonb_build_array('inactive_one_time_purchasers'),
    'unsupported_reason', 'No policy or payment evidence feed is connected, so past purchasers are unknown, not zero.')
  ELSE NULL END
$function$;

CREATE OR REPLACE FUNCTION public.work_restricted_summary()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'admin')
      OR EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = auth.uid())
    THEN (SELECT jsonb_build_object(
      'open', count(*) FILTER (WHERE state NOT IN ('resolved','lost','suppressed')),
      'unowned', count(*) FILTER (WHERE state NOT IN ('resolved','lost','suppressed') AND owner_id IS NULL),
      'quarantined', count(*) FILTER (WHERE state NOT IN ('resolved','lost','suppressed') AND classification = 'quarantine'),
      'authorised_staff', (SELECT count(*) FROM public.work_claims_staff))
      FROM public.work_scoped_cases WHERE classification <> 'standard')
    ELSE NULL END
$function$;

CREATE OR REPLACE FUNCTION public.work_verify_evidence(_case uuid, _kind text, _reference text, _proof text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c public.work_scoped_cases; uid uuid:=auth.uid(); ref text:=upper(btrim(_reference));
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id=_case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid,c.owner_id,c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE='42501'; END IF;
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
