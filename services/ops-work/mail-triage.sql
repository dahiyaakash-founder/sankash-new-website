-- My work: one private read-only email stream sorted into Claims, Support and Issuance. Additive: nothing is deleted and no source, worker, AI or schedule is turned on.

-- 1. The one account allowed to see private work: a confirmed, active super admin with exactly this address. If it is missing, private work is shown to nobody.
-- Example data can name an example.com account instead; the check below makes it impossible to point this at a real address.
CREATE TABLE public.work_demo_owner (id boolean PRIMARY KEY DEFAULT true CHECK (id), email text NOT NULL CHECK (email ~ '^[a-z0-9.-]+@example\.com$'));
ALTER TABLE public.work_demo_owner ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.work_demo_owner FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.work_demo_owner TO service_role;
COMMENT ON TABLE public.work_demo_owner IS 'Example data only. Empty in the live app. Only an example.com address is accepted.';
CREATE FUNCTION public.work_private_owner() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN count(*) = 1 THEN (array_agg(u.id))[1] END FROM auth.users u
  WHERE lower(u.email) = COALESCE((SELECT d.email FROM public.work_demo_owner d), 'akash@sankash.in')
    AND u.email_confirmed_at IS NOT NULL AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until < now())
    AND EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = u.id AND r.role = 'super_admin')
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = u.id AND p.status = 'active')
$$;
REVOKE EXECUTE ON FUNCTION public.work_private_owner() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_private_owner() TO service_role;
CREATE FUNCTION public.work_is_private_owner() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(auth.uid() = public.work_private_owner(), false)
$$;
REVOKE EXECUTE ON FUNCTION public.work_is_private_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_is_private_owner() TO authenticated;

-- 2. Privacy is separate from the queue. Every table policy, view and checked action goes through this one rule.
ALTER TABLE public.work_cases DROP CONSTRAINT work_cases_classification_check, DROP CONSTRAINT work_cases_check1, DROP CONSTRAINT work_cases_source_key_check;
ALTER TABLE public.work_cases
  ADD CONSTRAINT work_cases_classification_check CHECK (classification IN ('standard','private','claims','quarantine')),
  ADD CONSTRAINT work_cases_no_ai_on_private CHECK (classification = 'standard' OR summary_source IS DISTINCT FROM 'ai'),
  ADD CONSTRAINT work_cases_claims_protected CHECK (queue <> 'claims' OR classification <> 'standard'),
  ADD CONSTRAINT work_cases_source_key_check CHECK (source_key IN ('whatsapp_8102','gmail_insurance','gmail_support','gmail_claims','gmail_direct')),
  ADD COLUMN historic boolean NOT NULL DEFAULT false,
  ADD COLUMN escalation_reason text CHECK (escalation_reason IN ('asked','chased'));
CREATE OR REPLACE FUNCTION public.can_view_work_case(_uid uuid, _owner uuid, _classification text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(_uid IS NOT NULL
    AND public.is_ops_member(_uid)
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _uid AND p.status = 'active')
    AND CASE _classification
      WHEN 'standard' THEN public.can_view_lead(_uid, _owner)
      WHEN 'private' THEN _uid = public.work_private_owner()
      ELSE _uid = public.work_private_owner() OR EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = _uid) END, false)
$$;
CREATE OR REPLACE VIEW public.work_scoped_cases WITH (security_invoker = true) AS SELECT * FROM public.work_cases WHERE in_scope;

-- 3. Two readers only. The three groups stay as labels on a case and can no longer be read on their own.
UPDATE public.work_sources SET enabled = false, connected = false WHERE key IN ('gmail_insurance','gmail_support','gmail_claims');
ALTER TABLE public.work_sources DROP CONSTRAINT work_sources_four_fixed;
INSERT INTO public.work_sources (key, label, kind, address) VALUES ('gmail_stream', 'Company email', 'gmail', NULL);
ALTER TABLE public.work_sources ADD CONSTRAINT work_sources_two_fixed CHECK (CASE key
  WHEN 'whatsapp_8102' THEN kind = 'whatsapp' AND COALESCE(address,'') = '919289306006'
  WHEN 'gmail_stream' THEN kind = 'gmail' AND address IS NULL
  ELSE NOT enabled AND NOT connected END);
COMMENT ON TABLE public.work_sources IS 'Two fixed readers feed My work: WhatsApp inbox 8102 on 919289306006 and one read-only company email stream. Any other row is retired and can never be enabled.';
DROP POLICY "Admins only, four fixed sources" ON public.work_sources;
CREATE POLICY "Admins only, two fixed sources" ON public.work_sources AS RESTRICTIVE FOR SELECT TO authenticated
  USING (key IN ('whatsapp_8102','gmail_stream') AND (public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'admin')));
DROP POLICY "Admins only, four fixed sources" ON public.work_sync_runs;
CREATE POLICY "Admins only, two fixed sources" ON public.work_sync_runs AS RESTRICTIVE FOR SELECT TO authenticated
  USING (source IN ('whatsapp_8102','gmail_stream') AND (public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'admin')));

-- 4. The queue: older mail has its own quiet bucket, and escalations are one flag for the list, the counts and the team view.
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
    h.last_human_response_at,
    c.historic,
    c.escalation_reason,
    (c.state <> ALL (ARRAY['resolved'::text, 'lost'::text, 'suppressed'::text]) AND NOT (c.historic AND c.next_action_due_at IS NULL)
      AND (c.escalation_level > 0 OR c.escalation_reason IS NOT NULL OR c.tier IN ('critical','urgent'))) AS is_escalated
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

CREATE OR REPLACE FUNCTION public.work_overview()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'now', count(*) FILTER (WHERE bucket = 'now' AND owner_id = auth.uid()),
    'today', count(*) FILTER (WHERE bucket = 'today' AND owner_id = auth.uid()),
    'later', count(*) FILTER (WHERE bucket = 'later' AND owner_id = auth.uid()),
    'older', count(*) FILTER (WHERE bucket = 'older'),
    'escalated', count(*) FILTER (WHERE is_escalated),
    'overdue', count(*) FILTER (WHERE overdue AND owner_id = auth.uid()),
    'new_unique_today', count(*) FILTER (WHERE merged_into IS NULL AND NOT historic AND NOT ambiguous AND received_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')),
    'possible_duplicates', count(*) FILTER (WHERE ambiguous AND bucket NOT IN ('done','older')),
    'outstanding', count(*) FILTER (WHERE bucket NOT IN ('done','older')),
    'restricted', public.work_restricted_summary())
  FROM public.work_queue
$function$;

CREATE OR REPLACE FUNCTION public.work_team_summary()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'team_supervisor') THEN jsonb_build_object(
    'unassigned', (SELECT count(*) FROM public.work_queue WHERE bucket NOT IN ('done','older') AND owner_id IS NULL),
    'overdue', (SELECT count(*) FROM public.work_queue WHERE overdue),
    'escalated', (SELECT count(*) FROM public.work_queue WHERE is_escalated),
    'coverage_gaps', (SELECT count(*) FROM public.work_queue WHERE bucket NOT IN ('done','older') AND coverage_gap),
    'first_response_minutes', (SELECT round(avg(extract(epoch FROM first_human_response_at - received_at))/60) FROM public.work_cases
        WHERE first_human_response_at IS NOT NULL AND received_at > now() - interval '7 days' AND NOT historic),
    'first_response_sample', (SELECT count(*) FROM public.work_cases WHERE first_human_response_at IS NOT NULL AND received_at > now() - interval '7 days' AND NOT historic),
    'resolution_minutes', (SELECT round(avg(extract(epoch FROM resolved_at - received_at))/60) FROM public.work_cases
        WHERE state = 'resolved' AND received_at > now() - interval '7 days' AND NOT historic),
    'resolution_sample', (SELECT count(*) FROM public.work_cases WHERE state = 'resolved' AND received_at > now() - interval '7 days' AND NOT historic),
    'owners', COALESCE((SELECT jsonb_agg(o ORDER BY o->>'name') FROM (
        SELECT jsonb_build_object('owner_id', q.owner_id, 'name', COALESCE(p.full_name,'Team member'),
          'open', count(*), 'overdue', count(*) FILTER (WHERE q.overdue), 'escalated', count(*) FILTER (WHERE q.is_escalated)) AS o
        FROM public.work_queue q LEFT JOIN public.profiles p ON p.user_id = q.owner_id
        WHERE q.bucket NOT IN ('done','older') AND q.owner_id IS NOT NULL GROUP BY q.owner_id, p.full_name) x), '[]'::jsonb),
    'restricted', public.work_restricted_summary()) ELSE NULL END
$function$;

-- Counts of protected work are for the people who may open it.
CREATE OR REPLACE FUNCTION public.work_restricted_summary() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN auth.uid() = public.work_private_owner() OR EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = auth.uid())
    THEN (SELECT jsonb_build_object('open', count(*), 'unowned', count(*) FILTER (WHERE owner_id IS NULL),
      'quarantined', count(*) FILTER (WHERE classification = 'quarantine'), 'authorised_staff', (SELECT count(*) FROM public.work_claims_staff))
      FROM public.work_scoped_cases WHERE classification <> 'standard' AND state NOT IN ('resolved','lost','suppressed')
        AND public.can_view_work_case(auth.uid(), owner_id, classification)) END
$$;

-- 5. Checked actions.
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
      queue = CASE WHEN _level = 'claims' OR classification = 'claims' THEN 'claims' ELSE queue END, display_name = 'Restricted case', reason = 'Restricted — owner and authorised claims staff only', intent = 'restricted',
      summary = NULL, summary_source = NULL, origin_hint = NULL, ambiguity_note = NULL, evidence_refs = '{}',
      owner_id = CASE WHEN EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = c.owner_id) THEN c.owner_id ELSE public.work_private_owner() END WHERE id = target;
    PERFORM public.work_scrub_case(target);
  END LOOP;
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
  -- Only the owner can see a private case, so only the owner can hand it over, and doing so shows its facts and contact to that team as usual.
  IF c.classification = 'private' AND _owner <> uid AND c.queue NOT IN ('support','issuance') THEN RAISE EXCEPTION 'choose_support_or_issuance_first' USING ERRCODE = '22023'; END IF;
  IF c.classification IN ('claims','quarantine') AND _owner IS DISTINCT FROM public.work_private_owner() AND NOT EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = _owner) THEN
    RAISE EXCEPTION 'owner_not_authorised' USING ERRCODE = '42501'; END IF;
  IF c.owner_id IS NOT DISTINCT FROM _owner THEN RETURN false; END IF;
  UPDATE public.work_scoped_cases SET owner_id = _owner, classification = CASE WHEN classification = 'private' AND _owner <> uid THEN 'standard' ELSE classification END WHERE id = _case;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'reassigned', 'staff', now(), uid, jsonb_build_object('from', c.owner_id, 'to', _owner, 'shared', c.classification = 'private' AND _owner <> uid));
  RETURN true;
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
  IF a.state IN ('resolved','lost','suppressed') OR b.state IN ('resolved','lost','suppressed') OR a.queue <> b.queue
    OR (a.classification = 'private') <> (b.classification = 'private') THEN
    RAISE EXCEPTION 'distinct_or_closed_need' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.work_links x JOIN public.work_links y ON y.key_hash = x.key_hash
    WHERE x.case_id = _keep AND y.case_id = _other AND x.kind IN ('reference','lead') AND y.kind = x.kind) THEN
    RAISE EXCEPTION 'verified_shared_evidence_required' USING ERRCODE='22023'; END IF;
  level := CASE WHEN a.classification = 'claims' OR b.classification = 'claims' THEN 'claims'
    WHEN a.classification = 'quarantine' OR b.classification = 'quarantine' THEN 'quarantine' ELSE 'standard' END;
  IF level <> 'standard' THEN
    IF NOT (EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = uid) OR uid IS NOT DISTINCT FROM public.work_private_owner()) THEN RAISE EXCEPTION 'claims_authorisation_required' USING ERRCODE='42501'; END IF;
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

-- Corrects the queue. Moving into Claims always protects the case; only the owner can take one out, and it then stays with the owner.
CREATE FUNCTION public.work_move(_case uuid, _queue text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.work_scoped_cases; uid uuid := auth.uid(); mine boolean := COALESCE(auth.uid() = public.work_private_owner(), false);
BEGIN
  SELECT * INTO c FROM public.work_scoped_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification)
    OR NOT (mine OR public.has_role(uid,'super_admin') OR public.has_role(uid,'admin') OR public.has_role(uid,'team_supervisor'))
    OR (c.classification IN ('claims','quarantine') AND NOT mine) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF _queue IS NULL OR _queue NOT IN ('claims','support','issuance') THEN RAISE EXCEPTION 'unknown_queue' USING ERRCODE = '22023'; END IF;
  IF c.state IN ('resolved','lost','suppressed') THEN RAISE EXCEPTION 'case_closed' USING ERRCODE = '22023'; END IF;
  IF _queue = 'claims' THEN
    UPDATE public.work_scoped_cases SET queue = 'claims', classification = 'claims', intent = 'claim', reason = 'Claim — moved here by hand', summary = NULL, summary_source = NULL,
      ambiguous = false, ambiguity_note = NULL, evidence_refs = '{}', owner_id = public.work_private_owner() WHERE id = _case;
    PERFORM public.work_scrub_case(_case);
  ELSE
    UPDATE public.work_scoped_cases SET queue = _queue, classification = CASE WHEN c.classification = 'standard' THEN 'standard' ELSE 'private' END, ambiguous = false, ambiguity_note = NULL WHERE id = _case;
  END IF;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'moved', 'staff', now(), uid, jsonb_build_object('from', c.queue, 'to', _queue));
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_move(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_move(uuid,text) TO authenticated;

-- 6. Recurring sync, prepared and NOT installed. The timer runs inside the database; its text holds no address, key or token.
-- Each run issues a fresh token, stores only its hash, and the function accepts it once within 60 seconds.
CREATE TABLE private.work_wakes (token_hash text PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON private.work_wakes FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.work_take_wake(_token text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE made timestamptz;
BEGIN
  DELETE FROM private.work_wakes WHERE token_hash = encode(extensions.digest(COALESCE(_token,''),'sha256'),'hex') RETURNING created_at INTO made;
  RETURN COALESCE(made > clock_timestamp() - interval '60 seconds', false) AND EXISTS (SELECT 1 FROM public.work_settings WHERE id AND workers_enabled);
END $$;
REVOKE EXECUTE ON FUNCTION public.work_take_wake(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_take_wake(text) TO service_role;
CREATE FUNCTION private.work_tick() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE token text; who uuid; s public.work_sources;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.work_settings WHERE id AND workers_enabled) OR NOT EXISTS (SELECT 1 FROM public.work_sources WHERE enabled AND connected AND activation_at IS NOT NULL) THEN RETURN 'off'; END IF;
  -- Checked here, not in the function, so a sync that never starts or always fails is still reported. One alert per outage per day.
  who := public.work_private_owner();
  IF who IS NOT NULL THEN
    FOR s IN SELECT * FROM public.work_sources WHERE enabled AND COALESCE(last_good_sync_at, activation_at) < now() - interval '20 minutes' LOOP
      INSERT INTO public.work_alerts (case_id, recipient_id, audience, kind, body, dedupe_key)
      VALUES (NULL, who, 'management', 'sync_problem', s.label || ' has not finished a full check for 20 minutes. New messages may be missing. See Source status.',
        'sync:' || s.key || ':' || COALESCE(s.last_good_sync_at::text,'never') || ':' || to_char(now() AT TIME ZONE 'Asia/Kolkata','YYYYMMDD')) ON CONFLICT DO NOTHING;
    END LOOP;
  END IF;
  DELETE FROM public.work_sync_runs WHERE started_at < now() - interval '30 days';
  DELETE FROM private.work_wakes WHERE created_at < now() - interval '60 seconds';
  IF EXISTS (SELECT 1 FROM public.work_lease WHERE until_at > now()) THEN RETURN 'busy'; END IF;
  token := gen_random_uuid()::text;
  INSERT INTO private.work_wakes (token_hash) VALUES (encode(extensions.digest(token,'sha256'),'hex'));
  PERFORM net.http_post(url := 'https://getrckogktmhklqtsjmu.supabase.co/functions/v1/ops-work-sync', body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type','application/json','x-work-wake',token), timeout_milliseconds := 120000);
  RETURN 'started';
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'work sync wake skipped (sqlstate %)', SQLSTATE; RETURN 'failed';
END $$;
-- Run by an operator at launch, never by this migration, a page or a test.
CREATE FUNCTION private.start_work_schedule() RETURNS bigint LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF public.work_private_owner() IS NULL OR EXISTS (SELECT 1 FROM public.work_demo_owner)
    OR NOT EXISTS (SELECT 1 FROM public.work_settings WHERE id AND workers_enabled AND NOT ai_enabled)
    OR NOT EXISTS (SELECT 1 FROM public.work_sources WHERE enabled AND connected AND activation_at IS NOT NULL) THEN
    RAISE EXCEPTION 'work_schedule_prerequisites_missing' USING ERRCODE = '42501'; END IF;
  RETURN cron.schedule('ops-work-sync', '4-59/5 * * * *', 'select private.work_tick()');
END $$;
-- The off switch: stops the timer and the worker together. Safe to run at any time, more than once.
CREATE FUNCTION private.stop_work_schedule() RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.work_settings SET workers_enabled = false WHERE id;
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'ops-work-sync';
  DELETE FROM private.work_wakes;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION private.work_tick(), private.start_work_schedule(), private.stop_work_schedule() FROM PUBLIC, anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION public.work_safety_status()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 SELECT jsonb_build_object('workers_enabled',(SELECT workers_enabled FROM public.work_settings WHERE id),
   'ai_enabled',(SELECT ai_enabled FROM public.work_settings WHERE id),
   'sources_enabled',(SELECT count(*) FROM public.work_sources WHERE enabled),
   'claims_staff',(SELECT count(*) FROM public.work_claims_staff),
   'schedule_active',EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'ops-work-sync'),
   'leases_active',(SELECT count(*) FROM public.work_lease WHERE until_at>now()))
$function$;
