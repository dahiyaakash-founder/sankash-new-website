-- Follow-up to 0006/0007: staff ticket queue, delivery/reply events, staff list, event-driven wake.
-- Everything is default OFF. No backfill, no extensions, no schedules, no HTTP requests.

ALTER TABLE private.website_hello_settings
  ADD COLUMN inbox_mode text NOT NULL DEFAULT 'off'
    CONSTRAINT website_hello_settings_inbox_mode_check CHECK (inbox_mode IN ('off', 'pilot', 'live')),
  ADD COLUMN inbox_enabled_from timestamptz,
  ADD COLUMN inbox_daily_limit integer NOT NULL DEFAULT 1
    CONSTRAINT website_hello_settings_inbox_daily_limit_check CHECK (inbox_daily_limit BETWEEN 0 AND 500),
  ADD COLUMN dispatch_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE private.website_hello_jobs
  ADD COLUMN delivery text
    CONSTRAINT website_hello_jobs_delivery_check CHECK (delivery IN ('sent', 'delivered', 'read', 'failed')),
  ADD COLUMN replied_at timestamptz;
CREATE INDEX website_hello_jobs_provider_idx ON private.website_hello_jobs (provider_id) WHERE provider_id IS NOT NULL;

CREATE TABLE private.website_hello_inbox (
  lead_id uuid PRIMARY KEY REFERENCES private.website_hello_jobs(lead_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL CHECK (state IN ('held', 'queued', 'creating', 'verifying', 'waiting', 'assigned', 'existing', 'review')),
  channel_id bigint CHECK (channel_id > 0),
  agent_id integer CHECK (agent_id > 0),
  reason text CHECK (reason ~ '^[a-z0-9_]{1,40}$'),
  lease uuid,
  leased_at timestamptz,
  attempted_at timestamptz,
  next_verify_at timestamptz,
  verify_count integer NOT NULL DEFAULT 0 CHECK (verify_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX website_hello_inbox_state_idx ON private.website_hello_inbox (state, created_at);
CREATE INDEX website_hello_inbox_attempted_idx ON private.website_hello_inbox (attempted_at);
REVOKE ALL ON TABLE private.website_hello_inbox FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.website_hello_inbox ENABLE ROW LEVEL SECURITY;

CREATE TABLE private.website_hello_wakes (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX website_hello_wakes_created_idx ON private.website_hello_wakes (created_at);
REVOKE ALL ON TABLE private.website_hello_wakes FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.website_hello_wakes ENABLE ROW LEVEL SECURITY;

-- Held ticket rows never change; identity fields never change.
CREATE FUNCTION private.guard_website_hello_inbox()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF OLD.state = 'held' THEN
    RAISE EXCEPTION 'held website inbox rows are immutable' USING ERRCODE = '42501';
  END IF;
  IF NEW.lead_id IS DISTINCT FROM OLD.lead_id OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'website inbox identity fields are immutable' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_website_hello_inbox() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_website_hello_inbox BEFORE UPDATE ON private.website_hello_inbox
FOR EACH ROW EXECUTE FUNCTION private.guard_website_hello_inbox();

-- Wake: queue one async request to the backend function, only when switched on and work is due.
CREATE FUNCTION private.kick_website_hello()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _s private.website_hello_settings%ROWTYPE;
  _now timestamptz := pg_catalog.clock_timestamp();
  _token text;
  _due boolean;
BEGIN
  BEGIN
    SELECT * INTO _s FROM private.website_hello_settings WHERE id;
    IF _s.id IS NULL OR _s.dispatch_enabled IS NOT TRUE THEN RETURN false; END IF;

    _due := (
      _s.mode IN ('pilot', 'live') AND _s.enabled_from IS NOT NULL AND _s.enabled_from <= _now
      AND EXISTS (SELECT 1 FROM private.website_hello_jobs j
                   WHERE j.state = 'queued'
                      OR (j.state = 'waiting' AND j.next_lookup_at <= _now)
                      OR (j.state = 'sending' AND j.attempted_at < _now - interval '2 minutes')
                      OR (j.state = 'checking' AND j.leased_at < _now - interval '2 minutes'))
    ) OR (
      _s.inbox_mode IN ('pilot', 'live') AND _s.inbox_enabled_from IS NOT NULL AND _s.inbox_enabled_from <= _now
      AND EXISTS (SELECT 1 FROM private.website_hello_inbox i
                   WHERE i.state = 'queued'
                      OR (i.state = 'waiting' AND i.next_verify_at <= _now)
                      OR (i.state IN ('creating', 'verifying') AND i.leased_at < _now - interval '2 minutes'))
    );
    IF _due IS NOT TRUE THEN RETURN false; END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                    WHERE n.nspname = 'net' AND p.proname = 'http_post') THEN
      RETURN false;
    END IF;

    DELETE FROM private.website_hello_wakes WHERE created_at < _now - interval '60 seconds';
    _token := pg_catalog.gen_random_uuid()::text;
    INSERT INTO private.website_hello_wakes (token_hash) VALUES (private.website_hello_hash(_token));

    PERFORM net.http_post(
      url := 'https://getrckogktmhklqtsjmu.supabase.co/functions/v1/website-hello',
      body := '{}'::jsonb,
      headers := pg_catalog.jsonb_build_object('Content-Type', 'application/json', 'x-website-dispatch', _token));
    RETURN true;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'website hello wake skipped (sqlstate %)', SQLSTATE;
    RETURN false;
  END;
END;
$$;
REVOKE ALL ON FUNCTION private.kick_website_hello() FROM PUBLIC, anon, authenticated, service_role;

-- One ticket row per NEW hello job, independent of WhatsApp consent. Never blocks the lead save.
CREATE FUNCTION private.enqueue_website_inbox()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _s private.website_hello_settings%ROWTYPE;
  _state text;
  _reason text;
BEGIN
  BEGIN
    SELECT * INTO _s FROM private.website_hello_settings WHERE id;
    IF _s.id IS NULL OR _s.inbox_mode NOT IN ('pilot', 'live') THEN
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
REVOKE ALL ON FUNCTION private.enqueue_website_inbox() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER enqueue_website_inbox AFTER INSERT ON private.website_hello_jobs
FOR EACH ROW EXECUTE FUNCTION private.enqueue_website_inbox();

-- Worker: claim one ticket unit.
CREATE FUNCTION public.claim_website_inbox()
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
             l.lead_source_type::text AS source, l.emi_tenure,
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

-- Worker: recheck immediately before any ticket write.
CREATE FUNCTION public.website_inbox_permitted(_lead_id uuid, _lease uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((
    SELECT true
      FROM private.website_hello_inbox i
      JOIN private.website_hello_jobs j ON j.lead_id = i.lead_id
      JOIN public.leads l ON l.id = i.lead_id
      JOIN private.website_hello_settings s ON s.id
     WHERE i.lead_id = _lead_id
       AND _lease IS NOT NULL AND i.lease = _lease
       AND i.state IN ('creating', 'verifying')
       AND i.leased_at > pg_catalog.clock_timestamp() - interval '60 seconds'
       AND s.inbox_mode IN ('pilot', 'live')
       AND s.inbox_enabled_from IS NOT NULL
       AND s.inbox_enabled_from <= pg_catalog.clock_timestamp()
       AND i.created_at >= s.inbox_enabled_from
       AND (s.inbox_mode = 'live' OR (s.pilot_hash IS NOT NULL AND s.pilot_hash = j.phone_hash))
       AND s.inbox_daily_limit > 0
       AND private.website_hello_hash(private.website_hello_phone(l.mobile_number)) IS NOT DISTINCT FROM j.phone_hash
       AND (j.phone_hash IS NOT NULL
            OR pg_catalog.btrim(coalesce(l.email, '')) ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
       AND l.status::text NOT IN ('converted', 'closed_lost')
       AND l.outcome::text = 'open'
       AND l.stage::text NOT IN ('won', 'lost', 'archived')
       AND l.closed_at IS NULL
  ), false);
$$;

-- Worker: outcome of a claimed ticket unit.
CREATE FUNCTION public.finish_website_inbox(_lead_id uuid, _lease uuid, _result text, _channel_id bigint, _agent_id integer, _reason text)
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
  SELECT CASE j.route WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 WHEN 'ayushi' THEN 631180 END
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

-- Staff: list hello entries of leads they can see. No contact details.
CREATE FUNCTION public.website_hello_list(_limit integer, _offset integer)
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
    SELECT j.lead_id, j.created_at, j.reference, j.route, l.lead_source_type::text AS source,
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

-- Worker: delivery progress and matched replies. No message content is stored.
CREATE FUNCTION public.website_hello_event(_phone text, _provider_id text, _kind text, _reference text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _now timestamptz := pg_catalog.clock_timestamp();
  _p text := private.website_hello_phone(_phone);
  _hash text;
  _pid text := CASE WHEN _provider_id ~ '^[A-Za-z0-9_.:-]{1,64}$' THEN _provider_id END;
  _ref text := CASE WHEN _reference ~ '^SK-[0-9A-F]{12}$' THEN _reference END;
  _ids uuid[];
  _rank integer;
  _done integer;
BEGIN
  IF _p IS NULL OR _kind IS NULL THEN RETURN false; END IF;
  _hash := private.website_hello_hash(_p);

  IF _kind IN ('sent', 'delivered', 'read', 'failed') THEN
    IF _pid IS NULL THEN RETURN false; END IF;
    SELECT pg_catalog.array_agg(j.lead_id) INTO _ids
      FROM private.website_hello_jobs j
     WHERE j.phone_hash = _hash AND j.provider_id = _pid
       AND j.accepted_at IS NOT NULL AND j.state <> 'held';
    IF coalesce(pg_catalog.cardinality(_ids), 0) <> 1 THEN RETURN false; END IF;
    _rank := CASE _kind WHEN 'sent' THEN 1 WHEN 'failed' THEN 2 WHEN 'delivered' THEN 3 WHEN 'read' THEN 4 END;
    UPDATE private.website_hello_jobs j SET delivery = _kind
     WHERE j.lead_id = _ids[1] AND j.state <> 'held'
       AND coalesce(CASE j.delivery WHEN 'sent' THEN 1 WHEN 'failed' THEN 2 WHEN 'delivered' THEN 3 WHEN 'read' THEN 4 END, 0) < _rank;
    GET DIAGNOSTICS _done = ROW_COUNT;
    RETURN _done = 1;
  ELSIF _kind = 'reply' THEN
    IF _pid IS NULL AND _ref IS NULL THEN RETURN false; END IF;
    SELECT pg_catalog.array_agg(j.lead_id) INTO _ids
      FROM private.website_hello_jobs j
     WHERE j.phone_hash = _hash AND j.state <> 'held'
       AND coalesce(j.accepted_at, j.created_at) > _now - interval '24 hours'
       AND ((_ref IS NOT NULL AND j.reference = _ref) OR (_pid IS NOT NULL AND j.provider_id = _pid));
    IF coalesce(pg_catalog.cardinality(_ids), 0) <> 1 THEN RETURN false; END IF;
    UPDATE private.website_hello_jobs j
       SET replied_at = coalesce(j.replied_at, _now),
           next_lookup_at = CASE WHEN j.state = 'waiting' THEN least(j.next_lookup_at, _now) ELSE j.next_lookup_at END
     WHERE j.lead_id = _ids[1] AND j.state <> 'held';
    GET DIAGNOSTICS _done = ROW_COUNT;
    IF _done <> 1 THEN RETURN false; END IF;
    BEGIN
      PERFORM private.kick_website_hello();
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'website hello wake skipped (sqlstate %)', SQLSTATE;
    END;
    RETURN true;
  END IF;
  RETURN false;
END;
$$;

-- Worker: did the customer already reply to this claimed entry?
CREATE FUNCTION public.website_hello_matched(_lead_id uuid, _lease uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((
    SELECT j.replied_at IS NOT NULL
      FROM private.website_hello_jobs j
     WHERE j.lead_id = _lead_id AND _lease IS NOT NULL AND j.lease = _lease
       AND j.state IN ('sending', 'checking')
  ), false);
$$;

-- Worker: consume a single-use wake token.
CREATE FUNCTION public.take_website_hello_wake(_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _at timestamptz;
  _on boolean;
BEGIN
  IF (_token ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') IS NOT TRUE THEN RETURN false; END IF;
  DELETE FROM private.website_hello_wakes
   WHERE token_hash = private.website_hello_hash(_token)
  RETURNING created_at INTO _at;
  SELECT s.dispatch_enabled INTO _on FROM private.website_hello_settings s WHERE s.id;
  RETURN _at IS NOT NULL AND _at > pg_catalog.clock_timestamp() - interval '60 seconds' AND coalesce(_on, false);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_website_inbox() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.website_inbox_permitted(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.finish_website_inbox(uuid, uuid, text, bigint, integer, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.website_hello_list(integer, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.website_hello_event(text, text, text, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.website_hello_matched(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.take_website_hello_wake(text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.claim_website_inbox() TO service_role;
GRANT EXECUTE ON FUNCTION public.website_inbox_permitted(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_website_inbox(uuid, uuid, text, bigint, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_event(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_matched(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.take_website_hello_wake(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_list(integer, integer) TO authenticated;
