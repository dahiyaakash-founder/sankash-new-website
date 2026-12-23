
-- Ops "My work": additive only. Every worker, source and AI switch is OFF. No schedule, trigger on existing tables, grant to existing roles, or data change.

CREATE TABLE public.work_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  workers_enabled boolean NOT NULL DEFAULT false,
  ai_enabled boolean NOT NULL DEFAULT false,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  work_start time NOT NULL DEFAULT '09:30',
  work_end time NOT NULL DEFAULT '18:30',
  work_days integer[] NOT NULL DEFAULT '{1,2,3,4,5,6}',
  sla jsonb NOT NULL DEFAULT '{"critical":[5,15,30],"urgent":[10,20,30],"callback":[10,30,60],"regular":[15,30,60],"support":[30,60,120],"info":[60,120,"eod"]}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (work_end > work_start)
);
INSERT INTO public.work_settings DEFAULT VALUES;
GRANT SELECT ON public.work_settings TO authenticated;
GRANT ALL ON public.work_settings TO service_role;
ALTER TABLE public.work_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Ops members read work settings" ON public.work_settings FOR SELECT TO authenticated USING (public.is_ops_member(auth.uid()));

CREATE TABLE public.work_sources (
  key text PRIMARY KEY CHECK (key ~ '^[a-z0-9_]{2,40}$'),
  label text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('website','whatsapp','gmail')),
  address text,
  enabled boolean NOT NULL DEFAULT false,
  connected boolean NOT NULL DEFAULT false,
  activation_at timestamptz,
  sync_cursor text,
  last_attempt_at timestamptz,
  last_good_sync_at timestamptz,
  last_error text,
  gap_from timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.work_sources (key,label,kind,address) VALUES
  ('website','Website enquiries','website',NULL),
  ('whatsapp_8102','WhatsApp inbox (MSG91 Hello 8102)','whatsapp',NULL),
  ('gmail_insurance','Policy issuance mailbox','gmail','insurance@sankash.in'),
  ('gmail_support','Support mailbox','gmail','support@sankash.in'),
  ('gmail_claims','Claims mailbox (restricted)','gmail','insuranceclaims@sankash.in');
GRANT SELECT ON public.work_sources TO authenticated;
GRANT ALL ON public.work_sources TO service_role;
ALTER TABLE public.work_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Ops members read work sources" ON public.work_sources FOR SELECT TO authenticated USING (public.is_ops_member(auth.uid()));

CREATE TABLE public.work_sync_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL REFERENCES public.work_sources(key) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  ok boolean NOT NULL DEFAULT false,
  seen integer, new_events integer, duplicates integer, excluded integer,
  unexplained_missing integer, recovered integer, max_delay_seconds integer,
  note text
);
CREATE INDEX work_sync_runs_source_idx ON public.work_sync_runs (source, started_at DESC);
GRANT SELECT ON public.work_sync_runs TO authenticated;
GRANT ALL ON public.work_sync_runs TO service_role;
ALTER TABLE public.work_sync_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Managers read sync runs" ON public.work_sync_runs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'admin') OR public.has_role(auth.uid(),'team_supervisor'));

-- Explicit claims authorisation. Empty: nobody is authorised by this migration.
CREATE TABLE public.work_claims_staff (
  user_id uuid PRIMARY KEY,
  granted_by uuid,
  granted_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.work_claims_staff ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.work_claims_staff TO service_role;

CREATE TABLE public.work_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE DEFAULT ('WK-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,10))),
  queue text NOT NULL DEFAULT 'general' CHECK (queue IN ('sales','issuance','support','claims','onboarding','payments','general')),
  classification text NOT NULL DEFAULT 'standard' CHECK (classification IN ('standard','claims','quarantine')),
  origin text NOT NULL CHECK (origin IN ('website','whatsapp','email')),
  channels text[] NOT NULL DEFAULT '{}',
  website_handoff boolean NOT NULL DEFAULT false,
  origin_hint text,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  owner_id uuid,
  display_name text NOT NULL DEFAULT 'Unknown',
  reason text NOT NULL DEFAULT '',
  intent text NOT NULL DEFAULT 'unknown',
  tier text NOT NULL DEFAULT 'regular' CHECK (tier IN ('critical','urgent','callback','regular','support','info')),
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new','in_progress','waiting_customer','resolved','lost','suppressed')),
  sales_suppressed boolean NOT NULL DEFAULT false,
  ambiguous boolean NOT NULL DEFAULT false,
  ambiguity_note text,
  received_at timestamptz NOT NULL DEFAULT now(),
  last_inbound_at timestamptz,
  first_response_due_at timestamptz,
  supervisor_due_at timestamptz,
  management_due_at timestamptz,
  first_human_response_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  next_action text NOT NULL DEFAULT 'call' CHECK (next_action IN ('call','open_chat','reply_email','review')),
  next_action_due_at timestamptz,
  promised_at timestamptz,
  escalation_level integer NOT NULL DEFAULT 0 CHECK (escalation_level BETWEEN 0 AND 3),
  out_of_hours boolean NOT NULL DEFAULT false,
  coverage_gap boolean NOT NULL DEFAULT false,
  departure_at timestamptz,
  milestones text[] NOT NULL DEFAULT '{}',
  evidence_refs text[] NOT NULL DEFAULT '{}',
  summary text,
  summary_source text CHECK (summary_source IN ('ai','rules','staff')),
  summary_event_count integer NOT NULL DEFAULT 0,
  hello_channel_id bigint,
  thread_keys text[] NOT NULL DEFAULT '{}',
  phone_tail text CHECK (phone_tail ~ '^[0-9]{2,4}$'),
  has_phone boolean NOT NULL DEFAULT false,
  has_email boolean NOT NULL DEFAULT false,
  resolved_at timestamptz,
  resolution_kind text,
  resolution_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (state <> 'resolved' OR (resolved_at IS NOT NULL AND resolution_kind IS NOT NULL AND resolution_ref IS NOT NULL)),
  CHECK (classification = 'standard' OR (summary IS NULL AND queue = 'claims'))
);
CREATE INDEX work_cases_owner_idx ON public.work_cases (owner_id, state);
CREATE INDEX work_cases_state_idx ON public.work_cases (state, next_action_due_at);
CREATE INDEX work_cases_lead_idx ON public.work_cases (lead_id);
CREATE INDEX work_cases_received_idx ON public.work_cases (received_at DESC);
CREATE INDEX work_cases_threads_idx ON public.work_cases USING gin (thread_keys);
CREATE INDEX work_cases_refs_idx ON public.work_cases USING gin (evidence_refs);
CREATE TRIGGER work_cases_updated_at BEFORE UPDATE ON public.work_cases FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE FUNCTION public.can_view_work_case(_uid uuid, _owner uuid, _classification text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _uid IS NOT NULL
    AND public.is_ops_member(_uid)
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _uid AND p.status = 'active')
    AND CASE WHEN _classification = 'standard' THEN public.can_view_lead(_uid, _owner)
             ELSE EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = _uid) END
$$;
REVOKE EXECUTE ON FUNCTION public.can_view_work_case(uuid,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_work_case(uuid,uuid,text) TO authenticated, service_role;

GRANT SELECT ON public.work_cases TO authenticated;
GRANT ALL ON public.work_cases TO service_role;
ALTER TABLE public.work_cases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Role-scoped work visibility" ON public.work_cases FOR SELECT TO authenticated
  USING (public.can_view_work_case(auth.uid(), owner_id, classification));

-- Contact details and STOP list: service role only (RLS on, no policy, no staff grant).
CREATE TABLE public.work_contacts (
  case_id uuid PRIMARY KEY REFERENCES public.work_cases(id) ON DELETE CASCADE,
  contact_key text NOT NULL,
  phone text,
  email text
);
CREATE INDEX work_contacts_key_idx ON public.work_contacts (contact_key);
ALTER TABLE public.work_contacts ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.work_contacts TO service_role;

CREATE TABLE public.work_stops (
  contact_key text PRIMARY KEY,
  stopped_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL
);
ALTER TABLE public.work_stops ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.work_stops TO service_role;

CREATE TABLE public.work_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid REFERENCES public.work_cases(id) ON DELETE CASCADE,
  source text NOT NULL,
  source_event_id text NOT NULL,
  kind text NOT NULL,
  actor text NOT NULL CHECK (actor IN ('customer','staff','automation','partner_system','system')),
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  staff_id uuid,
  snippet text,
  excluded_reason text,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (source, source_event_id)
);
CREATE INDEX work_events_case_idx ON public.work_events (case_id, occurred_at);
GRANT SELECT ON public.work_events TO authenticated;
GRANT ALL ON public.work_events TO service_role;
ALTER TABLE public.work_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Events follow case visibility" ON public.work_events FOR SELECT TO authenticated
  USING (case_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.work_cases c WHERE c.id = case_id));

CREATE TABLE public.work_commitments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.work_cases(id) ON DELETE CASCADE,
  text text NOT NULL,
  due_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'open' CHECK (state IN ('open','fulfilled','missed','cancelled')),
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff','ai','rules')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  reminded_at timestamptz, verified_at timestamptz, missed_at timestamptz, escalated_at timestamptz
);
CREATE INDEX work_commitments_case_idx ON public.work_commitments (case_id);
CREATE INDEX work_commitments_due_idx ON public.work_commitments (state, due_at);
GRANT SELECT ON public.work_commitments TO authenticated;
GRANT ALL ON public.work_commitments TO service_role;
ALTER TABLE public.work_commitments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Commitments follow case visibility" ON public.work_commitments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.work_cases c WHERE c.id = case_id));

CREATE TABLE public.work_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid REFERENCES public.work_cases(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL,
  audience text NOT NULL CHECK (audience IN ('owner','supervisor','management')),
  kind text NOT NULL,
  body text NOT NULL,
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  UNIQUE (dedupe_key, recipient_id)
);
CREATE INDEX work_alerts_recipient_idx ON public.work_alerts (recipient_id, read_at, created_at DESC);
CREATE INDEX work_alerts_case_idx ON public.work_alerts (case_id);
GRANT SELECT ON public.work_alerts TO authenticated;
GRANT ALL ON public.work_alerts TO service_role;
ALTER TABLE public.work_alerts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Recipients read their alerts" ON public.work_alerts FOR SELECT TO authenticated
  USING (recipient_id = auth.uid() AND public.is_ops_member(auth.uid()));

-- Ordered queue. security_invoker keeps the caller's row access.
CREATE VIEW public.work_queue WITH (security_invoker = true) AS
SELECT c.*, d.due_at,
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
   - LEAST(c.escalation_level,3)) AS sort_rank
FROM public.work_cases c
CROSS JOIN LATERAL (SELECT CASE WHEN c.state IN ('resolved','lost','suppressed') THEN NULL
  ELSE COALESCE(c.next_action_due_at, CASE WHEN c.first_human_response_at IS NULL THEN c.first_response_due_at END) END AS due_at) d;
GRANT SELECT ON public.work_queue TO authenticated;
GRANT SELECT ON public.work_queue TO service_role;

CREATE FUNCTION public.work_restricted_summary() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN public.has_role(auth.uid(),'super_admin') OR public.has_role(auth.uid(),'admin')
      OR EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = auth.uid())
    THEN (SELECT jsonb_build_object(
      'open', count(*) FILTER (WHERE state NOT IN ('resolved','lost','suppressed')),
      'unowned', count(*) FILTER (WHERE state NOT IN ('resolved','lost','suppressed') AND owner_id IS NULL),
      'quarantined', count(*) FILTER (WHERE state NOT IN ('resolved','lost','suppressed') AND classification = 'quarantine'),
      'authorised_staff', (SELECT count(*) FROM public.work_claims_staff))
      FROM public.work_cases WHERE classification <> 'standard')
    ELSE NULL END
$$;
REVOKE EXECUTE ON FUNCTION public.work_restricted_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_restricted_summary() TO authenticated;

CREATE FUNCTION public.work_overview() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'now', count(*) FILTER (WHERE bucket = 'now' AND owner_id = auth.uid()),
    'today', count(*) FILTER (WHERE bucket = 'today' AND owner_id = auth.uid()),
    'later', count(*) FILTER (WHERE bucket = 'later' AND owner_id = auth.uid()),
    'overdue', count(*) FILTER (WHERE overdue AND owner_id = auth.uid()),
    'new_unique_today', count(*) FILTER (WHERE NOT ambiguous AND received_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')),
    'possible_duplicates', count(*) FILTER (WHERE ambiguous AND bucket <> 'done'),
    'outstanding', count(*) FILTER (WHERE bucket <> 'done'),
    'restricted', public.work_restricted_summary())
  FROM public.work_queue
$$;
REVOKE EXECUTE ON FUNCTION public.work_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_overview() TO authenticated;

CREATE FUNCTION public.work_team_summary() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT jsonb_build_object(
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
    'restricted', public.work_restricted_summary())
$$;
REVOKE EXECUTE ON FUNCTION public.work_team_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_team_summary() TO authenticated;

-- In-app morning recovery list. Never contacts anyone. Leaves out STOP contacts and restricted cases.
CREATE FUNCTION public.work_recovery() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH mine AS (
    SELECT c.*, k.contact_key FROM public.work_cases c LEFT JOIN public.work_contacts k ON k.case_id = c.id
    WHERE c.classification = 'standard' AND NOT c.sales_suppressed
      AND public.can_view_work_case(auth.uid(), c.owner_id, c.classification)
      AND NOT EXISTS (SELECT 1 FROM public.work_stops s WHERE s.contact_key = k.contact_key)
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
REVOKE EXECUTE ON FUNCTION public.work_recovery() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_recovery() TO authenticated;

CREATE FUNCTION public.work_record_outcome(_case uuid, _outcome text, _note text DEFAULT NULL, _due timestamptz DEFAULT NULL,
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
      first_human_response_at = CASE WHEN _outcome = 'no_answer' THEN first_human_response_at ELSE COALESCE(first_human_response_at, now()) END,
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
REVOKE EXECUTE ON FUNCTION public.work_record_outcome(uuid,text,text,timestamptz,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_record_outcome(uuid,text,text,timestamptz,text,text) TO authenticated;

CREATE FUNCTION public.work_reassign(_case uuid, _owner uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.work_cases; uid uuid := auth.uid(); is_admin boolean;
BEGIN
  SELECT * INTO c FROM public.work_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  is_admin := public.has_role(uid,'super_admin') OR public.has_role(uid,'admin');
  IF NOT (is_admin OR (public.has_role(uid,'team_supervisor') AND (_owner = uid OR public.is_supervisor_of(uid, _owner)))) THEN
    RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF NOT public.is_ops_member(_owner) OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = _owner AND p.status = 'active') THEN
    RAISE EXCEPTION 'owner_unavailable' USING ERRCODE = '22023'; END IF;
  IF c.classification <> 'standard' AND NOT EXISTS (SELECT 1 FROM public.work_claims_staff s WHERE s.user_id = _owner) THEN
    RAISE EXCEPTION 'owner_not_authorised' USING ERRCODE = '42501'; END IF;
  IF c.owner_id IS NOT DISTINCT FROM _owner THEN RETURN false; END IF;
  UPDATE public.work_cases SET owner_id = _owner WHERE id = _case;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'reassigned', 'staff', now(), uid, jsonb_build_object('from', c.owner_id, 'to', _owner));
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_reassign(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_reassign(uuid,uuid) TO authenticated;

-- Shows the contact to someone allowed to see the case and logs it. Opening a contact is not a verified call.
CREATE FUNCTION public.work_contact(_case uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.work_cases; k public.work_contacts; uid uuid := auth.uid();
BEGIN
  SELECT * INTO c FROM public.work_cases WHERE id = _case;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  SELECT * INTO k FROM public.work_contacts WHERE case_id = _case;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (_case, 'staff', gen_random_uuid()::text, 'contact_opened', 'staff', now(), uid, jsonb_build_object('verified_call', false));
  RETURN jsonb_build_object('phone', k.phone, 'email', k.email, 'hello_channel_id', c.hello_channel_id);
END $$;
REVOKE EXECUTE ON FUNCTION public.work_contact(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_contact(uuid) TO authenticated;

CREATE FUNCTION public.work_correct(_case uuid, _summary text DEFAULT NULL, _tier text DEFAULT NULL, _reason text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.work_cases; uid uuid := auth.uid();
BEGIN
  SELECT * INTO c FROM public.work_cases WHERE id = _case FOR UPDATE;
  IF NOT FOUND OR NOT public.can_view_work_case(uid, c.owner_id, c.classification) THEN RAISE EXCEPTION 'not_allowed' USING ERRCODE = '42501'; END IF;
  IF c.classification <> 'standard' AND _summary IS NOT NULL THEN RAISE EXCEPTION 'restricted_case' USING ERRCODE = '42501'; END IF;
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
REVOKE EXECUTE ON FUNCTION public.work_correct(uuid,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_correct(uuid,text,text,text) TO authenticated;

CREATE FUNCTION public.work_commitment_update(_id uuid, _state text DEFAULT NULL, _due timestamptz DEFAULT NULL) RETURNS boolean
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
    UPDATE public.work_commitments SET state = _state, verified_at = CASE WHEN _state = 'fulfilled' THEN now() END WHERE id = _id;
  ELSE
    UPDATE public.work_commitments SET due_at = _due, state = 'open', reminded_at = NULL, missed_at = NULL, escalated_at = NULL, verified_at = NULL WHERE id = _id;
    UPDATE public.work_cases SET promised_at = _due, next_action_due_at = _due WHERE id = t.case_id;
  END IF;
  INSERT INTO public.work_events (case_id, source, source_event_id, kind, actor, occurred_at, staff_id, meta)
  VALUES (t.case_id, 'staff', gen_random_uuid()::text, 'commitment_updated', 'staff', now(), uid, jsonb_build_object('state', _state, 'due', _due));
  RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION public.work_commitment_update(uuid,text,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_commitment_update(uuid,text,timestamptz) TO authenticated;

CREATE FUNCTION public.work_alert_read(_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH u AS (UPDATE public.work_alerts SET read_at = COALESCE(read_at, now()) WHERE id = _id AND recipient_id = auth.uid() RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u)
$$;
REVOKE EXECUTE ON FUNCTION public.work_alert_read(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_alert_read(uuid) TO authenticated;

-- Read-only feed of public website enquiries for the (disabled) worker. Service role only.
CREATE FUNCTION public.work_website_feed(_since timestamptz, _limit integer DEFAULT 200) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(r ORDER BY r->>'created_at'), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('lead_id', l.id, 'created_at', l.created_at, 'source_type', l.lead_source_type, 'owner_id', l.assigned_to,
      'name', l.full_name, 'phone', l.mobile_number, 'email', l.email, 'insurance', l.insurance_flag, 'emi', l.emi_flag,
      'origin_hint', l.metadata_json->>'enquiry_origin', 'reference', j.reference, 'opted_in', j.opted_in,
      'accepted_at', j.accepted_at, 'brief_at', t.brief_at, 'reply_at', t.reply_at, 'wa_ticket', t.wa_ticket, 'phase', t.phase) AS r
    FROM public.leads l
    LEFT JOIN private.website_hello_jobs j ON j.lead_id = l.id
    LEFT JOIN private.website_desk_tasks t ON t.lead_id = l.id
    WHERE l.created_at >= _since AND l.import_batch_id IS NULL
      AND l.lead_source_type::text IN ('contact_form','traveler_quote_unlock','agent_quote_review','sandbox_access_request','production_access_request',
        'demo_request','support_request','integration_query','insurance_query','traveler_emi_enquiry')
      AND (NULLIF(pg_catalog.btrim(COALESCE(l.mobile_number,'')),'') IS NOT NULL OR NULLIF(pg_catalog.btrim(COALESCE(l.email,'')),'') IS NOT NULL)
    ORDER BY l.created_at LIMIT LEAST(GREATEST(_limit,1),500)) x
$$;
REVOKE EXECUTE ON FUNCTION public.work_website_feed(timestamptz,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_website_feed(timestamptz,integer) TO service_role;
