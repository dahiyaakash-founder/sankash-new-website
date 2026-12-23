-- Disposable database only, with the application schema through the all-enquiries desk migration
-- (source: services/website-hello/all-enquiries-desk.sql). Synthetic data only.
-- Every public form and its private staff brief; no new kind can ever message a customer.
-- No network possible: pg_net and pg_cron are local stand-ins and everything rolls back.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT FROM private.website_hello_jobs) OR EXISTS(SELECT FROM private.website_desk_policy)
   OR to_regnamespace('net') IS NOT NULL OR EXISTS(SELECT FROM pg_extension WHERE extname IN ('pg_net','pg_cron'))
   OR NOT private.website_hello_access_idle(clock_timestamp())
   THEN RAISE EXCEPTION 'refusing a nonempty or network-enabled fixture'; END IF;
 IF to_regnamespace('cron') IS NULL THEN
   CREATE SCHEMA cron;
   CREATE TABLE cron.job (jobid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,jobname text,schedule text NOT NULL,command text NOT NULL);
   CREATE FUNCTION cron.schedule(schedule text,command text) RETURNS bigint LANGUAGE sql AS
     'INSERT INTO cron.job(schedule,command) VALUES($1,$2) RETURNING jobid';
   CREATE FUNCTION cron.unschedule(job_id bigint) RETURNS boolean LANGUAGE sql AS
     'DELETE FROM cron.job WHERE jobid=$1 RETURNING true';
 END IF;
 IF EXISTS(SELECT FROM cron.job) THEN RAISE EXCEPTION 'refusing a fixture with timers'; END IF;
END $$;
CREATE SCHEMA net;
CREATE TABLE net.requests (id bigint GENERATED ALWAYS AS IDENTITY,stage text,token text);
-- The only request the desk may queue is a wake of its own two workers. Anything else fails here.
CREATE FUNCTION net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
 INSERT INTO net.requests(stage,token) VALUES(split_part(url,'/',-1),headers->>'x-desk-wake') RETURNING id INTO n;
 RETURN n;
END $$;
-- One anonymous website submission, with the source, page and fields each public form saves.
CREATE FUNCTION pg_temp.submit(_kind text,_phone text,_email text,_opt boolean,_scope text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb; w jsonb:=jsonb_build_object('website_whatsapp',jsonb_build_object('version','website_enquiry_v1','granted',_opt))
  ||CASE WHEN _scope IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('__submission_scope',_scope) END;
BEGIN
 SET LOCAL ROLE anon;
 r:=CASE _kind
  WHEN 'general' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_email,_mobile_number=>_phone,
    _message=>'A question',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_audience_type=>'other',_metadata_json=>w)
  WHEN 'demo' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_email,_mobile_number=>_phone,_company_name=>'Example Travels',
    _message=>'A demo',_lead_source_page=>'contact',_lead_source_type=>'demo_request',_audience_type=>'agent',_metadata_json=>w)
  WHEN 'support' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_email,_mobile_number=>_phone,
    _message=>'Help',_lead_source_page=>'contact',_lead_source_type=>'support_request',_audience_type=>'other',_metadata_json=>w)
  WHEN 'insurance_query' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_email,_mobile_number=>_phone,
    _message=>'Cover',_lead_source_page=>'contact',_lead_source_type=>'insurance_query',_insurance_flag=>true,_audience_type=>'traveler',_metadata_json=>w)
  WHEN 'agent_quote' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic agency',_email=>_email,_mobile_number=>_phone,_company_name=>'Example Travels',
    _lead_source_page=>'for-travel-agents',_lead_source_type=>'agent_quote_review',_audience_type=>'agent',_quote_file_name=>'quote.pdf',_metadata_json=>w)
  WHEN 'quote' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_email,_mobile_number=>_phone,
    _lead_source_page=>'for-travelers',_lead_source_type=>'traveler_quote_unlock',_audience_type=>'traveler',_metadata_json=>w)
  WHEN 'integration' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic developer',_email=>_email,_mobile_number=>_phone,
    _message=>'An API question',_lead_source_page=>'developers',_lead_source_type=>'integration_query',_audience_type=>'developer',_metadata_json=>w)
  WHEN 'sandbox' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic developer',_email=>_email,_mobile_number=>_phone,_company_name=>'Example Tech',
    _message=>'Sandbox use',_lead_source_page=>'integrations',_lead_source_type=>'sandbox_access_request',_audience_type=>'developer',_metadata_json=>w)
  WHEN 'production' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic developer',_email=>_email,_mobile_number=>_phone,_company_name=>'Example Tech',
    _message=>'Go live',_lead_source_page=>'integrations',_lead_source_type=>'production_access_request',_audience_type=>'developer',_metadata_json=>w)
  WHEN 'upload' THEN public.upsert_lead_with_dedup(_full_name=>'Traveler (anonymous)',_lead_source_page=>'for-travelers',
    _lead_source_type=>'itinerary_upload',_audience_type=>'traveler',_quote_file_name=>'trip.pdf',_metadata_json=>'{"upload_only":true,"anonymous_intent":true}')
  WHEN 'plan' THEN public.upsert_lead_with_dedup(_full_name=>'Build My Trip Traveler',_lead_source_page=>'for-travelers',
    _lead_source_type=>'itinerary_upload',_audience_type=>'traveler',_message=>'A saved plan',_metadata_json=>'{"public_entry_path":"build_my_trip"}')
  WHEN 'insurance' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_email,_mobile_number=>_phone,
    _message=>'Cover for a family trip',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_insurance_flag=>true,_audience_type=>'traveler',_metadata_json=>w)
  WHEN 'emi' THEN public.upsert_lead_with_dedup(_full_name=>'Traveler Enquiry',_mobile_number=>_phone,_message=>'Holiday EMI enquiry',
    _destination_type=>'Maldives',_lead_source_page=>'/for-travelers',_lead_source_type=>'traveler_emi_enquiry',_emi_flag=>true,_audience_type=>'traveler',
    _metadata_json=>w||'{"enquiry_destination":"Maldives"}')
  -- Not a public enquiry: a wrong page, an offline source, nothing to contact.
  WHEN 'wrong_page' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_email,_mobile_number=>_phone,
    _lead_source_page=>'pricing',_lead_source_type=>'contact_form',_metadata_json=>w)
  WHEN 'offline' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_email,_mobile_number=>_phone,
    _lead_source_page=>'contact',_lead_source_type=>'manual_entry',_metadata_json=>w)
 END;
 RESET ROLE;
 ASSERT r->>'id' IS NOT NULL,'saved '||_kind;
 RETURN r;
END $$;
-- The first contact captured on an anonymous upload or saved plan, exactly as the server saves it.
CREATE FUNCTION pg_temp.capture(_lead uuid,_phone text,_email text,_opt boolean) RETURNS boolean LANGUAGE sql AS $$
 WITH u AS (UPDATE public.leads SET full_name='Synthetic traveller',mobile_number=_phone,email=_email,
   lead_source_type='traveler_quote_unlock',audience_type='traveler',
   metadata_json=metadata_json||jsonb_build_object('website_whatsapp',jsonb_build_object('version','website_enquiry_v1','granted',_opt),
     'upload_only',false,'anonymous_intent',false,'unlocked_from_existing_itinerary',true)
   WHERE id=_lead AND lead_source_type='itinerary_upload' AND mobile_number IS NULL AND email IS NULL RETURNING 1)
 SELECT EXISTS(SELECT FROM u)
$$;
CREATE FUNCTION pg_temp.take(_lead uuid,_kind text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.take_website_desk((SELECT r.token FROM net.requests r JOIN private.website_desk_tasks t
   ON t.nonce_hash=private.website_hello_hash(r.token) WHERE t.lead_id=_lead),_kind,'live',NULL)
$$;
DO $test$
DECLARE
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 s constant uuid:='301e2938-8952-4cf1-ba33-4c26d2f88bc6'; y constant uuid:='078484c9-32d3-4203-a334-6ee5bee926a9';
 r jsonb; l uuid; k uuid; q jsonb; run timestamptz; n integer; m integer; i integer:=0; fn text; ticket integer:=300;
 kind text; mail text; tel text; opt boolean; owner_uid uuid; want_agent integer; route_name text;
 day timestamptz:=date_trunc('day',clock_timestamp() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
 granted constant jsonb:='{"version":"website_enquiry_v1","granted":true}';
BEGIN
 -- Permissions: the new helper is owner only and runs as its caller; nothing else was opened.
 FOREACH fn IN ARRAY ARRAY['private.website_desk_live_send(uuid)','private.website_desk_live_agent(uuid)','private.website_desk_skip(uuid)',
   'private.website_desk_allowed(uuid,uuid)','private.website_desk_route()','private.website_desk_queue()',
   'private.start_website_desk_live()','private.stop_website_desk_live(timestamptz)'] LOOP
  ASSERT NOT has_function_privilege('anon',fn,'EXECUTE') AND NOT has_function_privilege('authenticated',fn,'EXECUTE')
    AND NOT has_function_privilege('service_role',fn,'EXECUTE') AND NOT has_function_privilege('public',fn,'EXECUTE'),fn;
 END LOOP;
 ASSERT NOT (SELECT prosecdef FROM pg_proc WHERE oid='private.website_desk_live_send(uuid)'::regprocedure);
 FOREACH fn IN ARRAY ARRAY['public.take_website_desk(text,text,text,text)','public.website_desk_step(uuid,uuid,text,jsonb)'] LOOP
  ASSERT has_function_privilege('service_role',fn,'EXECUTE') AND NOT has_function_privilege('anon',fn,'EXECUTE')
    AND NOT has_function_privilege('authenticated',fn,'EXECUTE') AND NOT has_function_privilege('public',fn,'EXECUTE'),fn;
 END LOOP;
 ASSERT has_function_privilege('anon','public.upsert_lead_with_dedup(text,text,text,text,text,public.audience_type,text,public.lead_source_type,text,text,numeric,text,text,text,boolean,boolean,boolean,text,jsonb)','EXECUTE'),'the public forms can still save';
 ASSERT NOT has_table_privilege('service_role','private.website_hello_owner_bindings','SELECT')
   AND NOT has_table_privilege('authenticated','private.website_hello_owner_bindings','SELECT');
 -- A database without the named account got the rules and no binding, setting, record or timer.
 ASSERT NOT EXISTS(SELECT FROM private.website_hello_owner_bindings) AND NOT EXISTS(SELECT FROM private.website_desk_tasks)
   AND NOT EXISTS(SELECT FROM cron.job) AND NOT EXISTS(SELECT FROM public.leads)
   AND (SELECT mode='off' AND inbox_mode='off' AND NOT dispatch_enabled AND daily_limit=1 AND inbox_daily_limit=1
        FROM private.website_hello_settings WHERE id),'installed inert';

 INSERT INTO auth.users(id) VALUES(a),(b),(c),(s),(y);
 INSERT INTO public.profiles(user_id,full_name,status) VALUES(a,'Demo one','active'),(b,'Demo two','active'),(c,'Demo three','active'),
   (s,'Shibani Demo','active') ON CONFLICT DO NOTHING;
 INSERT INTO public.user_roles(user_id,role) VALUES(a,'team_member'),(b,'team_member'),(c,'team_member'),(s,'team_member') ON CONFLICT DO NOTHING;
 INSERT INTO private.website_hello_owner_bindings(agent_id,staff_id,enabled_from)
   VALUES(630633,a,now()-interval '1 day'),(630635,b,now()-interval '1 day'),(630640,s,now()-interval '1 day');
 SET LOCAL allow_system_table_mods=on;
 INSERT INTO pg_catalog.pg_extension(oid,extname,extowner,extnamespace,extrelocatable,extversion)
   VALUES(990001,'pg_net',10,'net'::regnamespace,false,'0'),(990002,'pg_cron',10,'cron'::regnamespace,false,'0');
 RESET allow_system_table_mods;

 -- With every gate off each form only saves, with its installed CRM owner.
 r:=pg_temp.submit('general','9000000100','g0@example.invalid',true); l:=(r->>'id')::uuid;
 ASSERT (SELECT assigned_to=s FROM public.leads WHERE id=l) AND NOT EXISTS(SELECT FROM private.website_hello_jobs)
   AND NOT EXISTS(SELECT FROM net.requests),'off: save only';

 run:=private.start_website_desk_live();
 -- now() is frozen inside this one transaction: move the activation an hour back, as if committed earlier.
 run:=run-interval '1 hour';
 UPDATE private.website_desk_policy SET starts=run;
 UPDATE private.website_hello_settings SET enabled_from=run WHERE id;
 ASSERT (SELECT daily_limit=25 AND inbox_daily_limit=100 FROM private.website_hello_settings WHERE id),'caps unchanged';
 PERFORM private.website_desk_tick();
 ASSERT NOT EXISTS(SELECT FROM private.website_hello_jobs) AND NOT EXISTS(SELECT FROM net.requests),'the earlier enquiry is never picked up';

 -- Every public form with a contact: its CRM owner, exactly one job, one ticket task for the one
 -- mapped owner and one wake. The private brief is the end: no customer message can be reserved,
 -- even when the submission carries a WhatsApp choice, and the brief never shows that choice.
 FOR kind,tel,mail,opt,owner_uid,want_agent,route_name IN SELECT * FROM (VALUES
   ('general','9000000101','g1@example.invalid',true,s,630640,'shibani'),
   ('general',NULL,'g2@example.invalid',false,s,630640,'shibani'),          -- email only
   ('general','9000000103',NULL,false,s,630640,'shibani'),                  -- mobile only
   ('demo','9000000104','d1@example.invalid',true,s,630640,'shibani'),
   ('demo',NULL,'d2@example.invalid',true,s,630640,'shibani'),              -- email only; a choice without a mobile is not consent
   ('support','9000000106','s1@example.invalid',true,s,630640,'shibani'),
   ('agent_quote','9000000107',NULL,true,s,630640,'shibani'),
   ('agent_quote',NULL,'a2@example.invalid',false,s,630640,'shibani'),      -- email only
   ('quote','9000000109','q1@example.invalid',true,s,630640,'shibani'),     -- the fallback save without an earlier upload
   ('integration',NULL,'i1@example.invalid',false,s,630640,'shibani'),
   ('sandbox',NULL,'x1@example.invalid',false,s,630640,'shibani'),
   ('production',NULL,'p1@example.invalid',true,s,630640,'shibani'),
   ('insurance_query','9000000113','n1@example.invalid',true,a,630633,'nanci'),
   ('insurance_query',NULL,'n2@example.invalid',false,a,630633,'nanci')) v
 LOOP
  i:=i+1; ticket:=ticket+1;
  SELECT count(*) INTO n FROM net.requests;
  r:=pg_temp.submit(kind,tel,mail,opt); l:=(r->>'id')::uuid;
  ASSERT r->>'is_duplicate'='false' AND (r->>'assigned_to')::uuid=owner_uid AND (SELECT assigned_to=owner_uid FROM public.leads WHERE id=l),'CRM owner '||kind||i;
  ASSERT (SELECT count(*)=1 AND bool_and(state='manual' AND reason='desk_pending' AND route=route_name AND attempted_at IS NULL
      AND opted_in=(opt AND tel IS NOT NULL) AND (phone_hash IS NULL)=(tel IS NULL)) FROM private.website_hello_jobs WHERE lead_id=l),'one job '||kind||i;
  ASSERT (SELECT count(*)=1 AND bool_and(phase='card' AND agent=want_agent AND NOT pilot AND run_at=run) FROM private.website_desk_tasks WHERE lead_id=l),'one task '||kind||i;
  ASSERT (SELECT count(*)=n+1 FROM net.requests) AND (SELECT stage='website-lead' FROM net.requests ORDER BY id DESC LIMIT 1),'one ticket wake '||kind||i;
  ASSERT public.claim_website_hello() IS NULL AND public.claim_website_inbox() IS NULL AND NOT private.kick_website_hello(),'older senders stay silent '||kind||i;
  q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
  ASSERT k IS NOT NULL AND q->>'route'=route_name AND (q->>'agent')::int=want_agent AND q->>'pilot'='false' AND q->>'opted'='false'
    AND q->>'phone'=coalesce(tel,'') AND q->'lead'->>'email' IS NOT DISTINCT FROM mail
    AND q->'lead'->>'mobile_number' IS NOT DISTINCT FROM tel AND q->'lead'->>'full_name' IS NOT NULL,'private-only task '||kind||i;
  ASSERT NOT (q->'lead'->'metadata_json' ? 'website_whatsapp'),'the brief never carries a WhatsApp choice '||kind||i;
  ASSERT (SELECT metadata_json->'website_whatsapp'->>'granted'=opt::text FROM public.leads WHERE id=l),'the saved enquiry keeps what was submitted '||kind||i;
  ASSERT pg_temp.take(l,'card') IS NULL,'no replay of a wake '||kind||i;
  ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'nothing before the brief '||kind||i;
  FOREACH m IN ARRAY ARRAY[630633,630635,630640] LOOP
   ASSERT public.website_desk_step(l,k,'card',jsonb_build_object('ticket',ticket,'agent',m))=(m=want_agent),'only the mapped owner holds the ticket '||kind||i;
  END LOOP;
  ASSERT (SELECT x.state='assigned' AND x.agent_id=want_agent AND x.channel_id=ticket AND x.reason='brief_verified'
    FROM private.website_hello_inbox x WHERE x.lead_id=l),'verified brief recorded '||kind||i;
  ASSERT NOT public.website_desk_step(l,k,'reserve_send') AND NOT public.website_desk_step(l,k,'accepted','{"provider":"synthetic-accept-90"}'),'no customer message, ever '||kind||i;
  ASSERT public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
  ASSERT (SELECT d.phase='staff_only' AND d.reason=CASE WHEN opt AND tel IS NOT NULL THEN 'private_only' ELSE 'no_opt_in' END
      AND j.attempted_at IS NULL AND j.accepted_at IS NULL AND j.provider_id IS NULL AND j.state='manual'
    FROM private.website_desk_tasks d JOIN private.website_hello_jobs j USING(lead_id) WHERE lead_id=l),'ended at the ticket '||kind||i;
  ASSERT pg_temp.take(l,'waiting') IS NULL,'no reply watching without a message '||kind||i;
 END LOOP;
 ASSERT NOT EXISTS(SELECT FROM private.website_hello_jobs WHERE attempted_at IS NOT NULL OR provider_id IS NOT NULL)
   AND (SELECT count(*)=14 FROM private.website_desk_tasks WHERE phase='staff_only')
   AND (SELECT hold_at IS NULL FROM private.website_desk_policy),'14 briefs, no message and none of the 25 used';

 -- An anonymous upload or a saved plan is not an enquiry until a contact is captured on it.
 FOREACH kind IN ARRAY ARRAY['upload','plan'] LOOP
  ticket:=ticket+1;
  SELECT count(*) INTO n FROM net.requests;
  r:=pg_temp.submit(kind,NULL,NULL,false); l:=(r->>'id')::uuid;
  ASSERT (SELECT assigned_to=s FROM public.leads WHERE id=l) AND NOT EXISTS(SELECT FROM private.website_hello_jobs WHERE lead_id=l)
    AND (SELECT count(*)=n FROM net.requests),'no contact, no brief: '||kind;
  ASSERT pg_temp.capture(l,'90000001'||(20+ticket%10)::text,CASE kind WHEN 'plan' THEN 'c@example.invalid' END,true);
  ASSERT (SELECT assigned_to=s FROM public.leads WHERE id=l)
    AND (SELECT count(*)=1 AND bool_and(route='shibani' AND state='manual' AND reason='desk_pending' AND opted_in) FROM private.website_hello_jobs WHERE lead_id=l)
    AND (SELECT phase='card' AND agent=630640 FROM private.website_desk_tasks WHERE lead_id=l) AND (SELECT count(*)=n+1 FROM net.requests),'contact captured: '||kind;
  ASSERT NOT pg_temp.capture(l,'9000000199',NULL,true) AND (SELECT count(*)=n+1 FROM net.requests),'captured once';
  q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
  ASSERT q->>'route'='shibani' AND q->>'opted'='false' AND q->'lead'->>'lead_source_type'='traveler_quote_unlock'
    AND q->'lead'->>'full_name'='Synthetic traveller' AND NOT (q->'lead'->'metadata_json' ? 'website_whatsapp');
  ASSERT public.website_desk_step(l,k,'card',jsonb_build_object('ticket',ticket,'agent',630640))
    AND NOT public.website_desk_step(l,k,'reserve_send') AND public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
  ASSERT (SELECT reason='private_only' FROM private.website_desk_tasks WHERE lead_id=l);
 END LOOP;

 -- Not a public enquiry: nothing queues, and the lead is saved exactly as before.
 SELECT count(*) INTO n FROM net.requests; SELECT count(*) INTO m FROM private.website_hello_jobs;
 r:=pg_temp.submit('wrong_page','9000000130','w@example.invalid',true);
 r:=pg_temp.submit('offline','9000000131','o@example.invalid',true);
 r:=pg_temp.submit('general',NULL,'not-an-email',false);                 -- nothing to contact
 r:=pg_temp.submit('general',NULL,NULL,false);
 r:=pg_temp.submit('upload',NULL,NULL,false);
 PERFORM set_config('request.jwt.claim.sub',c::text,true);               -- a signed-in save is a staff save
 r:=pg_temp.submit('general','9000000132','staff@example.invalid',true);
 r:=pg_temp.submit('demo','9000000133','staff2@example.invalid',true);
 l:=(pg_temp.submit('upload',NULL,NULL,false)->>'id')::uuid;
 ASSERT pg_temp.capture(l,'9000000134',NULL,true),'staff adds a contact to an upload';
 PERFORM set_config('request.jwt.claim.sub','',true);
 INSERT INTO public.import_batches(id,imported_by,file_name) VALUES('00000000-0000-4000-9000-000000000001',c,'fixture.csv');
 INSERT INTO public.leads(full_name,email,mobile_number,lead_source_page,lead_source_type,import_batch_id,assigned_to)
   VALUES('Imported','imp@example.invalid','9000000135','contact','contact_form','00000000-0000-4000-9000-000000000001',s);
 -- An older lead that already had a contact is never replayed by a later source change.
 INSERT INTO public.leads(id,full_name,mobile_number,lead_source_page,lead_source_type,assigned_to,created_at)
   VALUES('00000000-0000-4000-9000-000000000002','Old upload','9000000136','for-travelers','itinerary_upload',s,now()-interval '30 days');
 UPDATE public.leads SET lead_source_type='traveler_quote_unlock' WHERE id='00000000-0000-4000-9000-000000000002';
 INSERT INTO public.leads(id,full_name,email,lead_source_page,lead_source_type,assigned_to,created_at)
   VALUES('00000000-0000-4000-9000-000000000003','Old contact','old@example.invalid','pricing','contact_form',s,now()-interval '30 days');
 UPDATE public.leads SET lead_source_page='contact',lead_source_type='demo_request' WHERE id='00000000-0000-4000-9000-000000000003';
 PERFORM private.website_desk_tick();
 ASSERT (SELECT count(*)=n FROM net.requests) AND (SELECT count(*)=m FROM private.website_hello_jobs),'nothing else queues';

 -- An identical repeat of one submission is one lead, one job and one brief.
 SELECT count(*) INTO n FROM net.requests;
 r:=pg_temp.submit('support','9000000140','dup@example.invalid',false,repeat('f',40)); l:=(r->>'id')::uuid;
 r:=pg_temp.submit('support','9000000140','dup@example.invalid',false,repeat('f',40));
 ASSERT r->>'is_duplicate'='true' AND (r->>'id')::uuid=l AND (SELECT count(*)=n+1 FROM net.requests)
   AND (SELECT count(*)=1 FROM private.website_desk_tasks WHERE lead_id=l) AND (SELECT count(*)=1 FROM private.website_hello_jobs WHERE lead_id=l),'no double queue';
 ASSERT NOT (SELECT metadata_json ? '__submission_scope' FROM public.leads WHERE id=l);

 -- A lead moved to another owner is never taken back: no brief for the old owner, no change to the new one.
 r:=pg_temp.submit('general','9000000141','m@example.invalid',false); l:=(r->>'id')::uuid;
 UPDATE public.leads SET assigned_to=c WHERE id=l;
 ASSERT pg_temp.take(l,'card') IS NULL,'reassigned after intake';
 ASSERT (SELECT phase='review' AND reason='ineligible' AND staff_ticket IS NULL FROM private.website_desk_tasks WHERE lead_id=l)
   AND (SELECT assigned_to=c FROM public.leads WHERE id=l),'left with its new owner';
 l:=(pg_temp.submit('upload',NULL,NULL,false)->>'id')::uuid;
 UPDATE public.leads SET assigned_to=c WHERE id=l;
 SELECT count(*) INTO n FROM net.requests;
 ASSERT pg_temp.capture(l,'9000000142',NULL,false);
 ASSERT (SELECT assigned_to=c FROM public.leads WHERE id=l) AND NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l)
   AND (SELECT state='review' AND reason='desk_ineligible' FROM private.website_hello_inbox WHERE lead_id=l)
   AND (SELECT count(*)=n FROM net.requests),'reassigned before the contact: saved for its owner, no brief for Shibani';
 ASSERT (SELECT hold_at IS NULL FROM private.website_desk_policy),'an expected ending never holds';

 -- Shibani's binding stops being valid: her enquiries keep the CRM owner they always had and get no brief.
 UPDATE public.profiles SET status='inactive' WHERE user_id=s;
 r:=pg_temp.submit('demo','9000000143','b@example.invalid',false); l:=(r->>'id')::uuid;
 ASSERT (SELECT assigned_to=s FROM public.leads WHERE id=l) AND NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l)
   AND (SELECT state='review' AND reason='desk_ineligible' FROM private.website_hello_inbox WHERE lead_id=l)
   AND (SELECT count(*)=n FROM net.requests),'no ticket without the verified binding';
 UPDATE public.profiles SET status='active' WHERE user_id=s;
 UPDATE private.website_hello_owner_bindings SET enabled_from=now()+interval '1 minute' WHERE agent_id=630640;
 r:=pg_temp.submit('demo','9000000144','b2@example.invalid',false); l:=(r->>'id')::uuid;
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l) AND (SELECT count(*)=n FROM net.requests),'an enquiry from before the binding gets no brief';
 UPDATE private.website_hello_owner_bindings SET enabled_from=now()-interval '1 day' WHERE agent_id=630640;

 -- A number that sent STOP keeps today's rule on every route: saved, no desk work.
 INSERT INTO private.website_hello_stops(phone_hash,source) VALUES(private.website_hello_hash('9000000145'),'inbound');
 r:=pg_temp.submit('general','9000000145','stop@example.invalid',true); l:=(r->>'id')::uuid;
 ASSERT (SELECT assigned_to=s FROM public.leads WHERE id=l) AND NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l)
   AND (SELECT count(*)=n FROM net.requests),'STOP';

 -- The two routes that could message before still can, only after their verified brief, and only they count.
 r:=pg_temp.submit('insurance','9000000150','t@example.invalid',true); l:=(r->>'id')::uuid;
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT (SELECT assigned_to=a FROM public.leads WHERE id=l) AND q->>'route'='nanci' AND q->>'opted'='true'
   AND q->'lead'->'metadata_json'->'website_whatsapp'=granted,'Contact travel insurance unchanged';
 ASSERT NOT public.website_desk_step(l,k,'reserve_send') AND public.website_desk_step(l,k,'card','{"ticket":401,"agent":630633}')
   AND public.website_desk_step(l,k,'reserve_send') AND public.website_desk_step(l,k,'accepted','{"provider":"synthetic-accept-91"}');
 r:=pg_temp.submit('emi','9000000151',NULL,true); l:=(r->>'id')::uuid;
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT (SELECT assigned_to=b FROM public.leads WHERE id=l) AND q->>'route'='jaya' AND q->>'opted'='true'
   AND q->'lead'->'metadata_json'->'website_whatsapp'=granted,'holiday EMI unchanged';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":402,"agent":630635}') AND public.website_desk_step(l,k,'reserve_send')
   AND public.website_desk_step(l,k,'accepted','{"provider":"synthetic-accept-92"}');
 ASSERT (SELECT count(*)=2 FROM private.website_hello_jobs WHERE attempted_at>=day)
   AND NOT EXISTS(SELECT FROM private.website_hello_jobs WHERE attempted_at IS NOT NULL AND route='shibani'),'two messages, both from the old routes';
 -- A number already messaged: the private-only kinds are unaffected by that history and add none to it.
 r:=pg_temp.submit('general','9000000150','t@example.invalid',true); l:=(r->>'id')::uuid;
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'opted'='false' AND public.website_desk_step(l,k,'card','{"ticket":403,"agent":630640}')
   AND NOT public.website_desk_step(l,k,'reserve_send') AND public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT reason='private_only' FROM private.website_desk_tasks WHERE lead_id=l);

 -- A failed private brief still pauses new customer messages (today's rule), on any route.
 -- Briefs carry on, and an ineligible lead never pauses anything.
 r:=pg_temp.submit('support','9000000152','h@example.invalid',false); l:=(r->>'id')::uuid;
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(l,k,'review','{"reason":"ineligible"}');
 ASSERT (SELECT hold_at IS NULL FROM private.website_desk_policy),'an ineligible lead never holds';
 r:=pg_temp.submit('support','9000000153','h2@example.invalid',false); l:=(r->>'id')::uuid;
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(l,k,'review','{"reason":"assign_unconfirmed"}');
 ASSERT (SELECT hold_at IS NOT NULL AND hold_reason='assign_unconfirmed' FROM private.website_desk_policy),'held for review';
 ASSERT pg_temp.take(l,'card') IS NULL,'never replayed';
 ASSERT (SELECT assigned_to=s FROM public.leads WHERE id=l),'still saved for Shibani';
 r:=pg_temp.submit('demo','9000000154','h3@example.invalid',false); l:=(r->>'id')::uuid;
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(l,k,'card','{"ticket":404,"agent":630640}') AND public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}'),'briefs continue during a hold';
 r:=pg_temp.submit('insurance','9000000155','h4@example.invalid',true); l:=(r->>'id')::uuid;
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'opted'='false' AND public.website_desk_step(l,k,'card','{"ticket":405,"agent":630633}')
   AND NOT public.website_desk_step(l,k,'reserve_send') AND public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT reason='outbound_hold' FROM private.website_desk_tasks WHERE lead_id=l);
 UPDATE private.website_desk_policy SET hold_at=NULL,hold_reason=NULL; -- fixture only; in production stop and start

 -- The private-ticket day cap of 100 is shared by every owner. Past it an enquiry is saved without a brief.
 SELECT count(*) INTO n FROM private.website_desk_tasks WHERE created_at>=day;
 ASSERT n BETWEEN 1 AND 98;
 SET LOCAL session_replication_role=replica;
 INSERT INTO public.leads(id,full_name,created_at)
   SELECT ('00000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,'Synthetic filler',now()-interval '2 hours' FROM generate_series(1,99-n) g;
 INSERT INTO private.website_hello_jobs(lead_id,reference,opted_in,route,state,reason)
   SELECT ('00000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,'SK-F'||lpad(upper(to_hex(g)),11,'0'),false,'shibani','review','fixture' FROM generate_series(1,99-n) g;
 RESET session_replication_role;
 INSERT INTO private.website_desk_tasks(lead_id,run_at,pilot,agent,phase,reason)
   SELECT ('00000000-0000-4000-8000-'||lpad(g::text,12,'0'))::uuid,run,false,630640,'expired','fixture' FROM generate_series(1,99-n) g;
 r:=pg_temp.submit('general','9000000160','cap@example.invalid',false); l:=(r->>'id')::uuid;
 ASSERT (SELECT phase='card' AND agent=630640 FROM private.website_desk_tasks WHERE lead_id=l)
   AND (SELECT count(*)=100 FROM private.website_desk_tasks WHERE created_at>=day),'the 100th ticket of the day';
 SELECT count(*) INTO m FROM net.requests;
 r:=pg_temp.submit('general','9000000161','cap2@example.invalid',false); l:=(r->>'id')::uuid;
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l) AND (SELECT reason='desk_limit' FROM private.website_hello_inbox WHERE lead_id=l)
   AND (SELECT count(*)=m FROM net.requests) AND (SELECT assigned_to=s FROM public.leads WHERE id=l),'the 101st is saved for Shibani without a brief';
 ASSERT (SELECT hold_at IS NULL FROM private.website_desk_policy),'a cap never holds';

 -- Every wake went to the desk's own ticket or reply worker; the older senders were never woken.
 ASSERT NOT EXISTS(SELECT FROM net.requests WHERE stage NOT IN ('website-lead','website-reply') OR token IS NULL)
   AND NOT EXISTS(SELECT FROM private.website_hello_wakes)
   AND NOT EXISTS(SELECT FROM private.website_hello_jobs WHERE state IN ('queued','sending','waiting','checking'))
   AND NOT EXISTS(SELECT FROM private.website_hello_inbox WHERE state IN ('queued','creating','verifying','waiting')),'no legacy sender path';
 ASSERT (SELECT count(*)=2 FROM private.website_hello_jobs WHERE attempted_at IS NOT NULL),'two customer messages in the whole run';

 -- After the matching stop every form only saves again.
 ASSERT private.stop_website_desk_live(run);
 SELECT count(*) INTO n FROM private.website_hello_jobs; SELECT count(*) INTO m FROM net.requests;
 r:=pg_temp.submit('general','9000000170','off@example.invalid',true); l:=(r->>'id')::uuid;
 r:=pg_temp.submit('insurance_query','9000000171','off2@example.invalid',true);
 ASSERT (SELECT assigned_to=s FROM public.leads WHERE id=l) AND (r->>'assigned_to')::uuid=y
   AND (SELECT count(*)=n FROM private.website_hello_jobs) AND (SELECT count(*)=m FROM net.requests),'off again: installed CRM owners, nothing queued';
END $test$;
SELECT 'all-enquiries desk fixture OK' AS result;
ROLLBACK;
