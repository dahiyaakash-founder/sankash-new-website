-- lovable-cron-fallback-reviewed: defines private.install_website_hello_cron() only; this migration does not call it and schedules no job.
-- Operator-reviewed, after the isolated Lovable draft migrations 0006–0008.
-- This script grants NO staff access on installation. No default binding.
-- It does not enable pg_net, pg_cron, ticket creation or WhatsApp.
CREATE TABLE private.website_hello_owner_bindings (
  agent_id integer PRIMARY KEY CHECK (agent_id IN (630635,630640,630633,631180)),
  staff_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled_from timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE private.website_hello_owner_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.website_hello_owner_bindings FROM PUBLIC, anon, authenticated, service_role;

-- Only the Edge function calls this with the server-verified staff UUID. It
-- must independently recheck the current open Hello ticket and exact owner.
CREATE FUNCTION public.website_hello_callback(_staff uuid, _ref text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT pg_catalog.jsonb_build_object(
    'agent',i.agent_id,'channel',i.channel_id,'route',j.route,'reference',j.reference,
    'phone',CASE WHEN j.phone_hash IS NOT NULL THEN private.website_hello_phone(l.mobile_number) END,
    'email',CASE WHEN j.phone_hash IS NULL AND public.can_view_lead(_staff,l.assigned_to) THEN l.email END,
    'destination',CASE WHEN l.lead_source_type::text = 'traveler_emi_enquiry'
                   THEN pg_catalog.left(l.metadata_json->>'enquiry_destination',60) END,
    'month',pg_catalog.left(l.metadata_json->>'enquiry_travel_month',15),
    'budget',pg_catalog.left(l.metadata_json->>'enquiry_budget_label',45),
    'source',CASE WHEN l.lead_source_type::text='contact_form' AND l.insurance_flag IS NOT TRUE
          AND l.metadata_json->>'website_intent'='agent_onboarding' THEN 'agent_onboarding'
          ELSE l.lead_source_type::text END,
    'can_view', public.can_view_lead(_staff,l.assigned_to),
    'lead_id',CASE WHEN public.can_view_lead(_staff,l.assigned_to) THEN j.lead_id END)
  FROM private.website_hello_jobs j
  JOIN private.website_hello_inbox i ON i.lead_id=j.lead_id
  JOIN public.leads l ON l.id=j.lead_id
  JOIN private.website_hello_owner_bindings b ON b.agent_id=i.agent_id AND b.staff_id=_staff
  JOIN public.profiles p ON p.user_id=_staff
  JOIN private.website_hello_settings s ON s.id
  WHERE j.reference=_ref AND _ref ~ '^SK-[0-9A-F]{12}$'
    AND s.dispatch_enabled AND s.inbox_mode='live' AND i.created_at >= s.inbox_enabled_from
    AND i.created_at >= b.enabled_from AND i.created_at > pg_catalog.now()-interval '7 days'
    AND i.state='assigned' AND i.channel_id IS NOT NULL
    AND j.route = CASE i.agent_id WHEN 630635 THEN 'jaya' WHEN 630640 THEN 'shibani' WHEN 630633 THEN 'nanci' WHEN 631180 THEN 'ayushi' END
    AND p.status::text='active' AND public.is_ops_member(_staff)
    AND l.import_batch_id IS NULL AND l.outcome::text='open' AND l.closed_at IS NULL
    AND l.status::text NOT IN ('converted','closed_lost')
    AND coalesce(l.stage::text,'') NOT IN ('won','lost','archived')
    AND private.website_hello_hash(private.website_hello_phone(l.mobile_number)) IS NOT DISTINCT FROM j.phone_hash
    AND (j.phone_hash IS NOT NULL OR public.can_view_lead(_staff,l.assigned_to))
    AND NOT EXISTS (SELECT 1 FROM private.website_hello_stops st WHERE st.phone_hash = j.phone_hash)
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.website_hello_callback(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_callback(uuid,text) TO service_role;

-- A deployment administrator can install the rescue timer once the required
-- extensions and project-specific target URL have been independently verified.
CREATE FUNCTION private.install_website_hello_cron()
RETURNS bigint LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_extension WHERE extname='pg_net') OR
     NOT EXISTS (SELECT FROM pg_catalog.pg_extension WHERE extname='pg_cron') THEN
    RAISE EXCEPTION 'pg_net and pg_cron must be enabled first';
  END IF;
  RETURN cron.schedule('website-hello-due-jobs','* * * * *','select private.kick_website_hello()');
END;
$$;
REVOKE ALL ON FUNCTION private.install_website_hello_cron() FROM PUBLIC, anon, authenticated, service_role;
-- Install with both dispatch gates OFF, after 0006–0008 and ops-extension.
-- Existing jobs and historical staff assignments are deliberately unchanged.
DO $check$
BEGIN
  IF EXISTS (SELECT FROM private.website_hello_settings WHERE id AND
      (dispatch_enabled OR mode <> 'off' OR inbox_mode <> 'off')) THEN
    RAISE EXCEPTION 'Pause website dispatch before applying single-chat';
  END IF;
END
$check$;
ALTER TABLE private.website_hello_jobs DROP CONSTRAINT website_hello_jobs_route_check,
  ADD CONSTRAINT website_hello_jobs_route_check CHECK (route IN ('jaya', 'nanci', 'shibani', 'ayushi'));
ALTER TABLE private.website_hello_owner_bindings DROP CONSTRAINT website_hello_owner_bindings_agent_id_check,
  ADD CONSTRAINT website_hello_owner_bindings_agent_id_check CHECK (agent_id IN (630635,630640,630633,631180));

-- Decide eligibility before either intake routing or queuing. Restrict a
-- rehearsal to the designated mobile, a new opt-in and a short window.
CREATE OR REPLACE FUNCTION private.website_hello_intake_enabled(_mobile text, _metadata jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS(
    SELECT FROM private.website_hello_settings s
    WHERE s.id AND s.dispatch_enabled AND s.mode IN ('pilot','live')
      AND s.enabled_from <= pg_catalog.now() AND s.daily_limit > 0
      AND (s.mode = 'live' OR (
        s.enabled_from > pg_catalog.now() - interval '30 minutes'
        AND s.daily_limit = 1
        AND s.pilot_hash = private.website_hello_hash(private.website_hello_phone(_mobile))
        AND _metadata->'website_whatsapp' = '{"version":"website_enquiry_v1","granted":true}'::jsonb
      ))
  );
$$;
REVOKE ALL ON FUNCTION private.website_hello_intake_enabled(text,jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.enqueue_website_hello()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _src text := NEW.lead_source_type::text;
  _page text := NEW.lead_source_page;
  _phone text;
  _hash text;
  _opted boolean;
  _route text;
  _state text;
  _reason text;
  _s private.website_hello_settings%ROWTYPE;
BEGIN
  BEGIN
    IF NEW.import_batch_id IS NOT NULL OR _src IS NULL THEN RETURN NULL; END IF;
    -- Website visitors are never signed in; any signed-in save is a staff save.
    IF (SELECT auth.uid()) IS NOT NULL THEN RETURN NULL; END IF;
    _phone := private.website_hello_phone(NEW.mobile_number);
    IF TG_OP = 'UPDATE' THEN
      IF (OLD.lead_source_type::text = 'itinerary_upload'
          AND nullif(pg_catalog.btrim(coalesce(OLD.mobile_number, '')), '') IS NULL
          AND nullif(pg_catalog.btrim(coalesce(OLD.email, '')), '') IS NULL
          AND _src = 'traveler_quote_unlock' AND _page = 'for-travelers'
          AND _phone IS NOT NULL) IS NOT TRUE THEN
        RETURN NULL;
      END IF;
    ELSE
      IF ((_src = 'traveler_emi_enquiry' AND _page = '/for-travelers')
          OR (_src = 'traveler_quote_unlock' AND _page = 'for-travelers')
          OR (_src = 'agent_quote_review' AND _page = 'for-travel-agents')
          OR (_src IN ('contact_form', 'demo_request', 'insurance_query', 'support_request') AND _page = 'contact')
          OR (_src IN ('sandbox_access_request', 'production_access_request') AND _page = 'integrations')
          OR (_src = 'integration_query' AND _page = 'developers')) IS NOT TRUE THEN
        RETURN NULL;
      END IF;
      IF _phone IS NULL
         AND (pg_catalog.btrim(coalesce(NEW.email, '')) ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') IS NOT TRUE THEN
        RETURN NULL;
      END IF;
    END IF;
    _route := CASE
      WHEN _src = 'traveler_emi_enquiry' THEN 'jaya'
      WHEN _src = 'insurance_query' OR (_src = 'contact_form' AND
        (NEW.insurance_flag IS TRUE OR NEW.metadata_json->>'website_intent' = 'agent_onboarding')) THEN 'nanci'
      ELSE 'shibani'
    END;
    _hash := CASE WHEN _phone IS NOT NULL THEN private.website_hello_hash(_phone) END;
    _opted := _phone IS NOT NULL
      AND coalesce((NEW.metadata_json -> 'website_whatsapp') = '{"version":"website_enquiry_v1","granted":true}'::jsonb, false);
    SELECT * INTO _s FROM private.website_hello_settings WHERE id;
    -- No test queue or future backlog for real customers. Preserve the
    -- independent opt-out/callback lane when specifically enabled.
    IF NOT private.website_hello_intake_enabled(_phone, NEW.metadata_json)
       AND (_s.dispatch_enabled AND _s.inbox_enabled_from <= pg_catalog.now()
         AND (_s.inbox_mode='live' OR (_s.inbox_mode='pilot' AND _s.pilot_hash=_hash))) IS NOT TRUE THEN
      RETURN NULL;
    END IF;
    IF _phone IS NULL THEN
      _state := 'manual'; _reason := 'no_phone';
    ELSIF NOT _opted THEN
      _state := 'manual'; _reason := 'no_opt_in';
    ELSIF EXISTS (SELECT 1 FROM private.website_hello_stops st WHERE st.phone_hash = _hash) THEN
      _state := 'suppressed'; _reason := 'opted_out';
    ELSIF _s.id IS NULL OR _s.mode NOT IN ('pilot', 'live') THEN
      _state := 'held'; _reason := 'gate_off';
    ELSIF _s.enabled_from IS NULL OR pg_catalog.now() < _s.enabled_from THEN
      _state := 'held'; _reason := 'before_cutoff';
    ELSIF _s.mode = 'pilot' AND (_s.pilot_hash IS NULL OR _s.pilot_hash <> _hash) THEN
      _state := 'held'; _reason := 'outside_pilot';
    ELSE
      _state := 'queued'; _reason := NULL;
    END IF;
    INSERT INTO private.website_hello_jobs (lead_id, reference, phone_hash, opted_in, route, state, reason)
    VALUES (
      NEW.id,
      'SK-' || pg_catalog.upper(pg_catalog.left(pg_catalog.encode(pg_catalog.sha256(
        pg_catalog.convert_to('website-hello-v1:' || pg_catalog.lower(NEW.id::text), 'UTF8')), 'hex'), 12)),
      _hash, _opted, _route, _state, _reason
    )
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'website hello enqueue skipped (sqlstate %)', SQLSTATE;
  END;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.enqueue_website_inbox()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _s private.website_hello_settings%ROWTYPE;
  _state text;
  _reason text;
BEGIN
  BEGIN
    SELECT * INTO _s FROM private.website_hello_settings WHERE id;
    IF NEW.opted_in THEN
      -- The consented lead belongs exclusively in the customer chat. Keep the
      -- tracking row for Ops but never let the widget worker claim it.
      _state := 'held'; _reason := 'whatsapp_only';
    ELSIF _s.id IS NULL OR _s.inbox_mode NOT IN ('pilot', 'live') THEN
      _state := 'held'; _reason := 'gate_off';
    ELSIF _s.inbox_enabled_from IS NULL OR pg_catalog.now() < _s.inbox_enabled_from THEN
      _state := 'held'; _reason := 'before_cutoff';
    ELSIF _s.inbox_mode = 'pilot'
          AND (_s.pilot_hash IS NULL OR NEW.phone_hash IS NULL OR _s.pilot_hash <> NEW.phone_hash) THEN
      _state := 'held'; _reason := 'outside_pilot';
    ELSE
      _state := 'queued'; _reason := NULL;
    END IF;
    INSERT INTO private.website_hello_inbox (lead_id, state, reason)
    VALUES (NEW.lead_id, _state, _reason)
    ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'website inbox enqueue skipped (sqlstate %)', SQLSTATE;
  END;
  BEGIN
    PERFORM private.kick_website_hello();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'website hello wake skipped (sqlstate %)', SQLSTATE;
  END;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_website_hello(_lead_id uuid, _lease uuid, _result text, _provider_id text, _channel_id bigint, _agent_id integer, _reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _j private.website_hello_jobs%ROWTYPE;
  _now timestamptz := pg_catalog.clock_timestamp();
  _pid text := CASE WHEN _provider_id ~ '^[A-Za-z0-9_.:-]{1,64}$' THEN _provider_id END;
  _why text := CASE WHEN pg_catalog.lower(_reason) ~ '^[a-z0-9_]{1,40}$' THEN pg_catalog.lower(_reason) END;
  _chan bigint := CASE WHEN _channel_id > 0 THEN _channel_id END;
  _agent integer := CASE WHEN _agent_id > 0 THEN _agent_id END;
  _due timestamptz;
  _stopped boolean;
BEGIN
  IF _lead_id IS NULL OR _lease IS NULL OR _result IS NULL THEN RETURN false; END IF;
  SELECT * INTO _j FROM private.website_hello_jobs WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR _j.lease IS NULL OR _j.lease <> _lease OR _j.state NOT IN ('sending', 'checking') THEN
    RETURN false;
  END IF;
  _stopped := EXISTS (SELECT 1 FROM private.website_hello_stops st WHERE st.phone_hash = _j.phone_hash);
  IF _j.state = 'sending' THEN
    IF _result = 'assigned' THEN
      -- Only the pinned, single-recipient pilot may verify a delivered template
      -- and the private brief synchronously. The live queue still needs a webhook.
      IF _why='pilot_verified' THEN
        IF _stopped OR _pid IS NULL OR _chan IS NULL OR _agent IS NULL OR _j.provider_id IS NOT NULL
           OR _agent IS DISTINCT FROM (CASE _j.route WHEN 'jaya' THEN 630635 WHEN 'nanci' THEN 630633 END)
           OR public.website_thread_permitted(_lead_id,_lease,'pilot') IS NOT TRUE THEN
          RETURN false;
        END IF;
        UPDATE private.website_hello_jobs SET state='assigned', channel_id=_chan, agent_id=_agent,
          provider_id=_pid, accepted_at=_now, delivery='delivered', reason=_why, lease=NULL
          WHERE lead_id=_lead_id;
        RETURN true;
      END IF;
      -- Customer wrote first with this exact reference; no template was sent.
      IF _why IS DISTINCT FROM 'inbound_verified' OR _provider_id IS NOT NULL OR _j.provider_id IS NOT NULL
         OR _chan IS NULL OR _agent IS NULL
         OR _agent IS DISTINCT FROM (CASE _j.route WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 WHEN 'nanci' THEN 630633 WHEN 'ayushi' THEN 631180 END) THEN
        RETURN false;
      END IF;
      UPDATE private.website_hello_jobs
         SET state = 'assigned', channel_id = _chan, agent_id = _agent, reason = 'inbound_verified', lease = NULL
       WHERE lead_id = _lead_id;
      RETURN true;
    END IF;
    _pid := coalesce(_j.provider_id, _pid);
    _chan := coalesce(_j.channel_id, _chan);
    _agent := coalesce(_agent, _j.agent_id);
    IF _result = 'accepted' THEN
      IF _pid IS NULL THEN RETURN false; END IF;
      IF _stopped THEN
        UPDATE private.website_hello_jobs
           SET state = 'suppressed', provider_id = _pid, channel_id = _chan, agent_id = _agent, reason = 'opted_out',
               lease = NULL, accepted_at = _now
         WHERE lead_id = _lead_id;
        RETURN true;
      END IF;
      UPDATE private.website_hello_jobs
         SET state = 'waiting', provider_id = _pid, channel_id = _chan, agent_id = _agent, reason = NULL,
             lease = NULL, accepted_at = _now, next_lookup_at = _now + interval '30 seconds', lookup_count = 0
       WHERE lead_id = _lead_id;
      RETURN true;
    ELSIF _result IN ('review', 'suppressed', 'existing') THEN
      UPDATE private.website_hello_jobs
         SET state = _result, provider_id = _pid, channel_id = _chan, agent_id = _agent, reason = _why, lease = NULL
       WHERE lead_id = _lead_id;
      RETURN true;
    END IF;
    RETURN false;
  END IF;
  -- checking
  _chan := coalesce(_j.channel_id, _chan);
  _agent := coalesce(_agent, _j.agent_id);
  IF _result = 'waiting' THEN
    IF _stopped THEN
      UPDATE private.website_hello_jobs
         SET state = 'suppressed', reason = 'opted_out', channel_id = _chan, agent_id = _agent, lease = NULL
       WHERE lead_id = _lead_id;
      RETURN true;
    END IF;
    _due := _now + CASE _j.lookup_count
      WHEN 1 THEN interval '2 minutes'
      WHEN 2 THEN interval '5 minutes'
      WHEN 3 THEN interval '15 minutes'
      ELSE interval '60 minutes'
    END;
    IF _j.accepted_at IS NULL OR _due >= _j.accepted_at + interval '24 hours' THEN
      UPDATE private.website_hello_jobs
         SET state = 'review', reason = 'lookup_expired', channel_id = _chan, agent_id = _agent, lease = NULL
       WHERE lead_id = _lead_id;
    ELSE
      UPDATE private.website_hello_jobs
         SET state = 'waiting', next_lookup_at = _due, channel_id = _chan, agent_id = _agent, reason = _why, lease = NULL
       WHERE lead_id = _lead_id;
    END IF;
    RETURN true;
  ELSIF _result = 'assigned' THEN
    IF _agent IS NULL OR _chan IS NULL OR _stopped
       OR (_j.channel_id IS NOT NULL AND _j.channel_id IS DISTINCT FROM _chan)
       OR _agent IS DISTINCT FROM (CASE _j.route WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 WHEN 'nanci' THEN 630633 END)
    THEN RETURN false; END IF;
    UPDATE private.website_hello_jobs
       SET state = 'assigned', channel_id = _chan, agent_id = _agent, reason = _why, lease = NULL
     WHERE lead_id = _lead_id;
    RETURN true;
  ELSIF _result IN ('existing', 'review', 'suppressed') THEN
    UPDATE private.website_hello_jobs
       SET state = _result, channel_id = _chan, agent_id = _agent, reason = _why, lease = NULL
     WHERE lead_id = _lead_id;
    RETURN true;
  END IF;
  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.website_hello_list(_limit integer, _offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _uid uuid := (SELECT auth.uid());
  _lim integer := least(greatest(coalesce(_limit, 50), 0), 50);
  _off integer := greatest(coalesce(_offset, 0), 0);
  _out jsonb;
BEGIN
  IF _uid IS NULL
     OR private.current_profile_is_active() IS NOT TRUE
     OR public.is_ops_member(_uid) IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  WITH v AS (
    SELECT j.lead_id, j.created_at, j.reference, j.route, CASE WHEN l.lead_source_type::text='contact_form' AND l.insurance_flag IS NOT TRUE
             AND l.metadata_json->>'website_intent'='agent_onboarding' THEN 'agent_onboarding'
             ELSE l.lead_source_type::text END AS source,
           i.state AS inbox_state, i.agent_id AS inbox_agent_id, i.channel_id AS inbox_channel_id, i.reason AS inbox_reason,
           CASE WHEN st.phone_hash IS NOT NULL THEN 'suppressed' ELSE j.state END AS state,
           j.agent_id, j.channel_id, j.delivery, j.replied_at, j.accepted_at IS NOT NULL AS accepted
      FROM private.website_hello_jobs j
      JOIN public.leads l ON l.id = j.lead_id
      LEFT JOIN private.website_hello_inbox i ON i.lead_id = j.lead_id
      LEFT JOIN private.website_hello_stops st ON st.phone_hash = j.phone_hash
     WHERE public.can_view_lead(_uid, l.assigned_to)
  )
  SELECT pg_catalog.jsonb_build_object(
    'total', (SELECT count(*) FROM v),
    'rows', coalesce((
      SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p) ORDER BY p.created_at DESC, p.lead_id)
        FROM (SELECT * FROM v ORDER BY created_at DESC, lead_id LIMIT _lim OFFSET _off) p), '[]'::jsonb))
    INTO _out;
  RETURN _out;
END;
$$;

-- Keep the private fallback topic distinct even when a lead did not request WhatsApp.
CREATE OR REPLACE FUNCTION public.claim_website_inbox()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _now timestamptz;
  _day_start timestamptz;
  _s private.website_hello_settings%ROWTYPE;
  _i private.website_hello_inbox%ROWTYPE;
  _r record;
  _phone text;
  _state text;
  _reason text;
  _lease uuid;
  _made integer;
  _pass integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_inbox:claim', 0));
  _now := pg_catalog.clock_timestamp();
  -- Housekeeping: a create is never retried.
  UPDATE private.website_hello_inbox SET state = 'review', reason = 'create_stale', lease = NULL
   WHERE state = 'creating' AND leased_at < _now - interval '2 minutes';
  UPDATE private.website_hello_inbox SET state = 'review', reason = 'verify_stale', lease = NULL
   WHERE state = 'verifying' AND leased_at < _now - interval '2 minutes';
  UPDATE private.website_hello_inbox SET state = 'review', reason = 'create_expired'
   WHERE state = 'queued' AND created_at <= _now - interval '1 hour';
  UPDATE private.website_hello_inbox SET state = 'review', reason = 'verify_expired', lease = NULL
   WHERE state = 'waiting' AND coalesce(attempted_at, created_at) <= _now - interval '1 hour';
  SELECT * INTO _s FROM private.website_hello_settings WHERE id;
  IF _s.id IS NULL OR _s.inbox_mode NOT IN ('pilot', 'live')
     OR _s.inbox_enabled_from IS NULL OR _now < _s.inbox_enabled_from THEN
    RETURN NULL;
  END IF;
  _day_start := pg_catalog.date_trunc('day', _now AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
  SELECT count(*) INTO _made FROM private.website_hello_inbox WHERE attempted_at >= _day_start;
  -- Pass 1: new creates (subject to the daily limit). Pass 2: due verifications.
  FOR _pass IN 1..2 LOOP
    CONTINUE WHEN _pass = 1 AND _made >= least(_s.inbox_daily_limit, 500);
    FOR _i IN
      SELECT * FROM private.website_hello_inbox
       WHERE (_pass = 1 AND state = 'queued')
          OR (_pass = 2 AND state = 'waiting' AND next_verify_at <= _now)
       ORDER BY CASE WHEN _pass = 1 THEN created_at ELSE next_verify_at END, lead_id
       LIMIT 20
       FOR UPDATE SKIP LOCKED
    LOOP
      SELECT j.reference, j.route, j.phone_hash, l.mobile_number, l.email,
             CASE WHEN l.lead_source_type::text='contact_form' AND l.insurance_flag IS NOT TRUE
          AND l.metadata_json->>'website_intent'='agent_onboarding' THEN 'agent_onboarding'
          ELSE l.lead_source_type::text END AS source, l.emi_tenure,
             l.status::text AS status, l.outcome::text AS outcome, l.stage::text AS stage, l.closed_at
        INTO _r
        FROM private.website_hello_jobs j JOIN public.leads l ON l.id = j.lead_id
       WHERE j.lead_id = _i.lead_id;
      IF NOT FOUND THEN CONTINUE; END IF;
      _phone := private.website_hello_phone(_r.mobile_number);
      _state := NULL; _reason := NULL;
      IF _r.status IN ('converted', 'closed_lost') OR _r.outcome <> 'open'
         OR _r.stage IN ('won', 'lost', 'archived') OR _r.closed_at IS NOT NULL THEN
        _state := 'review'; _reason := 'lead_closed';
      ELSIF private.website_hello_hash(_phone) IS DISTINCT FROM _r.phone_hash
         OR (_phone IS NULL
             AND (pg_catalog.btrim(coalesce(_r.email, '')) ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') IS NOT TRUE) THEN
        _state := 'review'; _reason := 'contact_changed';
      ELSIF _i.created_at < _s.inbox_enabled_from THEN
        _state := CASE WHEN _pass = 1 THEN 'held' ELSE 'review' END; _reason := 'before_cutoff';
      ELSIF _s.inbox_mode = 'pilot'
            AND (_s.pilot_hash IS NULL OR _r.phone_hash IS NULL OR _s.pilot_hash <> _r.phone_hash) THEN
        _state := CASE WHEN _pass = 1 THEN 'held' ELSE 'review' END; _reason := 'outside_pilot';
      END IF;
      IF _state IS NOT NULL THEN
        UPDATE private.website_hello_inbox SET state = _state, reason = _reason, lease = NULL
         WHERE lead_id = _i.lead_id;
        CONTINUE;
      END IF;
      _lease := pg_catalog.gen_random_uuid();
      IF _pass = 1 THEN
        UPDATE private.website_hello_inbox
           SET state = 'creating', lease = _lease, leased_at = _now, attempted_at = _now, reason = NULL
         WHERE lead_id = _i.lead_id;
      ELSE
        UPDATE private.website_hello_inbox
           SET state = 'verifying', lease = _lease, leased_at = _now, verify_count = verify_count + 1
         WHERE lead_id = _i.lead_id;
      END IF;
      RETURN pg_catalog.jsonb_build_object(
        'lead_id', _i.lead_id, 'lease', _lease, 'reference', _r.reference, 'route', _r.route,
        'action', CASE WHEN _pass = 1 THEN 'create' ELSE 'verify' END,
        'channel_id', CASE WHEN _pass = 2 THEN _i.channel_id END,
        'source', _r.source, 'phone_tail', pg_catalog.right(_phone, 4),
        'tenure', _r.emi_tenure, 'mode', _s.inbox_mode);
    END LOOP;
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.finish_website_inbox(_lead_id uuid, _lease uuid, _result text, _channel_id bigint, _agent_id integer, _reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _i private.website_hello_inbox%ROWTYPE;
  _now timestamptz := pg_catalog.clock_timestamp();
  _why text := CASE WHEN pg_catalog.lower(_reason) ~ '^[a-z0-9_]{1,40}$' THEN pg_catalog.lower(_reason) END;
  _chan bigint;
  _agent integer;
  _routed integer;
BEGIN
  IF _lead_id IS NULL OR _lease IS NULL OR _result IS NULL THEN RETURN false; END IF;
  IF (_reason IS NOT NULL AND _why IS NULL) OR _channel_id <= 0 OR _agent_id <= 0 THEN RETURN false; END IF;
  SELECT * INTO _i FROM private.website_hello_inbox WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR _i.lease IS NULL OR _i.lease <> _lease OR _i.state NOT IN ('creating', 'verifying') THEN
    RETURN false;
  END IF;
  _chan := coalesce(_i.channel_id, _channel_id);
  _agent := coalesce(_agent_id, _i.agent_id);
  SELECT CASE j.route WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 WHEN 'nanci' THEN 630633 WHEN 'ayushi' THEN 631180 END
    INTO _routed FROM private.website_hello_jobs j WHERE j.lead_id = _lead_id;
  IF _result = 'assigned' THEN
    IF _chan IS NULL OR _agent IS NULL OR _agent IS DISTINCT FROM _routed THEN RETURN false; END IF;
    UPDATE private.website_hello_inbox
       SET state = 'assigned', channel_id = _chan, agent_id = _agent, reason = _why, lease = NULL
     WHERE lead_id = _lead_id;
    RETURN true;
  ELSIF _result = 'existing' THEN
    IF _chan IS NULL THEN RETURN false; END IF;
    UPDATE private.website_hello_inbox
       SET state = 'existing', channel_id = _chan, agent_id = _agent, reason = _why, lease = NULL
     WHERE lead_id = _lead_id;
    RETURN true;
  ELSIF _result = 'review' THEN
    UPDATE private.website_hello_inbox
       SET state = 'review', channel_id = _chan, agent_id = _agent, reason = _why, lease = NULL
     WHERE lead_id = _lead_id;
    RETURN true;
  ELSIF _result = 'waiting' THEN
    IF _chan IS NULL THEN RETURN false; END IF;
    IF _i.state = 'verifying' AND _i.verify_count >= 5 THEN
      UPDATE private.website_hello_inbox
         SET state = 'review', reason = 'verify_exhausted', channel_id = _chan, agent_id = _agent, lease = NULL
       WHERE lead_id = _lead_id;
    ELSE
      UPDATE private.website_hello_inbox
         SET state = 'waiting', next_verify_at = _now + interval '30 seconds',
             channel_id = _chan, agent_id = _agent, reason = _why, lease = NULL
       WHERE lead_id = _lead_id;
    END IF;
    RETURN true;
  END IF;
  RETURN false;
END;
$$;

-- A database mode mismatch, a previous widget queue entry, or a missing binding
-- must never enable an outbound send. This is checked again before every write.
CREATE FUNCTION public.website_thread_permitted(_lead_id uuid, _lease uuid, _mode text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.website_hello_permitted(_lead_id,_lease)
    AND EXISTS (SELECT FROM private.website_hello_settings s
      JOIN private.website_hello_jobs j ON j.lead_id=_lead_id
      JOIN private.website_hello_inbox i ON i.lead_id=j.lead_id
      JOIN public.leads l ON l.id=j.lead_id
      JOIN private.website_hello_owner_bindings b ON b.agent_id=CASE j.route
        WHEN 'jaya' THEN 630635 WHEN 'nanci' THEN 630633 WHEN 'shibani' THEN 630640 END
      JOIN public.profiles p ON p.user_id=b.staff_id AND p.status::text='active'
      WHERE s.id AND s.dispatch_enabled AND s.mode=_mode AND _mode IN ('pilot','live')
        AND private.website_hello_intake_enabled(l.mobile_number,l.metadata_json)
        AND i.state='held' AND i.reason='whatsapp_only' AND i.channel_id IS NULL
        AND j.created_at>=b.enabled_from AND b.staff_id=l.assigned_to
        AND public.is_ops_member(b.staff_id) AND l.import_batch_id IS NULL);
$$;
REVOKE ALL ON FUNCTION public.website_thread_permitted(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.website_thread_permitted(uuid,uuid,text) TO service_role;

CREATE FUNCTION public.website_thread_context(_lead_id uuid, _lease uuid, _mode text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT pg_catalog.jsonb_build_object(
    'lead',pg_catalog.jsonb_build_object(
      'id',l.id,'full_name',l.full_name,'mobile_number',l.mobile_number,
      'email',l.email,'company_name',l.company_name,'city',l.city,
      'lead_source_type',l.lead_source_type,'insurance_flag',l.insurance_flag,
      'message',pg_catalog.left(l.message,800),'destination_type',l.destination_type,
      'metadata_json',pg_catalog.jsonb_build_object(
        'website_whatsapp',l.metadata_json->'website_whatsapp',
        'website_intent',CASE WHEN l.lead_source_type::text='contact_form' AND l.insurance_flag IS NOT TRUE
             AND l.metadata_json->>'website_intent'='agent_onboarding' THEN 'agent_onboarding' END,
        'enquiry_budget_label',l.metadata_json->'enquiry_budget_label',
        'enquiry_trip_amount',l.metadata_json->'enquiry_trip_amount',
        'enquiry_destination',l.metadata_json->'enquiry_destination',
        'enquiry_travel_month',l.metadata_json->'enquiry_travel_month')),
    'receipt',pg_catalog.jsonb_build_object('created_at',j.created_at,'accepted_at',j.accepted_at,
      'provider_id',j.provider_id,'delivery',j.delivery))
  FROM private.website_hello_jobs j JOIN public.leads l ON l.id=j.lead_id
  WHERE j.lead_id=_lead_id AND public.website_thread_permitted(_lead_id,_lease,_mode);
$$;
REVOKE ALL ON FUNCTION public.website_thread_context(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.website_thread_context(uuid,uuid,text) TO service_role;

-- Preserve the intake RPC signature, grants, session minting and deduplication.
-- Verify both bindings before installing this routing change.
CREATE OR REPLACE FUNCTION public.upsert_lead_with_dedup(_full_name text, _email text DEFAULT NULL::text, _mobile_number text DEFAULT NULL::text, _company_name text DEFAULT NULL::text, _message text DEFAULT NULL::text, _audience_type public.audience_type DEFAULT NULL::public.audience_type, _lead_source_page text DEFAULT NULL::text, _lead_source_type public.lead_source_type DEFAULT NULL::public.lead_source_type, _quote_file_url text DEFAULT NULL::text, _quote_file_name text DEFAULT NULL::text, _quote_amount numeric DEFAULT NULL::numeric, _city text DEFAULT NULL::text, _destination_type text DEFAULT NULL::text, _detected_trip_type text DEFAULT 'unknown'::text, _emi_flag boolean DEFAULT false, _insurance_flag boolean DEFAULT false, _pg_flag boolean DEFAULT false, _website_url text DEFAULT NULL::text, _metadata_json jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _existing_id uuid;
  _existing_assignee uuid;
  _result_id uuid;
  _cutoff timestamptz := pg_catalog.now() - interval '24 hours';
  _assignee uuid;
  _normalized_mobile text := pg_catalog.regexp_replace(coalesce(_mobile_number, ''), '[^0-9]+', '', 'g');
  _normalized_email text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(_email, ''))), '');
  _incoming_metadata jsonb := coalesce(_metadata_json, '{}'::jsonb);
  _source_text text := _lead_source_type::text;
  _mints_session boolean;
  _scope text;
  _fingerprint bytea;
  _lock_key bigint;
  _review_token uuid;
  _uid_shibani  uuid := '301e2938-8952-4cf1-ba33-4c26d2f88bc6';
  _uid_ayushi   uuid := '078484c9-32d3-4203-a334-6ee5bee926a9';
  _target_agent integer;
BEGIN
  IF _normalized_mobile IS NOT NULL AND _normalized_mobile <> '' AND pg_catalog.length(_normalized_mobile) > 10 THEN
    _normalized_mobile := pg_catalog.right(_normalized_mobile, 10);
  END IF;
  IF _normalized_mobile = '' THEN _normalized_mobile := NULL; END IF;
  IF _normalized_mobile IS NOT NULL THEN
    IF pg_catalog.length(_normalized_mobile) <> 10 THEN
      RETURN jsonb_build_object('error', 'Invalid mobile number: must be 10 digits', 'id', null, 'is_duplicate', false);
    END IF;
    IF pg_catalog.left(_normalized_mobile, 1) NOT IN ('6', '7', '8', '9') THEN
      RETURN jsonb_build_object('error', 'Invalid mobile number: must start with 6, 7, 8, or 9', 'id', null, 'is_duplicate', false);
    END IF;
  END IF;
  -- The reserved scope key never reaches lead data.
  IF pg_catalog.jsonb_typeof(_incoming_metadata) = 'object' THEN
    IF pg_catalog.jsonb_typeof(_incoming_metadata -> '__submission_scope') = 'string' THEN
      _scope := _incoming_metadata ->> '__submission_scope';
    END IF;
    _incoming_metadata := _incoming_metadata - '__submission_scope';
  END IF;
  _mints_session := coalesce(_source_text IN ('itinerary_upload', 'agent_quote_review', 'traveler_quote_unlock'), false);
  -- Other sources: collapse only a byte-identical submission from the same page nonce within 24h.
  IF NOT _mints_session AND _scope IS NOT NULL AND pg_catalog.length(_scope) BETWEEN 32 AND 200 THEN
    _fingerprint := pg_catalog.sha256(pg_catalog.convert_to(
      jsonb_build_object(
        'scope', _scope,
        'full_name', _full_name,
        'email', _normalized_email,
        'mobile', _normalized_mobile,
        'company_name', _company_name,
        'message', _message,
        'audience_type', _audience_type::text,
        'lead_source_page', _lead_source_page,
        'lead_source_type', _source_text,
        'quote_file_url', _quote_file_url,
        'quote_file_name', _quote_file_name,
        'quote_amount', _quote_amount,
        'city', _city,
        'destination_type', _destination_type,
        'detected_trip_type', _detected_trip_type,
        'emi_flag', _emi_flag,
        'insurance_flag', _insurance_flag,
        'pg_flag', _pg_flag,
        'website_url', _website_url,
        'metadata', _incoming_metadata
      )::text, 'UTF8'));
    -- Serialise concurrent identical submissions so exactly one inserts.
    _lock_key := pg_catalog.hashtextextended(pg_catalog.encode(_fingerprint, 'hex'), 0);
    PERFORM pg_catalog.pg_advisory_xact_lock(_lock_key);
    SELECT f.lead_id, l.assigned_to INTO _existing_id, _existing_assignee
    FROM private.lead_submission_fingerprints f
    JOIN public.leads l ON l.id = f.lead_id
    WHERE f.fingerprint = _fingerprint
      AND f.created_at >= _cutoff;
    IF _existing_id IS NOT NULL THEN
      -- Same submission repeated: no update, no activity, no session.
      RETURN jsonb_build_object('id', _existing_id, 'is_duplicate', true, 'assigned_to', _existing_assignee);
    END IF;
    DELETE FROM private.lead_submission_fingerprints WHERE fingerprint = _fingerprint;
  END IF;
  CASE _source_text
    WHEN 'contact_form' THEN _assignee := _uid_shibani;
    WHEN 'demo_request' THEN _assignee := _uid_shibani;
    WHEN 'support_request' THEN _assignee := _uid_shibani;
    WHEN 'traveler_quote_unlock' THEN _assignee := _uid_shibani;
    WHEN 'agent_quote_review' THEN _assignee := _uid_shibani;
    WHEN 'itinerary_upload' THEN _assignee := _uid_shibani;
    WHEN 'traveler_emi_enquiry' THEN _assignee := _uid_shibani;
    WHEN 'sandbox_access_request' THEN _assignee := _uid_shibani;
    WHEN 'production_access_request' THEN _assignee := _uid_shibani;
    WHEN 'integration_query' THEN _assignee := _uid_shibani;
    WHEN 'insurance_query' THEN _assignee := _uid_ayushi;
    ELSE
      SELECT ur.user_id INTO _assignee
      FROM public.user_roles ur
      JOIN public.profiles p ON p.user_id = ur.user_id AND p.status = 'active'
      WHERE ur.role::text IN ('team_supervisor', 'admin', 'super_admin')
      ORDER BY (
        SELECT count(*) FROM public.leads l
        WHERE l.assigned_to = ur.user_id AND l.status::text NOT IN ('converted', 'closed_lost')
      ) ASC, ur.user_id
      LIMIT 1;
  END CASE;
  IF _insurance_flag = true AND _assignee IS DISTINCT FROM _uid_ayushi THEN
    IF _lead_source_type IS NULL OR _source_text = 'contact_form' THEN
      _assignee := _uid_ayushi;
    END IF;
  END IF;
  -- Preserve the installed CRM route unless this submission is in scope.
  IF (SELECT auth.uid()) IS NULL AND private.website_hello_intake_enabled(_normalized_mobile,_incoming_metadata) THEN
    IF _source_text='traveler_emi_enquiry' AND _lead_source_page='/for-travelers' THEN
      _target_agent := 630635;
    ELSIF _lead_source_page='contact' AND (_source_text='insurance_query' OR
         (_source_text='contact_form' AND (_insurance_flag IS TRUE OR
            _incoming_metadata->>'website_intent'='agent_onboarding'))) THEN
      _target_agent := 630633;
    END IF;
  END IF;
  IF _target_agent IS NOT NULL THEN
    -- A missing or disabled mapping goes to unassigned review, never another RM.
    SELECT b.staff_id INTO _assignee
      FROM private.website_hello_owner_bindings b JOIN public.profiles p ON p.user_id=b.staff_id
     WHERE b.agent_id=_target_agent AND b.enabled_from<=pg_catalog.now()
       AND p.status::text='active' AND public.is_ops_member(b.staff_id);
  END IF;
  _result_id := pg_catalog.gen_random_uuid();
  INSERT INTO public.leads (
    id, full_name, email, mobile_number, company_name, message,
    audience_type, lead_source_page, lead_source_type,
    quote_file_url, quote_file_name, quote_amount,
    city, destination_type, detected_trip_type,
    emi_flag, insurance_flag, pg_flag,
    website_url, metadata_json, assigned_to
  ) VALUES (
    _result_id, _full_name, _normalized_email, _normalized_mobile,
    _company_name, _message, _audience_type, _lead_source_page, _lead_source_type,
    _quote_file_url, _quote_file_name, _quote_amount,
    _city, _destination_type, _detected_trip_type,
    _emi_flag, _insurance_flag, _pg_flag,
    _website_url, _incoming_metadata, _assignee
  );
  IF _fingerprint IS NOT NULL THEN
    INSERT INTO private.lead_submission_fingerprints (fingerprint, lead_id)
    VALUES (_fingerprint, _result_id);
  END IF;
  IF _mints_session THEN
    -- Opaque secret returned once; only its SHA-256 digest is stored.
    _review_token := pg_catalog.gen_random_uuid();
    INSERT INTO private.trip_access_sessions (token_digest, lead_id, source, expires_at)
    VALUES (
      pg_catalog.sha256(pg_catalog.uuid_send(_review_token)),
      _result_id,
      _lead_source_type,
      pg_catalog.now() + interval '2 hours'
    );
    RETURN jsonb_build_object(
      'id', _result_id,
      'is_duplicate', false,
      'assigned_to', _assignee,
      'review_token', _review_token
    );
  END IF;
  RETURN jsonb_build_object(
    'id', _result_id,
    'is_duplicate', false,
    'assigned_to', _assignee
  );
END;
$function$;
