-- lovable-cron-fallback-reviewed: defines private.start_website_desk_live() only; this migration does not call it and schedules no job. The owner-approved one-minute desk timer exists only between an explicit start and its matching stop.
-- Live staff-first desk for two Contact topics. Installs with every gate off: no setting,
-- record, grant, schedule, extension or request changes here. The restricted pilot is unchanged.
DO $$
BEGIN
  IF EXISTS (SELECT FROM private.website_hello_settings WHERE dispatch_enabled OR mode<>'off' OR inbox_mode<>'off')
     OR EXISTS (SELECT FROM private.website_desk_policy)
    THEN RAISE EXCEPTION 'Stop website dispatch before installing'; END IF;
END $$;

-- Set once by a failed live write. New customer messages wait for the operator;
-- private tickets and replies to messages already sent carry on.
ALTER TABLE private.website_desk_policy
  ADD COLUMN hold_at timestamptz,
  ADD COLUMN hold_reason text CONSTRAINT website_desk_policy_hold_reason_check CHECK (hold_reason ~ '^[a-z0-9_]{1,40}$');

-- The only live work: a Contact form enquiry for travel insurance or agent onboarding.
CREATE FUNCTION private.website_desk_live_lead(_lead uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (SELECT FROM public.leads l WHERE l.id=_lead AND l.import_batch_id IS NULL
    AND l.lead_source_type::text='contact_form' AND l.lead_source_page='contact'
    AND (l.insurance_flag IS TRUE OR l.metadata_json->>'website_intent'='agent_onboarding'))
$$;
REVOKE ALL ON FUNCTION private.website_desk_live_lead(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Why a consented live lead gets its private ticket but no customer message.
-- NULL means a message may still be reserved. Any earlier attempt to the same
-- number counts, however old, and so does today's usage before activation.
CREATE FUNCTION private.website_desk_skip(_lead uuid) RETURNS text
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT CASE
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
REVOKE ALL ON FUNCTION private.website_desk_skip(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- In live nothing else gets a job at all, so neither the desk nor the older
-- dispatchers can pick it up. Live without its matching policy queues nothing.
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
        AND NEW.route='nanci' AND private.website_desk_live_lead(NEW.lead_id)) IS NOT TRUE THEN RETURN NULL; END IF;
  END IF;
  IF p.id AND NEW.state IN ('queued','manual') THEN
    NEW.state:='manual'; NEW.reason:='desk_pending';
  END IF;
  RETURN NEW;
END $$;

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
      AND ((p.scope='live' AND j.route='nanci' AND private.website_desk_live_lead(j.lead_id))
        OR (p.scope='pilot' AND p.pin=j.phone_hash AND s.pilot_hash=p.pin AND j.opted_in AND
        j.route='nanci' AND s.daily_limit=1 AND s.inbox_daily_limit=1))
      AND NOT EXISTS(SELECT FROM private.website_hello_stops WHERE phone_hash=j.phone_hash)) IS NOT TRUE THEN RETURN NEW; END IF;
  owner_id:=CASE j.route WHEN 'nanci' THEN 630633 WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 END;
  IF NOT EXISTS(SELECT FROM private.website_hello_owner_bindings b JOIN public.leads l ON l.assigned_to=b.staff_id
     JOIN public.profiles a ON a.user_id=b.staff_id
     WHERE l.id=j.lead_id AND b.agent_id=owner_id AND b.enabled_from<=j.created_at AND a.status::text='active'
       AND public.is_ops_member(b.staff_id) AND ((p.scope='live' AND owner_id=630633) OR (p.scope='pilot' AND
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

-- As installed, except that live leaves the CRM owner of every other source alone.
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
    ELSIF EXISTS (SELECT FROM private.website_hello_settings s WHERE s.id AND s.mode='live') THEN
      NULL; -- Live covers the two Contact topics only. Every other source keeps its CRM owner.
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

-- Owner only, like the pilot switch. Refuses unless everything is off and idle.
-- Day caps: 5 customer messages and 25 private tickets, counting today's earlier use.
CREATE FUNCTION private.start_website_desk_live() RETURNS timestamptz
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n timestamptz; timer bigint;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim',0));
  PERFORM FROM private.website_hello_settings WHERE id FOR UPDATE;
  n:=pg_catalog.clock_timestamp();
  IF NOT (SELECT count(*)=2 FROM pg_catalog.pg_extension WHERE extname IN ('pg_net','pg_cron'))
    OR private.website_hello_access_idle(n) IS NOT TRUE
    OR NOT EXISTS(SELECT FROM private.website_hello_settings WHERE id AND daily_limit=1 AND inbox_daily_limit=1
                    AND pilot_hash IS NULL AND enabled_from IS NULL)
    OR EXISTS(SELECT FROM private.website_desk_policy)
    OR EXISTS(SELECT FROM private.website_desk_tasks
                WHERE phase NOT IN ('review','assigned','existing','staff_only','expired'))
    OR EXISTS(SELECT FROM private.website_hello_handoffs WHERE state IN ('armed','checking'))
    OR EXISTS(SELECT FROM private.website_hello_access_checks WHERE expires_at>n)
    OR EXISTS(SELECT FROM private.website_hello_handoff_optin WHERE expires_at>n AND consumed_at IS NULL)
    OR EXISTS(SELECT FROM private.website_hello_pilot_grant WHERE expires_at>n AND consumed_at IS NULL)
    OR NOT EXISTS(SELECT FROM private.website_hello_owner_bindings b JOIN public.profiles a ON a.user_id=b.staff_id
                    WHERE b.agent_id=630633 AND b.enabled_from<=n AND a.status::text='active'
                      AND public.is_ops_member(b.staff_id))
    OR EXISTS(SELECT FROM cron.job WHERE command ILIKE '%website_desk_tick%' OR command ILIKE '%kick_website_hello%')
    THEN RAISE EXCEPTION 'Live prerequisites missing' USING ERRCODE='42501'; END IF;
  -- An unnamed schedule creates a fresh job and cannot replace someone else's.
  timer:=cron.schedule('* * * * *','select private.website_desk_tick()');
  IF timer IS NULL THEN RAISE EXCEPTION 'Timer unavailable'; END IF;
  INSERT INTO private.website_desk_policy(scope,starts,accept_until,reply_until,pin,timer_id)
    VALUES('live',n,timestamptz '9999-01-01 00:00:00+00','infinity',NULL,timer);
  UPDATE private.website_hello_settings SET mode='live',inbox_mode='off',pilot_hash=NULL,enabled_from=n,
    daily_limit=5,inbox_daily_limit=25,dispatch_enabled=true WHERE id;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION private.start_website_desk_live() FROM PUBLIC,anon,authenticated,service_role;

-- Ends exactly the activation that start returned, and nothing else. Restores the
-- defaults, closes open desk work for review and removes only its own timer.
CREATE FUNCTION private.stop_website_desk_live(_starts timestamptz) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE p private.website_desk_policy%ROWTYPE;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim',0));
  PERFORM FROM private.website_hello_settings WHERE id FOR UPDATE;
  SELECT * INTO p FROM private.website_desk_policy WHERE id AND scope='live' FOR UPDATE;
  IF NOT FOUND OR _starts IS NULL OR p.starts<>_starts THEN RETURN false; END IF;
  UPDATE private.website_hello_settings SET dispatch_enabled=false,mode='off',pilot_hash=NULL,enabled_from=NULL,
    daily_limit=1,inbox_daily_limit=1 WHERE id AND mode='live';
  UPDATE private.website_desk_tasks SET phase='review',reason='live_closed',lease=NULL,nonce_hash=NULL
    WHERE run_at=p.starts AND phase NOT IN ('review','assigned','existing','staff_only','expired');
  DELETE FROM private.website_desk_policy WHERE id AND starts=p.starts;
  IF p.timer_id IS NOT NULL THEN
    BEGIN PERFORM cron.unschedule(p.timer_id);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Check live timer removal'; END;
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION private.stop_website_desk_live(timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- As before, plus: a live write whose lease ran out holds further customer messages.
CREATE OR REPLACE FUNCTION private.website_desk_tick() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE work record; n timestamptz:=clock_timestamp();
BEGIN
  UPDATE private.website_desk_policy p SET hold_at=coalesce(p.hold_at,n),hold_reason=coalesce(p.hold_reason,'uncertain_write')
    WHERE p.id AND p.scope='live' AND EXISTS(SELECT FROM private.website_desk_tasks d WHERE d.run_at=p.starts
      AND NOT d.pilot AND d.phase IN ('claim','sending','reserved') AND d.lease_until<=n);
  UPDATE private.website_desk_tasks d SET phase='review',reason='uncertain_write',lease=NULL
    WHERE d.phase IN ('claim','ready','sending','reserved') AND d.lease_until<=n;
  -- An expired read lease is safe to recover because reservation is durable before PUT.
  UPDATE private.website_desk_tasks SET phase='waiting',lease=NULL,due=n
    WHERE phase='reading' AND lease_until<=n AND reservation_at IS NULL;
  UPDATE private.website_desk_tasks t SET phase='expired',reason='window_ended'
    FROM private.website_desk_policy p,private.website_hello_jobs j
    WHERE p.starts=t.run_at AND t.lead_id=j.lead_id AND
      ((t.phase='card' AND n>=least(p.accept_until,t.created_at+interval '3 minutes')) OR
       (t.phase='waiting' AND n>=least(p.reply_until,j.accepted_at+interval '24 hours')));
  PERFORM private.website_desk_expire();
  FOR work IN SELECT lead_id FROM private.website_desk_tasks
    WHERE run_at=(SELECT starts FROM private.website_desk_policy WHERE id) AND phase IN ('card','waiting')
    AND due<=n AND (nonce_until IS NULL OR nonce_until<=n) ORDER BY due LIMIT 50 FOR UPDATE SKIP LOCKED
  LOOP PERFORM private.website_desk_wake(work.lead_id); END LOOP;
END $$;

-- As before, plus: live work must still be a Nanci Contact topic.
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
      AND (t.pilot OR (j.route='nanci' AND t.agent=630633 AND private.website_desk_live_lead(l.id)))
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

-- As before, plus: in live "opted" also means a customer message may still be
-- reserved, so the worker stops after the private ticket when it may not.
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
    'metadata_json',jsonb_strip_nulls(jsonb_build_object('website_whatsapp',l.metadata_json->'website_whatsapp',
      'website_intent',l.metadata_json->'website_intent','enquiry_destination',l.metadata_json->'enquiry_destination',
      'enquiry_travel_month',l.metadata_json->'enquiry_travel_month','enquiry_trip_amount',l.metadata_json->'enquiry_trip_amount',
      'enquiry_budget_label',l.metadata_json->'enquiry_budget_label','enquiry_tenure',l.metadata_json->'enquiry_tenure'))));
END $$;

-- As before, plus the live hold, the any-earlier-attempt rule and the real reason on a skipped message.
CREATE OR REPLACE FUNCTION public.website_desk_step(_id uuid,_lease uuid,_step text,_info jsonb DEFAULT '{}'::jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  t private.website_desk_tasks%ROWTYPE; j private.website_hello_jobs%ROWTYPE;
  n timestamptz; ch bigint:=(_info->>'ticket')::bigint; cap integer;
  proof text:=_info->>'proof'; at_time timestamptz:=(_info->>'at')::timestamptz;
  why text:=CASE WHEN _info->>'reason' ~ '^[a-z0-9_]{1,40}$' THEN _info->>'reason' ELSE 'incomplete' END;
BEGIN
  IF _step='reserve_send' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('private.website_hello_jobs:claim',0));
  END IF;
  SELECT * INTO t FROM private.website_desk_tasks WHERE lead_id=_id AND lease=_lease FOR UPDATE;
  n:=clock_timestamp();
  IF NOT FOUND OR t.lease_until<=n THEN RETURN false; END IF;
  SELECT * INTO j FROM private.website_hello_jobs WHERE lead_id=_id FOR UPDATE;
  IF _step='review' THEN
    -- A failed private ticket, an uncertain or failed customer message and a failed
    -- reply assignment pause new customer messages. A closed lead, an opt-out, an
    -- existing chat or silence from the customer never does.
    IF NOT t.pilot AND (t.phase IN ('sending','reserved') OR (t.phase='claim' AND why NOT IN ('no_permission','ineligible'))
        OR (t.phase='reading' AND why='delivery_failed')) THEN
      UPDATE private.website_desk_policy SET hold_at=coalesce(hold_at,n),hold_reason=coalesce(hold_reason,why)
        WHERE id AND scope='live' AND starts=t.run_at;
    END IF;
    UPDATE private.website_desk_tasks SET phase='review',reason=why,lease=NULL WHERE lead_id=_id;
    UPDATE private.website_hello_jobs SET state='review',reason=why WHERE lead_id=_id AND state='manual';
    UPDATE private.website_hello_inbox SET reason=why WHERE lead_id=_id AND state='review';
    RETURN true;
  END IF;
  IF NOT private.website_desk_allowed(_id,_lease) THEN RETURN false; END IF;
  IF _step='check' THEN RETURN true; END IF;
  IF _step='card' AND t.phase='claim' AND ch>0 AND (_info->>'agent')::int=t.agent THEN
    UPDATE private.website_hello_inbox SET state='assigned',agent_id=t.agent,channel_id=ch,reason='brief_verified',
      attempted_at=t.created_at WHERE lead_id=_id AND state='review' AND reason='desk_pending';
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE private.website_desk_tasks SET staff_ticket=ch,brief_at=n,phase='ready' WHERE lead_id=_id;
  ELSIF _step='staff_only' AND t.phase='ready' THEN
    IF NOT t.pilot AND j.opted_in AND why='no_opt_in' THEN
      why:=coalesce(private.website_desk_skip(_id),'outbound_skipped');
    END IF;
    UPDATE private.website_desk_tasks SET phase='staff_only',reason=why,lease=NULL WHERE lead_id=_id;
    UPDATE private.website_hello_jobs SET reason=why WHERE lead_id=_id;
  ELSIF _step='reserve_send' AND t.phase='ready' AND j.opted_in AND j.attempted_at IS NULL
      AND j.phone_hash IS NOT NULL AND j.route IN ('jaya','nanci') AND t.brief_at IS NOT NULL THEN
    SELECT daily_limit INTO cap FROM private.website_hello_settings WHERE id;
    IF EXISTS (SELECT FROM private.website_hello_jobs x WHERE x.phone_hash=j.phone_hash AND x.lead_id<>j.lead_id
         AND x.attempted_at>n-interval '24 hours') OR
      (SELECT count(*) FROM private.website_hello_jobs WHERE attempted_at>=
         date_trunc('day',n AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')>=cap THEN RETURN false; END IF;
    IF NOT t.pilot THEN
      -- Serialised with a hold being set, then checked last.
      PERFORM FROM private.website_desk_policy WHERE id AND starts=t.run_at FOR SHARE;
      IF j.route<>'nanci' OR private.website_desk_skip(_id) IS NOT NULL THEN RETURN false; END IF;
    END IF;
    UPDATE private.website_desk_tasks SET phase='sending' WHERE lead_id=_id;
    UPDATE private.website_hello_jobs SET attempted_at=n WHERE lead_id=_id;
  ELSIF _step='accepted' AND t.phase='sending' AND (_info->>'provider') ~ '^[A-Za-z0-9_.:-]{6,64}$'
      AND j.provider_id IS NULL AND j.attempted_at IS NOT NULL
      AND NOT EXISTS (SELECT FROM private.website_hello_jobs WHERE provider_id=_info->>'provider') THEN
    UPDATE private.website_hello_jobs SET accepted_at=n,provider_id=_info->>'provider',reason='desk_listening' WHERE lead_id=_id;
    UPDATE private.website_desk_tasks SET phase='waiting',due=n,lease=NULL WHERE lead_id=_id;
    -- Close the pilot send gate immediately. Reply-only access has a separate expiry.
    IF t.pilot THEN
      UPDATE private.website_hello_settings SET dispatch_enabled=false,mode='off',pilot_hash=NULL,enabled_from=NULL
       WHERE id AND mode='pilot' AND enabled_from=t.run_at AND pilot_hash=j.phone_hash;
    END IF;
    PERFORM private.website_desk_wake(_id);
  ELSIF _step='delivered' AND t.phase='reading' AND _info->>'kind' IN ('delivered','read')
      AND length(_info->>'meta') BETWEEN 12 AND 506 AND _info->>'meta' ~ '^wamid\.[A-Za-z0-9+/_=-]+$' THEN
    IF t.delivery_hash IS NOT NULL AND t.delivery_hash<>private.website_hello_hash(_info->>'meta') THEN RETURN false; END IF;
    UPDATE private.website_desk_tasks SET delivery_hash=private.website_hello_hash(_info->>'meta') WHERE lead_id=_id;
    UPDATE private.website_hello_jobs SET delivery=CASE WHEN delivery='read' THEN 'read' ELSE _info->>'kind' END WHERE lead_id=_id;
  ELSIF _step='waiting' AND t.phase='reading' AND t.reservation_at IS NULL THEN
    UPDATE private.website_desk_tasks SET phase='waiting',lease=NULL,reason=why,due=n+
      CASE WHEN n-j.accepted_at<interval '2 hours' THEN interval '40 seconds' ELSE interval '5 minutes' END WHERE lead_id=_id;
  ELSIF _step IN ('reserve_owner','existing','assigned') AND t.delivery_hash IS NOT NULL AND ch>0 AND ch<>t.staff_ticket
     AND j.delivery IN ('delivered','read') AND proof IN ('new_inbound_text','meta_quote','template_quote_time')
     AND at_time BETWEEN j.accepted_at-interval '5 seconds' AND n+interval '5 seconds' THEN
    IF _step='reserve_owner' AND t.phase='reading' AND t.reservation_at IS NULL THEN
      UPDATE private.website_desk_tasks SET phase='reserved',wa_ticket=ch,reply_proof=proof,reply_at=at_time,reservation_at=n
        WHERE lead_id=_id;
      RETURN true;
    END IF;
    IF ((_step='existing' AND t.phase='reading' AND t.reservation_at IS NULL) OR
        (_step='assigned' AND t.phase='reserved' AND t.wa_ticket=ch AND t.reply_at=at_time AND t.reply_proof=proof)) IS NOT TRUE
      THEN RETURN false; END IF;
    UPDATE private.website_desk_tasks SET phase=_step,wa_ticket=ch,reply_proof=proof,reply_at=at_time,reason=why,lease=NULL
      WHERE lead_id=_id;
    UPDATE private.website_hello_jobs SET state=_step,agent_id=t.agent,channel_id=ch,replied_at=at_time,reason=why WHERE lead_id=_id;
  ELSE RETURN false;
  END IF;
  RETURN true;
END $$;
