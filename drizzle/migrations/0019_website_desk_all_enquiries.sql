-- Live desk: every new public website enquiry gets one private staff brief for its owner.
-- Installs while the current live activation keeps running: the start time, gates, caps, timer,
-- policy, hold, tasks, jobs, leads, grants and secrets are not touched, and nothing is switched,
-- paused, restarted, scheduled, sent, replayed or backfilled. Staff coverage only: no new kind of
-- enquiry can ever receive a customer message. The restricted pilot is unchanged.
DO $$
DECLARE
  s private.website_hello_settings%ROWTYPE;
  p private.website_desk_policy%ROWTYPE;
  shibani constant uuid:='301e2938-8952-4cf1-ba33-4c26d2f88bc6'; -- the CRM owner the installed intake already names
BEGIN
  -- Serialised with a start, a stop and a customer-message reservation.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim',0));
  SELECT * INTO s FROM private.website_hello_settings WHERE id FOR UPDATE;
  SELECT * INTO p FROM private.website_desk_policy WHERE id FOR UPDATE;
  -- Covered states only: everything off with no policy, or one consistent live activation.
  IF ((s.mode='off' AND s.inbox_mode='off' AND NOT s.dispatch_enabled AND p.id IS NULL)
      OR (s.mode='live' AND s.inbox_mode='off' AND s.dispatch_enabled AND s.pilot_hash IS NULL
          AND p.scope='live' AND p.pin IS NULL AND p.starts=s.enabled_from)) IS NOT TRUE
    THEN RAISE EXCEPTION 'Website desk is in a state this change does not cover' USING ERRCODE='42501'; END IF;
  -- Shibani's Hello agent 630640 is bound, from now on only, to that one existing account.
  -- A database without that account (a fresh copy) gets the rules and no binding, so her
  -- enquiries there only save. Anything ambiguous or conflicting stops the whole change.
  IF EXISTS(SELECT FROM auth.users u WHERE u.id=shibani) THEN
    IF (SELECT count(*) FROM public.profiles a WHERE a.user_id=shibani AND a.status::text='active'
          AND a.full_name ILIKE 'shibani%')<>1
       OR public.is_ops_member(shibani) IS NOT TRUE
       OR EXISTS(SELECT FROM private.website_hello_owner_bindings b WHERE (b.agent_id=630640)<>(b.staff_id=shibani))
      THEN RAISE EXCEPTION 'Shibani binding cannot be verified' USING ERRCODE='42501'; END IF;
    INSERT INTO private.website_hello_owner_bindings(agent_id,staff_id) VALUES(630640,shibani) ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- The one Hello owner of each kind of live work. Anything else is NULL: no job, ticket or message.
--   Contact form, travel insurance or agent onboarding (unchanged)   -> Nanci 630633
--   /for-travelers holiday EMI enquiry (unchanged)                   -> Jaya 630635
--   Contact page insurance_query                                     -> Nanci 630633
--   Contact form general topic, demo and support requests; agent quote review; traveller quote
--   or trip callback (new save, or the first contact captured on an anonymous upload or saved
--   plan); developer question; sandbox and production access requests -> Shibani 630640
-- The newly covered kinds need a callable Indian mobile or a well-formed email on the lead.
CREATE OR REPLACE FUNCTION private.website_desk_live_agent(_lead uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE
    WHEN l.lead_source_type::text='contact_form' AND l.lead_source_page='contact'
      AND (l.insurance_flag IS TRUE OR l.metadata_json->>'website_intent'='agent_onboarding') THEN 630633
    WHEN l.lead_source_type::text='traveler_emi_enquiry' AND l.lead_source_page='/for-travelers' THEN 630635
    WHEN private.website_hello_phone(l.mobile_number) IS NULL AND (pg_catalog.btrim(coalesce(l.email,''))
      ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') IS NOT TRUE THEN NULL
    WHEN l.lead_source_type::text='insurance_query' AND l.lead_source_page='contact' THEN 630633
    WHEN (l.lead_source_type::text IN ('contact_form','demo_request','support_request') AND l.lead_source_page='contact')
      OR (l.lead_source_type::text='agent_quote_review' AND l.lead_source_page='for-travel-agents')
      OR (l.lead_source_type::text='traveler_quote_unlock' AND l.lead_source_page='for-travelers')
      OR (l.lead_source_type::text='integration_query' AND l.lead_source_page='developers')
      OR (l.lead_source_type::text IN ('sandbox_access_request','production_access_request')
          AND l.lead_source_page='integrations') THEN 630640
  END
  FROM public.leads l WHERE l.id=_lead AND l.import_batch_id IS NULL
$$;

-- The only kinds that may ever get the customer acknowledgement: exactly the two that could
-- before this change. Every newly covered kind is private only, whatever the form submitted.
CREATE FUNCTION private.website_desk_live_send(_lead uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT coalesce((SELECT (l.lead_source_type::text='contact_form' AND l.lead_source_page='contact'
        AND (l.insurance_flag IS TRUE OR l.metadata_json->>'website_intent'='agent_onboarding'))
      OR (l.lead_source_type::text='traveler_emi_enquiry' AND l.lead_source_page='/for-travelers')
    FROM public.leads l WHERE l.id=_lead AND l.import_batch_id IS NULL),false)
$$;
REVOKE ALL ON FUNCTION private.website_desk_live_send(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- As before, plus: a private-only kind is told to stop at the ticket and can never reserve a message.
CREATE OR REPLACE FUNCTION private.website_desk_skip(_lead uuid) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE
    WHEN private.website_desk_live_send(t.lead_id) IS NOT TRUE THEN 'private_only'
    WHEN NOT EXISTS (SELECT FROM private.website_desk_policy p WHERE p.id AND p.scope='live' AND p.starts=t.run_at
                       AND p.hold_at IS NULL) THEN 'outbound_hold'
    WHEN EXISTS (SELECT FROM private.website_hello_jobs x WHERE x.phone_hash=j.phone_hash AND x.lead_id<>j.lead_id
                   AND (x.attempted_at IS NOT NULL OR x.accepted_at IS NOT NULL OR x.provider_id IS NOT NULL))
      THEN 'prior_attempt'
    WHEN (SELECT count(*) FROM private.website_hello_jobs WHERE attempted_at>=
            date_trunc('day',clock_timestamp() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')
         >= (SELECT daily_limit FROM private.website_hello_settings WHERE id) THEN 'daily_cap'
  END
  FROM private.website_desk_tasks t JOIN private.website_hello_jobs j ON j.lead_id=t.lead_id
  WHERE t.lead_id=_lead AND NOT t.pilot AND j.opted_in
$$;

-- As before, plus Shibani's route.
CREATE OR REPLACE FUNCTION private.website_desk_route() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  s private.website_hello_settings%ROWTYPE;
  p private.website_desk_policy%ROWTYPE;
BEGIN
  SELECT * INTO s FROM private.website_hello_settings WHERE id;
  SELECT * INTO p FROM private.website_desk_policy WHERE id;
  IF s.mode='live' OR p.scope='live' THEN
    IF (p.scope='live' AND s.mode='live' AND s.dispatch_enabled AND s.inbox_mode='off' AND p.starts=s.enabled_from
        AND private.website_desk_live_agent(NEW.lead_id)=CASE NEW.route WHEN 'nanci' THEN 630633 WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 END) IS NOT TRUE THEN RETURN NULL; END IF;
  END IF;
  IF p.id AND NEW.state IN ('queued','manual') THEN
    NEW.state:='manual'; NEW.reason:='desk_pending';
  END IF;
  RETURN NEW;
END $$;

-- As before, plus Shibani's route and binding.
CREATE OR REPLACE FUNCTION private.website_desk_queue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  j private.website_hello_jobs%ROWTYPE;
  p private.website_desk_policy%ROWTYPE;
  s private.website_hello_settings%ROWTYPE;
  n timestamptz:=clock_timestamp();
  owner_id integer;
BEGIN
  SELECT * INTO j FROM private.website_hello_jobs WHERE lead_id=NEW.lead_id;
  IF j.reason IS DISTINCT FROM 'desk_pending' OR j.state<>'manual' THEN RETURN NEW; END IF;
  NEW.state:='review'; NEW.reason:='desk_ineligible';
  SELECT * INTO p FROM private.website_desk_policy WHERE id FOR UPDATE;
  SELECT * INTO s FROM private.website_hello_settings WHERE id;
  IF (p.starts=s.enabled_from AND s.mode=p.scope AND s.dispatch_enabled AND s.inbox_mode='off'
      AND j.created_at>=p.starts AND n<p.accept_until AND s.inbox_daily_limit>0
      AND ((p.scope='live' AND private.website_desk_live_agent(j.lead_id)=CASE j.route WHEN 'nanci' THEN 630633 WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 END)
        OR (p.scope='pilot' AND p.pin=j.phone_hash AND s.pilot_hash=p.pin AND j.opted_in AND
        j.route='nanci' AND s.daily_limit=1 AND s.inbox_daily_limit=1))
      AND NOT EXISTS(SELECT FROM private.website_hello_stops WHERE phone_hash=j.phone_hash)) IS NOT TRUE THEN RETURN NEW; END IF;
  owner_id:=CASE j.route WHEN 'nanci' THEN 630633 WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 END;
  IF NOT EXISTS(SELECT FROM private.website_hello_owner_bindings b JOIN public.leads l ON l.assigned_to=b.staff_id
     JOIN public.profiles a ON a.user_id=b.staff_id
     WHERE l.id=j.lead_id AND b.agent_id=owner_id AND b.enabled_from<=j.created_at AND a.status::text='active'
       AND public.is_ops_member(b.staff_id) AND ((p.scope='live' AND owner_id IN (630633,630635,630640)) OR (p.scope='pilot' AND
         (l.full_name='there' AND l.email='website-pilot@example.invalid' AND l.lead_source_page='contact'
          AND l.lead_source_type::text='contact_form' AND l.insurance_flag AND l.audience_type::text='traveler'
          AND l.message='INTERNAL TEST ONLY. Travel insurance for two adults visiting Singapore for five days. No call, reply or follow-up.'
          AND NOT EXISTS(SELECT FROM private.website_hello_jobs x WHERE x.phone_hash=j.phone_hash AND x.lead_id<>j.lead_id))))) THEN RETURN NEW; END IF;
  IF (SELECT count(*) FROM private.website_desk_tasks WHERE created_at>=
       date_trunc('day',n AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')>=s.inbox_daily_limit
     THEN NEW.reason:='desk_limit'; RETURN NEW; END IF;
  INSERT INTO private.website_desk_tasks(lead_id,run_at,pilot,agent,phase)
    VALUES(j.lead_id,p.starts,p.scope='pilot',owner_id,'card') ON CONFLICT DO NOTHING;
  IF FOUND THEN
    NEW.reason:='desk_pending';
    PERFORM private.website_desk_wake(j.lead_id);
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  NEW.state:='review'; NEW.reason:='desk_setup_error'; RETURN NEW;
END $$;

-- As installed, except that in live a Contact page insurance_query now goes to Nanci's verified
-- binding, as it already does in the pilot. Shibani's kinds keep the CRM owner they always had.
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
    IF _lead_source_page='contact' AND _source_text='contact_form' AND (_insurance_flag IS TRUE OR
            _incoming_metadata->>'website_intent'='agent_onboarding') THEN
      _target_agent := 630633;
    ELSIF _source_text='traveler_emi_enquiry' AND _lead_source_page='/for-travelers' THEN
      _target_agent := 630635;
    ELSIF _lead_source_page='contact' AND _source_text='insurance_query' THEN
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

-- As before, plus Shibani's route.
CREATE OR REPLACE FUNCTION private.website_desk_allowed(_id uuid,_lease uuid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM private.website_desk_tasks t JOIN private.website_desk_policy p ON p.starts=t.run_at
      JOIN private.website_hello_jobs j ON j.lead_id=t.lead_id
      JOIN public.leads l ON l.id=t.lead_id
      JOIN private.website_hello_owner_bindings b ON b.agent_id=t.agent AND b.staff_id=l.assigned_to
      JOIN public.profiles a ON a.user_id=b.staff_id CROSS JOIN private.website_hello_settings s
    WHERE t.lead_id=_id AND t.lease=_lease AND t.lease_until>clock_timestamp()
      AND t.pilot=(p.scope='pilot') AND (NOT t.pilot OR (j.phone_hash=p.pin AND j.route='nanci'))
      AND (t.pilot OR (t.agent=CASE j.route WHEN 'nanci' THEN 630633 WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 END AND private.website_desk_live_agent(l.id)=t.agent))
      AND b.enabled_from<=j.created_at AND public.is_ops_member(b.staff_id) AND a.status::text='active'
      AND l.closed_at IS NULL AND l.import_batch_id IS NULL AND l.stage::text NOT IN ('lost','won','archived')
      AND l.outcome::text='open' AND l.status::text NOT IN ('converted','closed_lost')
      AND private.website_hello_hash(private.website_hello_phone(l.mobile_number)) IS NOT DISTINCT FROM j.phone_hash
      AND NOT EXISTS (SELECT FROM private.website_hello_stops WHERE phone_hash=j.phone_hash)
      AND (NOT j.opted_in OR l.metadata_json->'website_whatsapp'='{"version":"website_enquiry_v1","granted":true}'::jsonb)
      AND CASE WHEN t.phase IN ('claim','ready','sending') THEN
           s.mode=p.scope AND s.enabled_from=p.starts AND s.inbox_mode='off' AND s.dispatch_enabled
           AND s.daily_limit>0 AND clock_timestamp()<p.accept_until AND j.state='manual' AND j.reason='desk_pending'
           AND (NOT t.pilot OR (s.daily_limit=1 AND s.inbox_daily_limit=1 AND s.pilot_hash=j.phone_hash))
         WHEN t.phase IN ('reading','reserved') THEN
           j.opted_in AND j.provider_id IS NOT NULL AND j.accepted_at IS NOT NULL AND t.brief_at IS NOT NULL
           AND j.delivery IS DISTINCT FROM 'failed' AND j.state='manual' AND j.reason='desk_listening'
           AND clock_timestamp()<least(p.reply_until,j.accepted_at+interval '24 hours')
           AND (t.pilot OR (s.dispatch_enabled AND s.mode='live' AND s.enabled_from=p.starts))
           AND NOT EXISTS (SELECT FROM private.website_hello_jobs x WHERE x.phone_hash=j.phone_hash
             AND x.lead_id<>j.lead_id AND x.created_at>=j.attempted_at-interval '24 hours')
         ELSE false END
  )
$$;

-- As before, except that the brief of a private-only kind never carries a WhatsApp choice, so it
-- always tells staff not to message on WhatsApp. The saved enquiry keeps what the form submitted.
CREATE OR REPLACE FUNCTION public.take_website_desk(_nonce text,_kind text,_scope text,_pin text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  t private.website_desk_tasks%ROWTYPE; j private.website_hello_jobs%ROWTYPE;
  l public.leads%ROWTYPE; p private.website_desk_policy%ROWTYPE;
  n timestamptz:=clock_timestamp(); k uuid:=gen_random_uuid(); payload jsonb;
BEGIN
  IF (_nonce ~ '^[0-9a-f-]{36}$' AND _kind IN ('card','waiting') AND _scope IN ('pilot','live')) IS NOT TRUE
    THEN RETURN NULL; END IF;
  SELECT * INTO p FROM private.website_desk_policy WHERE id;
  IF p.scope IS DISTINCT FROM _scope OR p.pin IS DISTINCT FROM _pin THEN RETURN NULL; END IF;
  SELECT * INTO t FROM private.website_desk_tasks WHERE run_at=p.starts AND nonce_hash=private.website_hello_hash(_nonce)
    AND phase=_kind AND nonce_until>n AND due<=n AND lease IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF _kind='card' AND n>=t.created_at+interval '3 minutes' THEN RETURN NULL; END IF;
  UPDATE private.website_desk_tasks SET nonce_hash=NULL,nonce_until=NULL,lease=k,lease_until=n+interval '90 seconds',
    phase=CASE WHEN _kind='card' THEN 'claim' ELSE 'reading' END WHERE lead_id=t.lead_id;
  IF NOT private.website_desk_allowed(t.lead_id,k) THEN
    UPDATE private.website_desk_tasks SET phase='review',lease=NULL,reason='ineligible' WHERE lead_id=t.lead_id;
    RETURN NULL;
  END IF;
  SELECT * INTO j FROM private.website_hello_jobs WHERE lead_id=t.lead_id;
  SELECT * INTO l FROM public.leads WHERE id=t.lead_id;
  payload:=jsonb_build_object(
    'lead_id',j.lead_id,'lease',k,'phone',coalesce(private.website_hello_phone(l.mobile_number),''),
    'reference',j.reference,'route',j.route,'agent',t.agent,'pilot',t.pilot,
    'opted',j.opted_in AND (_kind<>'card' OR private.website_desk_skip(t.lead_id) IS NULL),
    'onboarding',l.lead_source_type::text='contact_form' AND l.insurance_flag IS NOT TRUE
      AND coalesce(l.metadata_json->>'website_intent'='agent_onboarding',false),
    'firstName',l.full_name,'destination',l.metadata_json->>'enquiry_destination');
  IF _kind='waiting' THEN
    RETURN payload||jsonb_build_object('provider',j.provider_id,'acceptedAt',floor(extract(epoch FROM j.accepted_at)*1000),
        'staffTicket',t.staff_ticket);
  END IF;
  RETURN payload||jsonb_build_object('lead',jsonb_build_object('id',l.id,'full_name',l.full_name,'email',l.email,
    'mobile_number',l.mobile_number,'city',l.city,'company_name',l.company_name,'message',l.message,
    'lead_source_type',l.lead_source_type,'lead_source_page',l.lead_source_page,'audience_type',l.audience_type,
    'insurance_flag',l.insurance_flag,'emi_flag',l.emi_flag,'pg_flag',l.pg_flag,'destination_type',l.destination_type,
    'emi_tenure',l.emi_tenure,'quote_amount',l.quote_amount,
    'metadata_json',jsonb_strip_nulls(jsonb_build_object('website_whatsapp',
      CASE WHEN t.pilot OR private.website_desk_live_send(l.id) THEN l.metadata_json->'website_whatsapp' END,
      'website_intent',l.metadata_json->'website_intent','enquiry_destination',l.metadata_json->'enquiry_destination',
      'enquiry_travel_month',l.metadata_json->'enquiry_travel_month','enquiry_trip_amount',l.metadata_json->'enquiry_trip_amount',
      'enquiry_budget_label',l.metadata_json->'enquiry_budget_label','enquiry_tenure',l.metadata_json->'enquiry_tenure'))));
END $$;
