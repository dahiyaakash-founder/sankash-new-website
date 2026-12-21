-- Website -> WhatsApp hello queue. Private, default OFF, no backfill.

CREATE TABLE private.website_hello_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  mode text NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'pilot', 'live')),
  enabled_from timestamptz,
  pilot_hash text CHECK (pilot_hash ~ '^[0-9a-f]{64}$'),
  daily_limit integer NOT NULL DEFAULT 1 CHECK (daily_limit BETWEEN 0 AND 25),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE private.website_hello_settings FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.website_hello_settings ENABLE ROW LEVEL SECURITY;
INSERT INTO private.website_hello_settings (id, mode) VALUES (true, 'off');

CREATE TABLE private.website_hello_stops (
  phone_hash text PRIMARY KEY CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
  source text NOT NULL CHECK (source IN ('staff', 'inbound')),
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE private.website_hello_stops FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.website_hello_stops ENABLE ROW LEVEL SECURITY;

CREATE TABLE private.website_hello_jobs (
  lead_id uuid PRIMARY KEY REFERENCES public.leads(id) ON DELETE CASCADE,
  reference text NOT NULL UNIQUE CHECK (reference ~ '^SK-[0-9A-F]{12}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  phone_hash text CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
  opted_in boolean NOT NULL,
  route text NOT NULL CHECK (route IN ('jaya', 'ayushi', 'shibani')),
  state text NOT NULL CHECK (state IN ('manual', 'suppressed', 'held', 'queued', 'sending', 'waiting', 'checking', 'assigned', 'existing', 'review')),
  provider_id text CHECK (provider_id ~ '^[A-Za-z0-9_.:-]{1,64}$'),
  channel_id bigint CHECK (channel_id > 0),
  agent_id integer CHECK (agent_id > 0),
  reason text CHECK (reason ~ '^[a-z0-9_]{1,40}$'),
  lease uuid,
  leased_at timestamptz,
  attempted_at timestamptz,
  accepted_at timestamptz,
  next_lookup_at timestamptz,
  lookup_count integer NOT NULL DEFAULT 0 CHECK (lookup_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX website_hello_jobs_state_idx ON private.website_hello_jobs (state, created_at);
CREATE INDEX website_hello_jobs_phone_attempt_idx ON private.website_hello_jobs (phone_hash, attempted_at);
CREATE INDEX website_hello_jobs_attempted_idx ON private.website_hello_jobs (attempted_at);
REVOKE ALL ON TABLE private.website_hello_jobs FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.website_hello_jobs ENABLE ROW LEVEL SECURITY;

-- Internal helpers (not exposed).
CREATE FUNCTION private.website_hello_phone(_raw text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN d ~ '^[6-9][0-9]{9}$' THEN d
    WHEN d ~ '^91[6-9][0-9]{9}$' OR d ~ '^0[6-9][0-9]{9}$' THEN pg_catalog.right(d, 10)
  END
  FROM (SELECT pg_catalog.regexp_replace(coalesce(_raw, ''), '[^0-9]+', '', 'g') AS d) x;
$$;

CREATE FUNCTION private.website_hello_hash(_phone text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(_phone, 'UTF8')), 'hex');
$$;

REVOKE ALL ON FUNCTION private.website_hello_phone(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.website_hello_hash(text) FROM PUBLIC, anon, authenticated, service_role;

-- Held rows never change; identity fields of any row never change.
CREATE FUNCTION private.guard_website_hello_job()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.state = 'held' THEN
    RAISE EXCEPTION 'held website hello rows are immutable' USING ERRCODE = '42501';
  END IF;
  IF NEW.lead_id IS DISTINCT FROM OLD.lead_id OR NEW.reference IS DISTINCT FROM OLD.reference
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.phone_hash IS DISTINCT FROM OLD.phone_hash
     OR NEW.opted_in IS DISTINCT FROM OLD.opted_in OR NEW.route IS DISTINCT FROM OLD.route THEN
    RAISE EXCEPTION 'website hello identity fields are immutable' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_website_hello_job() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_website_hello_job BEFORE UPDATE ON private.website_hello_jobs
FOR EACH ROW EXECUTE FUNCTION private.guard_website_hello_job();

-- Enqueue on new website submissions and on the first anonymous-upload unlock.
CREATE FUNCTION private.enqueue_website_hello()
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
      WHEN _src = 'insurance_query' OR (_src = 'contact_form' AND NEW.insurance_flag IS TRUE) THEN 'ayushi'
      ELSE 'shibani'
    END;

    _hash := CASE WHEN _phone IS NOT NULL THEN private.website_hello_hash(_phone) END;
    _opted := _phone IS NOT NULL
      AND coalesce((NEW.metadata_json -> 'website_whatsapp') = '{"version":"website_enquiry_v1","granted":true}'::jsonb, false);

    SELECT * INTO _s FROM private.website_hello_settings WHERE id;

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
REVOKE ALL ON FUNCTION private.enqueue_website_hello() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER enqueue_website_hello
AFTER INSERT OR UPDATE OF lead_source_type ON public.leads
FOR EACH ROW EXECUTE FUNCTION private.enqueue_website_hello();

-- Worker: claim one unit of work.
CREATE FUNCTION public.claim_website_hello()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _now timestamptz;
  _day_start timestamptz;
  _s private.website_hello_settings%ROWTYPE;
  _j private.website_hello_jobs%ROWTYPE;
  _l record;
  _phone text;
  _state text;
  _reason text;
  _lease uuid;
  _sent_today integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim', 0));
  _now := pg_catalog.clock_timestamp();

  -- Housekeeping: nothing is ever re-sent.
  UPDATE private.website_hello_jobs SET state = 'review', reason = 'send_stale', lease = NULL
   WHERE state = 'sending' AND attempted_at < _now - interval '2 minutes';
  UPDATE private.website_hello_jobs SET state = 'review', reason = 'lookup_stale', lease = NULL
   WHERE state = 'checking' AND leased_at < _now - interval '2 minutes';
  UPDATE private.website_hello_jobs SET state = 'review', reason = 'lookup_expired', lease = NULL
   WHERE state = 'waiting' AND accepted_at <= _now - interval '24 hours';
  UPDATE private.website_hello_jobs SET state = 'manual', reason = 'send_window_missed'
   WHERE state = 'queued' AND created_at <= _now - interval '10 minutes';

  SELECT * INTO _s FROM private.website_hello_settings WHERE id;
  IF _s.id IS NULL OR _s.mode NOT IN ('pilot', 'live') OR _s.enabled_from IS NULL OR _now < _s.enabled_from THEN
    RETURN NULL;
  END IF;

  _day_start := pg_catalog.date_trunc('day', _now AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
  SELECT count(*) INTO _sent_today FROM private.website_hello_jobs WHERE attempted_at >= _day_start;

  IF _sent_today < least(_s.daily_limit, 25) THEN
    FOR _j IN
      SELECT * FROM private.website_hello_jobs
       WHERE state = 'queued'
       ORDER BY created_at, lead_id
       LIMIT 20
       FOR UPDATE SKIP LOCKED
    LOOP
      SELECT l.mobile_number, l.metadata_json, l.status::text AS status, l.outcome::text AS outcome,
             l.stage::text AS stage, l.closed_at
        INTO _l FROM public.leads l WHERE l.id = _j.lead_id;
      _phone := private.website_hello_phone(_l.mobile_number);
      _state := NULL; _reason := NULL;

      IF _phone IS NULL OR _j.phone_hash IS NULL OR private.website_hello_hash(_phone) <> _j.phone_hash THEN
        _state := 'manual'; _reason := 'phone_changed';
      ELSIF NOT _j.opted_in
         OR ((_l.metadata_json -> 'website_whatsapp') = '{"version":"website_enquiry_v1","granted":true}'::jsonb) IS NOT TRUE THEN
        _state := 'manual'; _reason := 'opt_in_withdrawn';
      ELSIF EXISTS (SELECT 1 FROM private.website_hello_stops st WHERE st.phone_hash = _j.phone_hash) THEN
        _state := 'suppressed'; _reason := 'opted_out';
      ELSIF _l.status IN ('converted', 'closed_lost') OR _l.outcome <> 'open'
         OR _l.stage IN ('won', 'lost', 'archived') OR _l.closed_at IS NOT NULL THEN
        _state := 'manual'; _reason := 'lead_closed';
      ELSIF _j.created_at < _s.enabled_from THEN
        _state := 'held'; _reason := 'before_cutoff';
      ELSIF _s.mode = 'pilot' AND (_s.pilot_hash IS NULL OR _s.pilot_hash <> _j.phone_hash) THEN
        _state := 'held'; _reason := 'outside_pilot';
      ELSIF EXISTS (SELECT 1 FROM private.website_hello_jobs o
                     WHERE o.phone_hash = _j.phone_hash AND o.lead_id <> _j.lead_id
                       AND o.attempted_at > _now - interval '24 hours') THEN
        _state := 'manual'; _reason := 'phone_rate_limited';
      END IF;

      IF _state IS NOT NULL THEN
        UPDATE private.website_hello_jobs SET state = _state, reason = _reason WHERE lead_id = _j.lead_id;
        CONTINUE;
      END IF;

      _lease := pg_catalog.gen_random_uuid();
      UPDATE private.website_hello_jobs
         SET state = 'sending', lease = _lease, leased_at = _now, attempted_at = _now, reason = NULL
       WHERE lead_id = _j.lead_id;
      RETURN pg_catalog.jsonb_build_object(
        'lead_id', _j.lead_id, 'reference', _j.reference, 'route', _j.route, 'phone', _phone,
        'lease', _lease, 'action', 'send', 'channel_id', NULL, 'attempt', 1);
    END LOOP;
  END IF;

  FOR _j IN
    SELECT * FROM private.website_hello_jobs
     WHERE state = 'waiting' AND next_lookup_at <= _now
     ORDER BY next_lookup_at, lead_id
     LIMIT 20
     FOR UPDATE SKIP LOCKED
  LOOP
    SELECT l.mobile_number INTO _l FROM public.leads l WHERE l.id = _j.lead_id;
    _phone := private.website_hello_phone(_l.mobile_number);
    IF _phone IS NULL OR _j.phone_hash IS NULL OR private.website_hello_hash(_phone) <> _j.phone_hash THEN
      UPDATE private.website_hello_jobs SET state = 'review', reason = 'phone_changed', lease = NULL
       WHERE lead_id = _j.lead_id;
      CONTINUE;
    END IF;

    _lease := pg_catalog.gen_random_uuid();
    UPDATE private.website_hello_jobs
       SET state = 'checking', lease = _lease, leased_at = _now, lookup_count = lookup_count + 1
     WHERE lead_id = _j.lead_id;
    RETURN pg_catalog.jsonb_build_object(
      'lead_id', _j.lead_id, 'reference', _j.reference, 'route', _j.route, 'phone', _phone,
      'lease', _lease, 'action', 'lookup', 'channel_id', _j.channel_id, 'attempt', _j.lookup_count + 1);
  END LOOP;

  RETURN NULL;
END;
$$;

-- Worker: report the outcome of a claimed unit.
CREATE FUNCTION public.finish_website_hello(_lead_id uuid, _lease uuid, _result text, _provider_id text, _channel_id bigint, _agent_id integer, _reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _j private.website_hello_jobs%ROWTYPE;
  _now timestamptz := pg_catalog.clock_timestamp();
  _pid text := CASE WHEN _provider_id ~ '^[A-Za-z0-9_.:-]{1,64}$' THEN _provider_id END;
  _why text := CASE WHEN pg_catalog.lower(_reason) ~ '^[a-z0-9_]{1,40}$' THEN pg_catalog.lower(_reason) END;
  _chan bigint := CASE WHEN _channel_id > 0 THEN _channel_id END;
  _agent integer := CASE WHEN _agent_id > 0 THEN _agent_id END;
  _due timestamptz;
BEGIN
  IF _lead_id IS NULL OR _lease IS NULL OR _result IS NULL THEN RETURN false; END IF;

  SELECT * INTO _j FROM private.website_hello_jobs WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR _j.lease IS NULL OR _j.lease <> _lease OR _j.state NOT IN ('sending', 'checking') THEN
    RETURN false;
  END IF;

  _pid := coalesce(_j.provider_id, _pid);
  _chan := coalesce(_j.channel_id, _chan);
  _agent := coalesce(_agent, _j.agent_id);

  IF _j.state = 'sending' THEN
    IF _result = 'accepted' THEN
      IF _pid IS NULL THEN RETURN false; END IF;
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
  IF _result = 'waiting' THEN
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
    IF _agent IS NULL OR _chan IS NULL THEN RETURN false; END IF;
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

-- Worker: authenticated inbound STOP.
CREATE FUNCTION public.suppress_website_hello(_phone text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _hash text;
BEGIN
  IF (_phone ~ '^[6-9][0-9]{9}$') IS NOT TRUE THEN RETURN false; END IF;
  _hash := private.website_hello_hash(_phone);
  INSERT INTO private.website_hello_stops (phone_hash, source) VALUES (_hash, 'inbound') ON CONFLICT DO NOTHING;
  UPDATE private.website_hello_jobs SET state = 'suppressed', reason = 'opted_out'
   WHERE phone_hash = _hash AND state = 'queued';
  RETURN true;
END;
$$;

-- Staff: read the hello status of a lead they can see.
CREATE FUNCTION public.website_hello_status(_lead_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _uid uuid := (SELECT auth.uid());
  _out jsonb;
BEGIN
  IF _uid IS NULL OR _lead_id IS NULL
     OR private.current_profile_is_active() IS NOT TRUE
     OR public.is_ops_member(_uid) IS NOT TRUE
     OR NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.id = _lead_id AND public.can_view_lead(_uid, l.assigned_to)) THEN
    RETURN NULL;
  END IF;
  SELECT pg_catalog.jsonb_build_object(
    'reference', j.reference, 'route', j.route, 'state', j.state, 'opted_in', j.opted_in,
    'agent_id', j.agent_id, 'channel_id', j.channel_id, 'reason', j.reason,
    'accepted', j.accepted_at IS NOT NULL)
    INTO _out FROM private.website_hello_jobs j WHERE j.lead_id = _lead_id;
  RETURN _out;
END;
$$;

-- Staff: record a STOP for the original number of a lead they can see.
CREATE FUNCTION public.stop_website_hello(_lead_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _uid uuid := (SELECT auth.uid());
  _hash text;
BEGIN
  IF _uid IS NULL OR _lead_id IS NULL
     OR private.current_profile_is_active() IS NOT TRUE
     OR public.is_ops_member(_uid) IS NOT TRUE
     OR NOT EXISTS (SELECT 1 FROM public.leads l WHERE l.id = _lead_id AND public.can_view_lead(_uid, l.assigned_to)) THEN
    RETURN false;
  END IF;
  SELECT j.phone_hash INTO _hash FROM private.website_hello_jobs j WHERE j.lead_id = _lead_id;
  IF _hash IS NULL THEN RETURN false; END IF;
  INSERT INTO private.website_hello_stops (phone_hash, source) VALUES (_hash, 'staff') ON CONFLICT DO NOTHING;
  UPDATE private.website_hello_jobs SET state = 'suppressed', reason = 'opted_out'
   WHERE phone_hash = _hash AND state = 'queued';
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_website_hello() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.finish_website_hello(uuid, uuid, text, text, bigint, integer, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.suppress_website_hello(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.website_hello_status(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.stop_website_hello(uuid) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.claim_website_hello() TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_website_hello(uuid, uuid, text, text, bigint, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.suppress_website_hello(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_status(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.stop_website_hello(uuid) TO authenticated;