-- Staff ticket first. No enabling, extension installation, schedule, backfill or HTTP on install.
DO $$
BEGIN
  IF EXISTS (SELECT FROM private.website_hello_settings WHERE dispatch_enabled OR mode<>'off' OR inbox_mode<>'off')
    THEN RAISE EXCEPTION 'Stop website dispatch before installing'; END IF;
END $$;

-- Only the database owner can opt in. Exact cutoff ties every job to one activation.
CREATE TABLE private.website_desk_policy (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  scope text NOT NULL CHECK (scope IN ('pilot','live')),
  starts timestamptz NOT NULL,
  accept_until timestamptz NOT NULL,
  reply_until timestamptz NOT NULL,
  timer_id bigint,
  pin text CHECK (pin ~ '^[0-9a-f]{64}$'),
  CHECK (starts < accept_until AND accept_until < reply_until),
  CHECK ((scope='live' AND pin IS NULL) OR (scope='pilot' AND pin IS NOT NULL
    AND accept_until<=starts+interval '30 minutes' AND reply_until<=starts+interval '3 hours'))
);
CREATE TABLE private.website_desk_tasks (
  lead_id uuid PRIMARY KEY REFERENCES private.website_hello_jobs(lead_id) ON DELETE CASCADE,
  run_at timestamptz NOT NULL, pilot boolean NOT NULL, agent integer NOT NULL,
  phase text NOT NULL CHECK (phase IN ('card','claim','ready','sending','waiting','reading','reserved',
                                          'review','staff_only','assigned','existing','expired')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  due timestamptz NOT NULL DEFAULT clock_timestamp(),
  nonce_hash text, nonce_until timestamptz, lease uuid, lease_until timestamptz,
  staff_ticket bigint UNIQUE CHECK (staff_ticket>0), brief_at timestamptz,
  delivery_hash text, reply_proof text, reply_at timestamptz, wa_ticket bigint UNIQUE CHECK (wa_ticket>0),
  reservation_at timestamptz, reason text CHECK (reason ~ '^[a-z0-9_]{1,40}$'),
  CHECK (staff_ticket IS NULL OR wa_ticket IS DISTINCT FROM staff_ticket),
  CHECK (phase NOT IN ('ready','sending','waiting','reading','reserved','assigned','existing','staff_only')
      OR (staff_ticket IS NOT NULL AND brief_at IS NOT NULL)),
  CHECK (phase NOT IN ('assigned','reserved','existing') OR
      (wa_ticket IS NOT NULL AND reply_proof IS NOT NULL AND delivery_hash IS NOT NULL AND reply_at IS NOT NULL))
);
CREATE UNIQUE INDEX website_desk_one_pilot ON private.website_desk_tasks(run_at) WHERE pilot;
CREATE INDEX website_desk_due ON private.website_desk_tasks(phase,due);
ALTER TABLE private.website_desk_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.website_desk_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.website_desk_policy, private.website_desk_tasks FROM PUBLIC,anon,authenticated,service_role;

-- The old dispatchers only claim queued, waiting, sending or checking. Reserve
-- new desk jobs before those dispatchers can see them. Held history is immutable.
CREATE FUNCTION private.website_desk_route() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (SELECT FROM private.website_desk_policy) AND NEW.state IN ('queued','manual') THEN
    NEW.state:='manual'; NEW.reason:='desk_pending';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.website_desk_route() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER website_desk_route BEFORE INSERT ON private.website_hello_jobs
FOR EACH ROW EXECUTE FUNCTION private.website_desk_route();

-- No wake carries personal data. Trigger and timer share a row lock. Only
-- an unclaimed nonce may expire and be renewed. No write is ever replayed.
CREATE FUNCTION private.website_desk_wake(_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  t private.website_desk_tasks%ROWTYPE;
  n timestamptz:=clock_timestamp();
  token text:=gen_random_uuid()::text;
  dest text;
BEGIN
  SELECT * INTO t FROM private.website_desk_tasks WHERE lead_id=_id FOR UPDATE SKIP LOCKED;
  IF NOT FOUND OR t.phase NOT IN ('card','waiting') OR t.due>n OR t.nonce_until>n THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT FROM private.website_desk_policy p WHERE p.starts=t.run_at
    AND CASE WHEN t.phase='card' THEN n<least(p.accept_until,t.created_at+interval '3 minutes')
             ELSE n<p.reply_until END) THEN RETURN false; END IF;
  dest:=CASE WHEN t.phase='card' THEN 'website-lead' ELSE 'website-reply' END;
  UPDATE private.website_desk_tasks SET nonce_hash=private.website_hello_hash(token),
    nonce_until=n+interval '60 seconds' WHERE lead_id=_id;
  PERFORM net.http_post(url:='https://getrckogktmhklqtsjmu.supabase.co/functions/v1/'||dest,
    headers:=jsonb_build_object('Content-Type','application/json','x-desk-wake',token),
    body:='{}'::jsonb, timeout_milliseconds:=65000);
  RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION private.website_desk_wake(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- 0009 enqueues the tracking row synchronously on the new website job.
CREATE FUNCTION private.website_desk_queue() RETURNS trigger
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
      AND (p.scope='live' OR (p.pin=j.phone_hash AND s.pilot_hash=p.pin AND j.opted_in AND
        j.route='nanci' AND s.daily_limit=1 AND s.inbox_daily_limit=1))
      AND NOT EXISTS(SELECT FROM private.website_hello_stops WHERE phone_hash=j.phone_hash)) IS NOT TRUE THEN RETURN NEW; END IF;
  owner_id:=CASE j.route WHEN 'nanci' THEN 630633 WHEN 'jaya' THEN 630635 WHEN 'shibani' THEN 630640 END;
  IF NOT EXISTS(SELECT FROM private.website_hello_owner_bindings b JOIN public.leads l ON l.assigned_to=b.staff_id
     JOIN public.profiles a ON a.user_id=b.staff_id
     WHERE l.id=j.lead_id AND b.agent_id=owner_id AND b.enabled_from<=j.created_at AND a.status::text='active'
       AND public.is_ops_member(b.staff_id) AND (p.scope='live' OR
         (l.full_name='there' AND l.email='website-pilot@example.invalid' AND l.lead_source_page='contact'
          AND l.lead_source_type::text='contact_form' AND l.insurance_flag AND l.audience_type::text='traveler'
          AND l.message='INTERNAL TEST ONLY. Travel insurance for two adults visiting Singapore for five days. No call, reply or follow-up.'
          AND NOT EXISTS(SELECT FROM private.website_hello_jobs x WHERE x.phone_hash=j.phone_hash AND x.lead_id<>j.lead_id)))) THEN RETURN NEW; END IF;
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
REVOKE ALL ON FUNCTION private.website_desk_queue() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER website_desk_queue BEFORE INSERT ON private.website_hello_inbox
FOR EACH ROW EXECUTE FUNCTION private.website_desk_queue();

-- Only an explicit database owner action can arm one fresh phone. A reply
-- worker cannot enable this gate, enable an extension or start a new send.
CREATE FUNCTION private.start_website_desk_pilot(_pin text) RETURNS timestamptz
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n timestamptz; timer bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('private.website_hello_jobs:claim',0));
  PERFORM FROM private.website_hello_settings WHERE id FOR UPDATE;
  n:=clock_timestamp();
  IF NOT (SELECT count(*)=2 FROM pg_catalog.pg_extension WHERE extname IN ('pg_net','pg_cron'))
    OR NOT private.website_hello_access_idle(n) OR (_pin~'^[a-f0-9]{64}$') IS NOT TRUE
    OR NOT EXISTS(SELECT FROM private.website_hello_settings WHERE id AND daily_limit=1 AND inbox_daily_limit=1 AND pilot_hash IS NULL)
    OR EXISTS(SELECT FROM private.website_desk_policy)
    OR EXISTS(SELECT FROM private.website_hello_access_checks WHERE expires_at>n)
    OR EXISTS(SELECT FROM private.website_hello_handoff_optin WHERE expires_at>n AND consumed_at IS NULL)
    OR EXISTS(SELECT FROM private.website_hello_pilot_grant WHERE expires_at>n AND consumed_at IS NULL)
    OR EXISTS(SELECT FROM private.website_hello_stops WHERE phone_hash=_pin)
    OR EXISTS(SELECT FROM public.leads WHERE private.website_hello_hash(private.website_hello_phone(mobile_number))=_pin)
    OR EXISTS(SELECT FROM private.website_hello_jobs WHERE phone_hash=_pin OR attempted_at>=
         date_trunc('day',n AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')
    THEN RAISE EXCEPTION 'Pilot prerequisites missing' USING ERRCODE='42501'; END IF;
  -- An unnamed schedule creates a fresh job and cannot replace someone else's.
  timer:=cron.schedule('* * * * *','select private.website_desk_tick()');
  IF timer IS NULL THEN RAISE EXCEPTION 'Timer unavailable'; END IF;
  INSERT INTO private.website_desk_policy(scope,starts,accept_until,reply_until,pin,timer_id)
    VALUES('pilot',n,n+interval '15 minutes',n+interval '2 hours',_pin,timer);
  UPDATE private.website_hello_settings SET mode='pilot',pilot_hash=_pin,enabled_from=n,dispatch_enabled=true WHERE id;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION private.start_website_desk_pilot(text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.website_desk_expire(_cancel timestamptz DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE p private.website_desk_policy%ROWTYPE; n timestamptz:=clock_timestamp(); done boolean;
BEGIN
  SELECT * INTO p FROM private.website_desk_policy WHERE id AND scope='pilot' FOR UPDATE;
  IF NOT FOUND OR (_cancel IS NOT NULL AND p.starts<>_cancel) THEN RETURN; END IF;
  done:=_cancel IS NOT NULL OR n>=p.reply_until
    OR EXISTS(SELECT FROM private.website_desk_tasks WHERE run_at=p.starts
               AND phase IN ('assigned','existing','staff_only','review','expired'))
    OR (n>=p.accept_until AND NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE run_at=p.starts));
  IF done OR n>=p.accept_until THEN
    UPDATE private.website_hello_settings SET dispatch_enabled=false,mode='off',pilot_hash=NULL,enabled_from=NULL
      WHERE id AND mode='pilot' AND enabled_from=p.starts AND pilot_hash=p.pin;
  END IF;
  IF done THEN
    UPDATE private.website_desk_tasks SET phase='review',reason='pilot_closed',lease=NULL,nonce_hash=NULL
      WHERE run_at=p.starts AND phase NOT IN ('review','assigned','existing','staff_only','expired');
    DELETE FROM private.website_desk_policy WHERE id AND starts=p.starts;
    IF p.timer_id IS NOT NULL THEN
      BEGIN PERFORM cron.unschedule(p.timer_id);
      EXCEPTION WHEN OTHERS THEN RAISE WARNING 'Check pilot timer removal'; END;
    END IF;
  END IF;
END $$;
REVOKE ALL ON FUNCTION private.website_desk_expire(timestamptz) FROM PUBLIC,anon,authenticated,service_role;

-- Admin-only scheduler entry. No schedule or extensions are installed here.
CREATE FUNCTION private.website_desk_tick() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE work record; n timestamptz:=clock_timestamp();
BEGIN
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
REVOKE ALL ON FUNCTION private.website_desk_tick() FROM PUBLIC,anon,authenticated,service_role;

-- The lease identifies the job. Neither worker accepts a phone, route, lead or
-- ticket from HTTP. Recheck the current owner, binding and consent before writes.
CREATE FUNCTION private.website_desk_allowed(_id uuid,_lease uuid) RETURNS boolean
LANGUAGE sql VOLATILE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT FROM private.website_desk_tasks t JOIN private.website_desk_policy p ON p.starts=t.run_at
      JOIN private.website_hello_jobs j ON j.lead_id=t.lead_id
      JOIN public.leads l ON l.id=t.lead_id
      JOIN private.website_hello_owner_bindings b ON b.agent_id=t.agent AND b.staff_id=l.assigned_to
      JOIN public.profiles a ON a.user_id=b.staff_id CROSS JOIN private.website_hello_settings s
    WHERE t.lead_id=_id AND t.lease=_lease AND t.lease_until>clock_timestamp()
      AND t.pilot=(p.scope='pilot') AND (NOT t.pilot OR (j.phone_hash=p.pin AND j.route='nanci'))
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
REVOKE ALL ON FUNCTION private.website_desk_allowed(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.take_website_desk(_nonce text,_kind text,_scope text,_pin text)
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
    'reference',j.reference,'route',j.route,'agent',t.agent,'pilot',t.pilot,'opted',j.opted_in,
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
REVOKE ALL ON FUNCTION public.take_website_desk(text,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.take_website_desk(text,text,text,text) TO service_role;

CREATE FUNCTION public.website_desk_step(_id uuid,_lease uuid,_step text,_info jsonb DEFAULT '{}'::jsonb)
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
    UPDATE private.website_desk_tasks SET phase='staff_only',reason=why,lease=NULL WHERE lead_id=_id;
    UPDATE private.website_hello_jobs SET reason=why WHERE lead_id=_id;
  ELSIF _step='reserve_send' AND t.phase='ready' AND j.opted_in AND j.attempted_at IS NULL
      AND j.phone_hash IS NOT NULL AND j.route IN ('jaya','nanci') AND t.brief_at IS NOT NULL THEN
    SELECT daily_limit INTO cap FROM private.website_hello_settings WHERE id;
    IF EXISTS (SELECT FROM private.website_hello_jobs x WHERE x.phone_hash=j.phone_hash AND x.lead_id<>j.lead_id
         AND x.attempted_at>n-interval '24 hours') OR
      (SELECT count(*) FROM private.website_hello_jobs WHERE attempted_at>=
         date_trunc('day',n AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')>=cap THEN RETURN false; END IF;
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
REVOKE ALL ON FUNCTION public.website_desk_step(uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.website_desk_step(uuid,uuid,text,jsonb) TO service_role;
