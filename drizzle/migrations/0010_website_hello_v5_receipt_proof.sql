-- Candidate for a tracked Lovable migration after 0009. No changes to settings,
-- existing jobs or permissions on the lead table. No network call on install.
DO $guard$
BEGIN
  IF EXISTS (SELECT FROM private.website_hello_settings WHERE id AND
      (dispatch_enabled OR mode <> 'off' OR inbox_mode <> 'off')) THEN
    RAISE EXCEPTION 'Pause dispatch before installing the WhatsApp receipt handler';
  END IF;
END
$guard$;
CREATE TABLE private.website_hello_v5_proof (
  lead_id uuid PRIMARY KEY REFERENCES private.website_hello_jobs(lead_id) ON DELETE CASCADE,
  outbound_hash text UNIQUE CHECK (outbound_hash ~ '^[0-9a-f]{64}$'),
  response_hash text CHECK (response_hash ~ '^[0-9a-f]{64}$'),
  response_at timestamptz,
  response_kind text CHECK (response_kind IN ('button','reply')),
  verified boolean NOT NULL DEFAULT false,
  CHECK (NOT verified OR (outbound_hash IS NOT NULL AND response_hash IS NOT NULL
    AND response_hash = outbound_hash AND response_at IS NOT NULL AND response_kind IS NOT NULL))
);
ALTER TABLE private.website_hello_v5_proof ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.website_hello_v5_proof FROM PUBLIC,anon,authenticated,service_role;

-- Call only from the authenticated inbound event handler. A phone can locate
-- a pending job but cannot verify a reply. The opaque Meta IDs must match.
CREATE FUNCTION public.website_hello_v5_event(
  _phone text, _kind text, _provider text, _template text, _meta text, _ts timestamptz
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  _now timestamptz := pg_catalog.clock_timestamp();
  _in boolean := _kind IN ('button','reply');
  _hash text := private.website_hello_hash(_phone);
  _tag text := private.website_hello_hash(_meta);
  _j private.website_hello_jobs%ROWTYPE;
  _proof private.website_hello_v5_proof%ROWTYPE;
  _ids uuid[];
BEGIN
  IF (_phone ~ '^[6-9][0-9]{9}$') IS NOT TRUE OR _ts IS NULL OR _kind IS NULL
     OR _ts < _now - interval '24 hours' OR _ts > _now + interval '2 minutes'
     OR (_meta IS NOT NULL AND (length(_meta)>506 OR _meta !~ '^wamid\.[A-Za-z0-9+/=_-]{6,}$'))
     OR (_in AND (_meta IS NULL OR _provider IS NOT NULL OR _template IS NOT NULL))
     OR (NOT _in AND (_kind NOT IN ('sent','delivered','read','failed')
       OR (_provider ~ '^[A-Za-z0-9_.:-]{6,64}$') IS NOT TRUE OR _template IS NULL))
     OR EXISTS (SELECT FROM private.website_hello_stops WHERE phone_hash=_hash)
    THEN RETURN 'ignored'; END IF;
  SELECT pg_catalog.array_agg(j.lead_id) INTO _ids FROM private.website_hello_jobs j
    WHERE j.phone_hash=_hash AND j.opted_in AND j.state IN ('waiting','checking','assigned')
      AND j.provider_id IS NOT NULL AND j.accepted_at > _now - interval '24 hours'
      AND (_in OR j.provider_id=_provider)
      AND _ts>=j.attempted_at - interval '5 seconds';
  IF coalesce(pg_catalog.cardinality(_ids),0)<>1 THEN
    IF _ids IS NULL AND EXISTS (SELECT FROM private.website_hello_jobs
      WHERE phone_hash=_hash AND state='sending' AND attempted_at>_now - interval '1 minute')
      THEN RETURN 'retry'; END IF;
    RETURN 'ignored';
  END IF;
  SELECT * INTO _j FROM private.website_hello_jobs WHERE lead_id=_ids[1] FOR UPDATE;
  IF NOT FOUND OR _j.state NOT IN ('waiting','checking','assigned') OR _j.phone_hash<>_hash
     OR _j.provider_id IS NULL OR (NOT _in AND (_j.provider_id IS DISTINCT FROM _provider
       OR _template IS DISTINCT FROM (CASE WHEN _j.route='jaya' THEN 'sk_website_tnpl_v2' ELSE 'sk_website_enquiry_v2' END)))
    THEN RETURN 'ignored'; END IF;
  SELECT * INTO _proof FROM private.website_hello_v5_proof WHERE lead_id=_j.lead_id;
  IF _in THEN
    IF _proof.verified OR (_proof.outbound_hash IS NOT NULL AND _proof.outbound_hash<>_tag)
       OR _proof.response_hash=_tag THEN RETURN 'ignored'; END IF;
    INSERT INTO private.website_hello_v5_proof(lead_id,response_hash,response_at,response_kind)
      VALUES(_j.lead_id,_tag,_ts,_kind)
      ON CONFLICT (lead_id) DO UPDATE SET response_hash=_tag,response_at=_ts,response_kind=_kind
      RETURNING * INTO _proof;
  ELSE
    IF _tag IS NOT NULL AND _proof.outbound_hash IS NOT NULL AND _proof.outbound_hash<>_tag
       THEN RETURN 'ignored'; END IF;
    IF _tag IS NOT NULL AND _proof.outbound_hash IS NULL THEN
      INSERT INTO private.website_hello_v5_proof(lead_id,outbound_hash)
        VALUES(_j.lead_id,_tag) ON CONFLICT (lead_id) DO UPDATE SET outbound_hash=_tag
        RETURNING * INTO _proof;
    END IF;
    PERFORM public.website_hello_event(_phone,_provider,_kind,NULL);
    SELECT delivery INTO _j.delivery FROM private.website_hello_jobs WHERE lead_id=_j.lead_id;
  END IF;
  IF _j.delivery IN ('delivered','read') AND NOT _proof.verified
     AND _proof.outbound_hash=_proof.response_hash THEN
    UPDATE private.website_hello_v5_proof SET verified=true WHERE lead_id=_j.lead_id;
    PERFORM public.website_hello_event(_phone,_j.provider_id,'reply',NULL);
    RETURN 'matched';
  END IF;
  RETURN 'recorded';
END;
$$;
REVOKE ALL ON FUNCTION public.website_hello_v5_event(text,text,text,text,text,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.website_hello_v5_event(text,text,text,text,text,timestamptz) TO service_role;

-- Keep all phone and message hashes private. Scope even this small proof to
-- the worker holding the current lease for the exact enquiry.
CREATE FUNCTION public.website_hello_v5_proof(_lead_id uuid, _lease uuid, _mode text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT pg_catalog.jsonb_build_object('when',p.response_at,'kind',p.response_kind)
    FROM private.website_hello_v5_proof p JOIN private.website_hello_jobs j ON j.lead_id=p.lead_id
    WHERE j.lead_id=_lead_id AND j.lease=_lease AND j.state='checking'
      AND public.website_thread_permitted(_lead_id,_lease,_mode)
      AND p.verified AND j.replied_at IS NOT NULL AND j.delivery IN ('delivered','read')
      AND j.accepted_at>pg_catalog.now()-interval '24 hours';
$$;
REVOKE ALL ON FUNCTION public.website_hello_v5_proof(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.website_hello_v5_proof(uuid,uuid,text) TO service_role;