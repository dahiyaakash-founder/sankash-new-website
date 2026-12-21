-- Follow-up to 0006: relay nonce, last-second permission check, stop handling, inbound-first assignment, staff search.

CREATE TABLE private.website_hello_nonces (
  nonce uuid PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX website_hello_nonces_received_idx ON private.website_hello_nonces (received_at);
REVOKE ALL ON TABLE private.website_hello_nonces FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.website_hello_nonces ENABLE ROW LEVEL SECURITY;

-- Worker: claim at most once per relay nonce.
CREATE FUNCTION public.website_hello_claim_once(_nonce uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _fresh uuid;
BEGIN
  IF _nonce IS NULL THEN RETURN NULL; END IF;
  DELETE FROM private.website_hello_nonces
   WHERE received_at < pg_catalog.clock_timestamp() - interval '5 minutes';
  INSERT INTO private.website_hello_nonces (nonce) VALUES (_nonce)
  ON CONFLICT DO NOTHING
  RETURNING nonce INTO _fresh;
  IF _fresh IS NULL THEN RETURN NULL; END IF;
  RETURN public.claim_website_hello();
END;
$$;

-- Worker: recheck immediately before any write.
CREATE FUNCTION public.website_hello_permitted(_lead_id uuid, _lease uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((
    SELECT true
      FROM private.website_hello_jobs j
      JOIN public.leads l ON l.id = j.lead_id
      JOIN private.website_hello_settings s ON s.id
     WHERE j.lead_id = _lead_id
       AND _lease IS NOT NULL AND j.lease = _lease
       AND j.state IN ('sending', 'checking')
       AND j.leased_at > pg_catalog.clock_timestamp() - interval '60 seconds'
       AND s.mode IN ('pilot', 'live')
       AND s.enabled_from IS NOT NULL
       AND s.enabled_from <= pg_catalog.clock_timestamp()
       AND j.created_at >= s.enabled_from
       AND (s.mode = 'live' OR (s.pilot_hash IS NOT NULL AND s.pilot_hash = j.phone_hash))
       AND s.daily_limit > 0
       AND j.opted_in
       AND j.phone_hash IS NOT NULL
       AND private.website_hello_hash(private.website_hello_phone(l.mobile_number)) = j.phone_hash
       AND (l.metadata_json -> 'website_whatsapp') = '{"version":"website_enquiry_v1","granted":true}'::jsonb
       AND NOT EXISTS (SELECT 1 FROM private.website_hello_stops st WHERE st.phone_hash = j.phone_hash)
       AND l.status::text NOT IN ('converted', 'closed_lost')
       AND l.outcome::text = 'open'
       AND l.stage::text NOT IN ('won', 'lost', 'archived')
       AND l.closed_at IS NULL
  ), false);
$$;

-- Worker: outcome of a claimed unit. Same as 0006, plus:
--  * a stopped number can never move on to (or stay in) waiting;
--  * 'assigned' straight from sending when the customer wrote first and nothing was sent.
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
      -- Customer wrote first with this exact reference; no template was sent.
      IF _why IS DISTINCT FROM 'inbound_verified' OR _provider_id IS NOT NULL OR _j.provider_id IS NOT NULL
         OR _chan IS NULL OR _agent IS NULL
         OR _agent IS DISTINCT FROM (CASE _j.route WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 WHEN 'ayushi' THEN 631180 END) THEN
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

-- Stops now also end pending delivery checks for that number.
CREATE OR REPLACE FUNCTION public.suppress_website_hello(_phone text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _hash text;
BEGIN
  IF (_phone ~ '^[6-9][0-9]{9}$') IS NOT TRUE THEN RETURN false; END IF;
  _hash := private.website_hello_hash(_phone);
  INSERT INTO private.website_hello_stops (phone_hash, source) VALUES (_hash, 'inbound') ON CONFLICT DO NOTHING;
  UPDATE private.website_hello_jobs SET state = 'suppressed', reason = 'opted_out', lease = NULL
   WHERE phone_hash = _hash AND state IN ('queued', 'waiting', 'checking');
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.stop_website_hello(_lead_id uuid)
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
  UPDATE private.website_hello_jobs SET state = 'suppressed', reason = 'opted_out', lease = NULL
   WHERE phone_hash = _hash AND state IN ('queued', 'waiting', 'checking');
  RETURN true;
END;
$$;

-- Status: a stopped original number always reads as opted out; stored rows are not changed.
CREATE OR REPLACE FUNCTION public.website_hello_status(_lead_id uuid)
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
    'reference', j.reference, 'route', j.route,
    'state', CASE WHEN st.phone_hash IS NOT NULL THEN 'suppressed' ELSE j.state END,
    'opted_in', j.opted_in, 'agent_id', j.agent_id, 'channel_id', j.channel_id,
    'reason', CASE WHEN st.phone_hash IS NOT NULL THEN 'opted_out' ELSE j.reason END,
    'accepted', j.accepted_at IS NOT NULL)
    INTO _out
    FROM private.website_hello_jobs j
    LEFT JOIN private.website_hello_stops st ON st.phone_hash = j.phone_hash
   WHERE j.lead_id = _lead_id;
  RETURN _out;
END;
$$;

-- Staff: find a visible lead by its reference.
CREATE FUNCTION public.website_hello_find(_reference text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _uid uuid := (SELECT auth.uid());
  _lead uuid;
BEGIN
  IF _uid IS NULL OR (_reference ~ '^SK-[A-F0-9]{12}$') IS NOT TRUE
     OR private.current_profile_is_active() IS NOT TRUE
     OR public.is_ops_member(_uid) IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  SELECT l.id INTO _lead
    FROM private.website_hello_jobs j
    JOIN public.leads l ON l.id = j.lead_id
   WHERE j.reference = _reference
     AND public.can_view_lead(_uid, l.assigned_to);
  RETURN _lead;
END;
$$;

REVOKE ALL ON FUNCTION public.website_hello_claim_once(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.website_hello_permitted(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.website_hello_find(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.finish_website_hello(uuid, uuid, text, text, bigint, integer, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.suppress_website_hello(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.stop_website_hello(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.website_hello_status(uuid) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.website_hello_claim_once(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_permitted(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_website_hello(uuid, uuid, text, text, bigint, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.suppress_website_hello(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_find(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.stop_website_hello(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.website_hello_status(uuid) TO authenticated;