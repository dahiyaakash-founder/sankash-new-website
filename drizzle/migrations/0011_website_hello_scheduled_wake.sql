-- Scheduled-check wake for the restricted first-contact WhatsApp rehearsal, independent of pg_net.
-- Mints the same one-use 60s token that public.take_website_hello_wake() consumes. Returns nothing else.
-- Pilot sends only: never live mode, never a waiting lookup, never anything already attempted.
CREATE FUNCTION public.website_hello_wake_due()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _s private.website_hello_settings%ROWTYPE;
  _now timestamptz;
  _day_start timestamptz;
  _token text;
BEGIN
  -- Same lock as public.claim_website_hello(): a mint and a claim never interleave.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim', 0));
  _now := pg_catalog.clock_timestamp();

  SELECT * INTO _s FROM private.website_hello_settings WHERE id FOR SHARE;
  IF _s.id IS NULL OR _s.dispatch_enabled IS NOT TRUE
     OR _s.mode IS DISTINCT FROM 'pilot' OR _s.inbox_mode IS DISTINCT FROM 'off'
     OR _s.enabled_from IS NULL OR _s.enabled_from > _now
     OR _s.enabled_from <= _now - interval '30 minutes'
     OR _s.daily_limit IS DISTINCT FROM 1 OR _s.pilot_hash IS NULL THEN
    RETURN NULL;
  END IF;

  -- The existing daily limit is counted exactly as the claim counts it; an in-flight job is never joined.
  _day_start := pg_catalog.date_trunc('day', _now AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
  IF EXISTS (SELECT FROM private.website_hello_jobs j
              WHERE j.attempted_at >= _day_start OR j.state IN ('sending', 'checking')) THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT FROM private.website_hello_jobs j
      JOIN public.leads l ON l.id = j.lead_id
      JOIN private.website_hello_inbox i ON i.lead_id = j.lead_id
      JOIN private.website_hello_owner_bindings b
        ON b.agent_id = CASE j.route WHEN 'jaya' THEN 630635 WHEN 'nanci' THEN 630633 END
      JOIN public.profiles p ON p.user_id = b.staff_id AND p.status::text = 'active'
     WHERE j.state = 'queued' AND j.opted_in
       AND j.attempted_at IS NULL AND j.provider_id IS NULL AND j.channel_id IS NULL
       AND j.phone_hash = _s.pilot_hash
       AND j.created_at >= _s.enabled_from
       AND j.created_at > _now - interval '10 minutes'
       AND private.website_hello_hash(private.website_hello_phone(l.mobile_number)) = j.phone_hash
       AND (l.metadata_json -> 'website_whatsapp') = '{"version":"website_enquiry_v1","granted":true}'::jsonb
       AND private.website_hello_intake_enabled(l.mobile_number, l.metadata_json)
       AND NOT EXISTS (SELECT FROM private.website_hello_stops st WHERE st.phone_hash = j.phone_hash)
       AND l.status::text NOT IN ('converted', 'closed_lost')
       AND l.outcome::text = 'open'
       AND l.stage::text NOT IN ('won', 'lost', 'archived')
       AND l.closed_at IS NULL
       AND l.import_batch_id IS NULL
       AND i.state = 'held' AND i.reason = 'whatsapp_only' AND i.channel_id IS NULL
       AND j.created_at >= b.enabled_from
       AND b.staff_id = l.assigned_to
       AND public.is_ops_member(b.staff_id)
       AND NOT EXISTS (SELECT FROM private.website_hello_jobs o
                        WHERE o.phone_hash = j.phone_hash AND o.lead_id <> j.lead_id
                          AND o.attempted_at > _now - interval '24 hours')
  ) THEN
    RETURN NULL;
  END IF;

  -- At most one active wake.
  DELETE FROM private.website_hello_wakes WHERE created_at < _now - interval '60 seconds';
  IF EXISTS (SELECT FROM private.website_hello_wakes) THEN RETURN NULL; END IF;

  _token := pg_catalog.gen_random_uuid()::text;
  INSERT INTO private.website_hello_wakes (token_hash) VALUES (private.website_hello_hash(_token));
  RETURN _token;
END;
$$;
REVOKE ALL ON FUNCTION public.website_hello_wake_due() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_wake_due() TO service_role;