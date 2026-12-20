-- Private storage for intake secrets. No client role may read or write these tables;
-- they are reached only through the SECURITY DEFINER functions below.
CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE private.trip_access_sessions (
  token_digest bytea PRIMARY KEY CHECK (octet_length(token_digest) = 32),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  source public.lead_source_type NOT NULL
    CHECK (source::text IN ('itinerary_upload', 'agent_quote_review', 'traveler_quote_unlock')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trip_access_sessions_lead_id_idx ON private.trip_access_sessions (lead_id);
REVOKE ALL ON TABLE private.trip_access_sessions FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.trip_access_sessions ENABLE ROW LEVEL SECURITY;

CREATE TABLE private.lead_submission_fingerprints (
  fingerprint bytea PRIMARY KEY CHECK (octet_length(fingerprint) = 32),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_submission_fingerprints_lead_id_idx ON private.lead_submission_fingerprints (lead_id);
REVOKE ALL ON TABLE private.lead_submission_fingerprints FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.lead_submission_fingerprints ENABLE ROW LEVEL SECURITY;

-- Same signature, mobile validation, INSERT field list and routing as migration 0000.
-- A phone/email match no longer finds, returns, merges into or edits another lead.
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

REVOKE ALL ON FUNCTION public.upsert_lead_with_dedup(text, text, text, text, text, public.audience_type, text, public.lead_source_type, text, text, numeric, text, text, text, boolean, boolean, boolean, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_lead_with_dedup(text, text, text, text, text, public.audience_type, text, public.lead_source_type, text, text, numeric, text, text, text, boolean, boolean, boolean, text, jsonb) TO anon, authenticated, service_role;

-- Server-side check of a review session. Returns the lead id, or NULL.
CREATE FUNCTION public.resolve_trip_access(_lead_id uuid, _token uuid, _action text)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT s.lead_id
  FROM private.trip_access_sessions s
  WHERE _lead_id IS NOT NULL
    AND _token IS NOT NULL
    AND s.token_digest = pg_catalog.sha256(pg_catalog.uuid_send(_token))
    AND s.lead_id = _lead_id
    AND s.expires_at > pg_catalog.now()
    AND CASE _action
      WHEN 'analyze' THEN s.source::text IN ('itinerary_upload', 'agent_quote_review')
      WHEN 'refresh' THEN s.source::text = 'itinerary_upload'
      WHEN 'contact' THEN s.source::text = 'itinerary_upload'
      WHEN 'attach' THEN s.source::text IN ('itinerary_upload', 'agent_quote_review', 'traveler_quote_unlock')
      ELSE false
    END;
$function$;

REVOKE ALL ON FUNCTION public.resolve_trip_access(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_trip_access(uuid, uuid, text) TO service_role;

-- Public registration of an uploaded file, allowed only with a valid session for that lead.
CREATE FUNCTION public.register_trip_attachment(_lead_id uuid, _token uuid, _id uuid, _storage_path text, _file_name text, _mime_type text, _file_size bigint, _category text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  _verified_lead uuid;
  _prefix text;
  _leaf text;
  _inserted uuid;
BEGIN
  _verified_lead := public.resolve_trip_access(_lead_id, _token, 'attach');
  IF _verified_lead IS NULL THEN
    RETURN NULL;
  END IF;

  _prefix := _verified_lead::text || '/';
  IF _id IS NULL
     OR _storage_path IS NULL
     OR pg_catalog.left(_storage_path, pg_catalog.length(_prefix)) <> _prefix THEN
    RAISE EXCEPTION 'Invalid attachment' USING ERRCODE = '22023';
  END IF;

  -- Exactly one file name directly under the lead's own folder.
  _leaf := pg_catalog.substr(_storage_path, pg_catalog.length(_prefix) + 1);
  IF _leaf !~ '^[^/\\[:cntrl:]]{1,255}$'
     OR _leaf IN ('.', '..')
     OR nullif(pg_catalog.btrim(coalesce(_file_name, '')), '') IS NULL
     OR pg_catalog.length(_file_name) > 255
     OR pg_catalog.length(coalesce(_mime_type, '')) > 255
     OR pg_catalog.length(coalesce(_category, '')) > 64
     OR coalesce(_file_size, 0) < 0 THEN
    RAISE EXCEPTION 'Invalid attachment' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.lead_attachments (id, lead_id, storage_path, file_name, mime_type, file_size, category)
  VALUES (
    _id, _verified_lead, _storage_path, _file_name,
    nullif(_mime_type, ''), _file_size,
    coalesce(nullif(pg_catalog.btrim(coalesce(_category, '')), ''), 'unknown')
  )
  ON CONFLICT (id) DO NOTHING
  RETURNING id INTO _inserted;

  IF _inserted IS NULL THEN
    -- A retry of the same registration is accepted; any other id clash is refused.
    SELECT a.id INTO _inserted
    FROM public.lead_attachments a
    WHERE a.id = _id
      AND a.lead_id = _verified_lead
      AND a.storage_path = _storage_path;
  END IF;

  RETURN _inserted;
END;
$function$;

REVOKE ALL ON FUNCTION public.register_trip_attachment(uuid, uuid, uuid, text, text, text, bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_trip_attachment(uuid, uuid, uuid, text, text, text, bigint, text) TO anon, authenticated, service_role;

-- Privileged maintenance functions: background jobs only.
REVOKE ALL ON FUNCTION public.bootstrap_first_admin(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rebuild_trip_destination_benchmarks() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rebuild_trip_destination_outcome_benchmarks() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rebuild_trip_hotel_frequency() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rebuild_trip_similar_cases() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bootstrap_first_admin(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.rebuild_trip_destination_benchmarks() TO service_role;
GRANT EXECUTE ON FUNCTION public.rebuild_trip_destination_outcome_benchmarks() TO service_role;
GRANT EXECUTE ON FUNCTION public.rebuild_trip_hotel_frequency() TO service_role;
GRANT EXECUTE ON FUNCTION public.rebuild_trip_similar_cases() TO service_role;