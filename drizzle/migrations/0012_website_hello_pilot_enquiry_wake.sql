-- Replaces the unused scheduled-check wake from 0011 with a wake for one exact, just-created
-- pilot insurance enquiry, and adds one private, single-use extra pilot authorisation.
-- No row is created here; every gate stays as installed. The general claim is not changed.
DROP FUNCTION public.website_hello_wake_due();

-- One nonrenewing extra pilot send. Only a privileged operator can insert the row.
CREATE TABLE private.website_hello_pilot_grant (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  phone_hash text NOT NULL CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
  enabled_from timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  consumed_at timestamptz,
  consumed_lead uuid,
  CONSTRAINT website_hello_pilot_grant_window CHECK (expires_at > enabled_from AND expires_at <= enabled_from + interval '30 minutes'),
  CONSTRAINT website_hello_pilot_grant_use CHECK ((consumed_at IS NULL) = (consumed_lead IS NULL))
);
ALTER TABLE private.website_hello_pilot_grant ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.website_hello_pilot_grant FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.guard_website_hello_pilot_grant()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.consumed_at IS NOT NULL OR NEW.consumed_lead IS NOT NULL THEN
      RAISE EXCEPTION 'a pilot authorisation starts unused' USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT FROM private.website_hello_jobs j
                WHERE j.phone_hash = NEW.phone_hash
                  AND j.attempted_at > pg_catalog.clock_timestamp() - interval '24 hours') THEN
      RAISE EXCEPTION 'that number was already attempted in the last 24 hours' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    -- The only change ever allowed is the single use.
    IF OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL OR NEW.consumed_lead IS NULL
       OR NEW.id IS DISTINCT FROM OLD.id OR NEW.phone_hash IS DISTINCT FROM OLD.phone_hash
       OR NEW.enabled_from IS DISTINCT FROM OLD.enabled_from OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'a pilot authorisation cannot be changed or renewed' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a used pilot authorisation is kept' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION private.guard_website_hello_pilot_grant() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_website_hello_pilot_grant BEFORE INSERT OR UPDATE OR DELETE ON private.website_hello_pilot_grant
  FOR EACH ROW EXECUTE FUNCTION private.guard_website_hello_pilot_grant();

-- The single decision shared by the wake and the pilot claim. The caller holds the claim lock.
-- _lead is set only when exactly one job is in the queue and it is the consented, Nanci-owned
-- pilot insurance enquiry; _extra says the send would rely on the extra authorisation.
CREATE FUNCTION private.website_hello_pilot_pick(_now timestamptz, _max_age interval, OUT _lead uuid, OUT _extra boolean)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  _s private.website_hello_settings%ROWTYPE;
  _j private.website_hello_jobs%ROWTYPE;
  _g private.website_hello_pilot_grant%ROWTYPE;
  _day_start timestamptz;
  _n integer;
BEGIN
  _lead := NULL; _extra := false;
  SELECT * INTO _s FROM private.website_hello_settings WHERE id FOR SHARE;
  IF (_s.id AND _s.dispatch_enabled AND _s.mode = 'pilot' AND _s.inbox_mode = 'off'
      AND _s.enabled_from <= _now AND _s.enabled_from > _now - interval '30 minutes'
      AND _s.daily_limit = 1 AND _s.pilot_hash IS NOT NULL) IS NOT TRUE THEN
    RETURN;
  END IF;

  -- Nothing else may be queued, in flight or waiting on a lookup.
  IF (SELECT count(*) FROM private.website_hello_jobs
       WHERE state IN ('queued', 'sending', 'checking', 'waiting')) <> 1 THEN
    RETURN;
  END IF;
  SELECT * INTO _j FROM private.website_hello_jobs WHERE state = 'queued';
  IF NOT FOUND OR (_j.opted_in AND _j.route = 'nanci' AND _j.attempted_at IS NULL AND _j.provider_id IS NULL
      AND _j.channel_id IS NULL AND _j.accepted_at IS NULL AND _j.lease IS NULL
      AND _j.phone_hash = _s.pilot_hash AND _j.created_at >= _s.enabled_from
      AND _j.created_at > _now - _max_age) IS NOT TRUE THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT FROM public.leads l
      JOIN private.website_hello_inbox i ON i.lead_id = l.id
      JOIN private.website_hello_owner_bindings b ON b.agent_id = 630633
      JOIN public.profiles p ON p.user_id = b.staff_id AND p.status::text = 'active'
     WHERE l.id = _j.lead_id
       AND l.lead_source_type::text = 'contact_form' AND l.lead_source_page = 'contact'
       AND l.insurance_flag IS TRUE
       AND private.website_hello_hash(private.website_hello_phone(l.mobile_number)) = _j.phone_hash
       AND (l.metadata_json -> 'website_whatsapp') = '{"version":"website_enquiry_v1","granted":true}'::jsonb
       AND private.website_hello_intake_enabled(l.mobile_number, l.metadata_json)
       AND NOT EXISTS (SELECT FROM private.website_hello_stops st WHERE st.phone_hash = _j.phone_hash)
       AND l.status::text NOT IN ('converted', 'closed_lost')
       AND l.outcome::text = 'open'
       AND l.stage::text NOT IN ('won', 'lost', 'archived')
       AND l.closed_at IS NULL
       AND l.import_batch_id IS NULL
       AND i.state = 'held' AND i.reason = 'whatsapp_only' AND i.channel_id IS NULL
       AND _j.created_at >= b.enabled_from
       AND b.staff_id = l.assigned_to
       AND public.is_ops_member(b.staff_id)
  ) THEN
    RETURN;
  END IF;

  IF EXISTS (SELECT FROM private.website_hello_jobs o
              WHERE o.phone_hash = _j.phone_hash AND o.lead_id <> _j.lead_id
                AND o.attempted_at > _now - interval '24 hours') THEN
    RETURN;
  END IF;

  -- The installed daily limit, counted exactly as the general claim counts it.
  _day_start := pg_catalog.date_trunc('day', _now AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
  SELECT count(*) INTO _n FROM private.website_hello_jobs WHERE attempted_at >= _day_start;
  IF _n = 0 THEN
    _lead := _j.lead_id;
    RETURN;
  END IF;

  -- Over the limit: only the one unused authorisation for this exact number, and only after
  -- exactly the two known failed attempts, neither of which reached the provider.
  SELECT * INTO _g FROM private.website_hello_pilot_grant WHERE id;
  IF NOT FOUND OR (_g.consumed_at IS NULL AND _g.phone_hash = _s.pilot_hash
      AND _g.enabled_from <= _now AND _now < _g.expires_at
      AND _j.created_at >= _g.enabled_from AND _n = 2) IS NOT TRUE THEN
    RETURN;
  END IF;
  IF (SELECT count(*) = 2
         AND count(*) FILTER (WHERE reason = 'hello_window_expired') = 1
         AND count(*) FILTER (WHERE reason = 'provider_error') = 1
         AND bool_and(state = 'review' AND provider_id IS NULL AND accepted_at IS NULL
                      AND channel_id IS NULL AND delivery IS NULL AND replied_at IS NULL AND lease IS NULL)
        FROM private.website_hello_jobs WHERE attempted_at >= _day_start) IS NOT TRUE THEN
    RETURN;
  END IF;
  _lead := _j.lead_id;
  _extra := true;
END;
$$;
REVOKE ALL ON FUNCTION private.website_hello_pilot_pick(timestamptz, interval) FROM PUBLIC, anon, authenticated, service_role;

-- Mints the one-use 60s token that public.take_website_hello_wake() consumes, and only for the
-- enquiry the server has just saved. Returns nothing else.
CREATE FUNCTION public.website_hello_wake_due(_new_lead_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _now timestamptz;
  _lead uuid;
  _extra boolean;
  _token text;
BEGIN
  IF _new_lead_id IS NULL THEN RETURN NULL; END IF;
  -- Same lock as public.claim_website_hello(): a mint and a claim never interleave.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim', 0));
  _now := pg_catalog.clock_timestamp();
  SELECT p._lead, p._extra INTO _lead, _extra FROM private.website_hello_pilot_pick(_now, interval '60 seconds') p;
  IF _lead IS DISTINCT FROM _new_lead_id THEN RETURN NULL; END IF;

  -- At most one active wake.
  DELETE FROM private.website_hello_wakes WHERE created_at < _now - interval '60 seconds';
  IF EXISTS (SELECT FROM private.website_hello_wakes) THEN RETURN NULL; END IF;

  _token := pg_catalog.gen_random_uuid()::text;
  INSERT INTO private.website_hello_wakes (token_hash) VALUES (private.website_hello_hash(_token));
  RETURN _token;
END;
$$;
REVOKE ALL ON FUNCTION public.website_hello_wake_due(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_wake_due(uuid) TO service_role;

-- Dedicated claim for the extra authorisation only. It uses the authorisation in the same
-- transaction that leases the job, so there is never a second use or a second job.
CREATE FUNCTION public.claim_website_hello_pilot()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _now timestamptz;
  _lead uuid;
  _extra boolean;
  _j private.website_hello_jobs%ROWTYPE;
  _phone text;
  _lease uuid;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim', 0));
  _now := pg_catalog.clock_timestamp();
  SELECT p._lead, p._extra INTO _lead, _extra FROM private.website_hello_pilot_pick(_now, interval '2 minutes') p;
  IF _lead IS NULL OR _extra IS NOT TRUE THEN RETURN NULL; END IF;

  SELECT * INTO _j FROM private.website_hello_jobs WHERE lead_id = _lead AND state = 'queued' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT private.website_hello_phone(l.mobile_number) INTO _phone FROM public.leads l WHERE l.id = _lead;
  IF _phone IS NULL THEN RETURN NULL; END IF;

  UPDATE private.website_hello_pilot_grant SET consumed_at = _now, consumed_lead = _lead
   WHERE id AND consumed_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;

  _lease := pg_catalog.gen_random_uuid();
  UPDATE private.website_hello_jobs
     SET state = 'sending', lease = _lease, leased_at = _now, attempted_at = _now, reason = NULL
   WHERE lead_id = _lead;
  RETURN pg_catalog.jsonb_build_object(
    'lead_id', _j.lead_id, 'reference', _j.reference, 'route', _j.route, 'phone', _phone,
    'lease', _lease, 'action', 'send', 'channel_id', NULL, 'attempt', 1);
END;
$$;
REVOKE ALL ON FUNCTION public.claim_website_hello_pilot() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_website_hello_pilot() TO service_role;
