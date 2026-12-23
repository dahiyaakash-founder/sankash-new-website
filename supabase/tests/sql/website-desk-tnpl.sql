-- Disposable database only, with the application schema through the all-enquiries desk migration
-- (sources: services/website-hello/tnpl-desk.sql, all-enquiries-desk.sql). Synthetic data only.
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
CREATE FUNCTION net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
 ASSERT body='{}'::jsonb AND headers?'x-desk-wake' AND url~'/website-(lead|reply)$';
 INSERT INTO net.requests(stage,token) VALUES(split_part(url,'/',-1),headers->>'x-desk-wake') RETURNING id INTO n;
 RETURN n;
END $$;
-- One anonymous website submission, exactly as the public form saves it.
CREATE FUNCTION pg_temp.submit(_phone text,_kind text,_opt boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb; w jsonb:=jsonb_build_object('website_whatsapp',jsonb_build_object('version','website_enquiry_v1','granted',_opt));
 trip jsonb:='{"enquiry_destination":"Maldives","enquiry_budget":"1l_2l","enquiry_budget_label":"₹1,00,000 – ₹2,00,000","enquiry_travel_month":"February"}';
BEGIN
 SET LOCAL ROLE anon;
 r:=CASE _kind
  WHEN 'emi' THEN public.upsert_lead_with_dedup(_full_name=>'Traveler Enquiry',_mobile_number=>_phone,
    _message=>'Holiday EMI enquiry: Maldives, budget ₹1,00,000 – ₹2,00,000, travel month February',_destination_type=>'Maldives',
    _lead_source_page=>'/for-travelers',_lead_source_type=>'traveler_emi_enquiry',_emi_flag=>true,_audience_type=>'traveler',_metadata_json=>w||trip)
  WHEN 'emi_elsewhere' THEN public.upsert_lead_with_dedup(_full_name=>'Traveler Enquiry',_mobile_number=>_phone,_message=>'Holiday EMI',
    _lead_source_page=>'emi-calculator',_lead_source_type=>'traveler_emi_enquiry',_emi_flag=>true,_audience_type=>'traveler',_metadata_json=>w||trip)
  WHEN 'quote' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_mobile_number=>_phone,_message=>'Review my quote',
    _lead_source_page=>'for-travelers',_lead_source_type=>'traveler_quote_unlock',_audience_type=>'traveler',_metadata_json=>w)
  WHEN 'agent_quote' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic agency',_mobile_number=>_phone,_message=>'Review a quote',
    _lead_source_page=>'for-travel-agents',_lead_source_type=>'agent_quote_review',_audience_type=>'agent',_metadata_json=>w)
  WHEN 'insurance' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'Cover for a family trip',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_insurance_flag=>true,_audience_type=>'traveler',_metadata_json=>w)
  WHEN 'onboarding' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic agency',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'Onboarding',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_audience_type=>'agent',_metadata_json=>w||'{"website_intent":"agent_onboarding"}')
  WHEN 'general' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'A question',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_audience_type=>'other',_metadata_json=>w)
  WHEN 'demo' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'A demo',_lead_source_page=>'contact',_lead_source_type=>'demo_request',_audience_type=>'agent',_metadata_json=>w)
  WHEN 'support' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'Help',_lead_source_page=>'contact',_lead_source_type=>'support_request',_audience_type=>'other',_metadata_json=>w)
 END;
 RESET ROLE;
 ASSERT r->>'id' IS NOT NULL AND r->>'is_duplicate' IS DISTINCT FROM 'true','saved '||_kind;
 RETURN (r->>'id')::uuid;
END $$;
-- Claims the one outstanding wake of exactly this lead, as the worker would.
CREATE FUNCTION pg_temp.take(_lead uuid,_kind text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.take_website_desk((SELECT r.token FROM net.requests r JOIN private.website_desk_tasks t
   ON t.nonce_hash=private.website_hello_hash(r.token) WHERE t.lead_id=_lead),_kind,'live',NULL)
$$;
-- A due reply check for one lead: the timer wakes it and the reply worker claims it.
CREATE FUNCTION pg_temp.reply(_lead uuid) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
 UPDATE private.website_desk_tasks SET due=now()-interval '1 second',nonce_until=now()-interval '1 second' WHERE lead_id=_lead;
 PERFORM private.website_desk_tick();
 RETURN (pg_temp.take(_lead,'waiting')->>'lease')::uuid;
END $$;
CREATE FUNCTION pg_temp.refused(_sql text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN false; EXCEPTION WHEN insufficient_privilege THEN RETURN true; END $$;
DO $test$
DECLARE
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); l uuid; first uuid; ins uuid; capped uuid; old uuid:=gen_random_uuid();
 k uuid; k1 uuid; q jsonb; run timestamptz; again timestamptz; n integer; m integer; proof jsonb; fn text; ok boolean;
 day timestamptz:=date_trunc('day',clock_timestamp() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
 off constant text:=$q$SELECT mode='off' AND inbox_mode='off' AND NOT dispatch_enabled AND pilot_hash IS NULL AND enabled_from IS NULL
   AND daily_limit=1 AND inbox_daily_limit=1 FROM private.website_hello_settings WHERE id$q$;
BEGIN
 -- Permissions: the new helper is owner only, and nothing that existed was opened or closed.
 FOREACH fn IN ARRAY ARRAY['private.website_desk_live_agent(uuid)','private.website_desk_live_lead(uuid)',
   'private.start_website_desk_live()','private.stop_website_desk_live(timestamptz)','private.start_website_desk_pilot(text)',
   'private.website_desk_expire(timestamptz)','private.website_desk_skip(uuid)','private.website_desk_tick()',
   'private.website_desk_allowed(uuid,uuid)','private.website_desk_route()','private.website_desk_queue()',
   'private.website_desk_wake(uuid)'] LOOP
  ASSERT NOT has_function_privilege('anon',fn,'EXECUTE') AND NOT has_function_privilege('authenticated',fn,'EXECUTE')
    AND NOT has_function_privilege('service_role',fn,'EXECUTE') AND NOT has_function_privilege('public',fn,'EXECUTE'),fn;
 END LOOP;
 FOREACH fn IN ARRAY ARRAY['public.take_website_desk(text,text,text,text)','public.website_desk_step(uuid,uuid,text,jsonb)'] LOOP
  ASSERT has_function_privilege('service_role',fn,'EXECUTE') AND NOT has_function_privilege('anon',fn,'EXECUTE')
    AND NOT has_function_privilege('authenticated',fn,'EXECUTE') AND NOT has_function_privilege('public',fn,'EXECUTE'),fn;
 END LOOP;
 ASSERT has_function_privilege('anon','public.upsert_lead_with_dedup(text,text,text,text,text,public.audience_type,text,public.lead_source_type,text,text,numeric,text,text,text,boolean,boolean,boolean,text,jsonb)','EXECUTE'),'the public form can still save';
 ASSERT NOT (SELECT prosecdef FROM pg_proc WHERE oid='private.start_website_desk_live()'::regprocedure);
 ASSERT NOT (SELECT prosecdef FROM pg_proc WHERE oid='private.website_desk_live_agent(uuid)'::regprocedure);
 ASSERT NOT has_table_privilege('service_role','private.website_desk_policy','SELECT')
   AND NOT has_table_privilege('service_role','private.website_desk_tasks','SELECT')
   AND NOT has_table_privilege('service_role','private.website_hello_owner_bindings','SELECT');
 -- Installing changed no setting and created no record, schedule or binding.
 EXECUTE off INTO ok;
 ASSERT ok AND NOT EXISTS(SELECT FROM private.website_desk_tasks) AND NOT EXISTS(SELECT FROM private.website_hello_owner_bindings)
   AND NOT EXISTS(SELECT FROM cron.job) AND NOT EXISTS(SELECT FROM public.leads),'installed inert';

 INSERT INTO auth.users(id) VALUES(a),(b);
 -- The installed CRM owners for sources outside live.
 INSERT INTO auth.users(id) VALUES('301e2938-8952-4cf1-ba33-4c26d2f88bc6'),('078484c9-32d3-4203-a334-6ee5bee926a9') ON CONFLICT DO NOTHING;
 INSERT INTO public.profiles(user_id,full_name,status) VALUES(a,'Demo one','active'),(b,'Demo two','active') ON CONFLICT DO NOTHING;
 INSERT INTO public.user_roles(user_id,role) VALUES(a,'team_member'),(b,'team_member') ON CONFLICT DO NOTHING;
 SET LOCAL allow_system_table_mods=on;
 INSERT INTO pg_catalog.pg_extension(oid,extname,extowner,extnamespace,extrelocatable,extversion)
   VALUES(990001,'pg_net',10,'net'::regnamespace,false,'0'),(990002,'pg_cron',10,'cron'::regnamespace,false,'0');
 RESET allow_system_table_mods;

 -- Activation now needs both verified owners. A refusal changes nothing.
 INSERT INTO private.website_hello_owner_bindings(agent_id,staff_id,enabled_from) VALUES(630633,a,now()-interval '1 day');
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'needs the verified Jaya binding';
 INSERT INTO private.website_hello_owner_bindings(agent_id,staff_id,enabled_from) VALUES(630635,b,now()+interval '1 day');
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'a binding that has not started does not count';
 UPDATE private.website_hello_owner_bindings SET enabled_from=now()-interval '1 day' WHERE agent_id=630635;
 UPDATE public.profiles SET status='inactive' WHERE user_id=b;
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'needs Jaya active';
 UPDATE public.profiles SET status='active' WHERE user_id=b;
 DELETE FROM public.user_roles WHERE user_id=b;
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'needs Jaya in Ops';
 INSERT INTO public.user_roles(user_id,role) VALUES(b,'team_member');
 UPDATE public.profiles SET status='inactive' WHERE user_id=a;
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'still needs Nanci';
 UPDATE public.profiles SET status='active' WHERE user_id=a;
 EXECUTE off INTO ok; ASSERT ok AND NOT EXISTS(SELECT FROM private.website_desk_policy) AND NOT EXISTS(SELECT FROM cron.job),'refusals change nothing';

 -- With every gate off the holiday EMI form only saves, to its installed CRM owner.
 l:=pg_temp.submit('9000000049','emi',true);
 ASSERT (SELECT assigned_to IS NOT NULL AND assigned_to NOT IN (a,b) FROM public.leads WHERE id=l)
   AND NOT EXISTS(SELECT FROM private.website_hello_jobs) AND NOT EXISTS(SELECT FROM net.requests),'off: save only';

 -- An earlier attempt to one number, ten days old and from before this activation.
 INSERT INTO public.leads(id,full_name,mobile_number,lead_source_page,lead_source_type,created_at)
   VALUES(old,'Earlier visitor','9000000011','contact','contact_form',now()-interval '10 days');
 INSERT INTO private.website_hello_jobs(lead_id,reference,created_at,phone_hash,opted_in,route,state,reason,attempted_at)
   VALUES(old,'SK-0123456789AB',now()-interval '10 days',private.website_hello_hash('9000000011'),true,'nanci','review','provider_error',now()-interval '10 days');
 INSERT INTO private.website_hello_inbox(lead_id,state,reason) VALUES(old,'held','whatsapp_only') ON CONFLICT DO NOTHING;

 run:=private.start_website_desk_live();
 -- now() is frozen inside this one transaction, so move the activation an hour back, as if
 -- it had been committed earlier. In production start and submissions are separate transactions.
 run:=run-interval '1 hour';
 UPDATE private.website_desk_policy SET starts=run;
 UPDATE private.website_hello_settings SET enabled_from=run WHERE id;
 ASSERT (SELECT mode='live' AND inbox_mode='off' AND dispatch_enabled AND pilot_hash IS NULL AND enabled_from=run
   AND daily_limit=25 AND inbox_daily_limit=100 FROM private.website_hello_settings WHERE id),'live gates and the raised caps';
 ASSERT (SELECT scope='live' AND starts=run AND pin IS NULL AND hold_at IS NULL AND timer_id IS NOT NULL FROM private.website_desk_policy);
 ASSERT (SELECT count(*)=1 AND min(schedule)='* * * * *' AND min(command)='select private.website_desk_tick()'
   AND min(jobname) IS NULL FROM cron.job),'one unnamed minute timer';
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'no second activation';
 ASSERT pg_temp.refused($q$SELECT private.start_website_desk_pilot(repeat('1',64))$q$),'no pilot beside live';
 ASSERT NOT EXISTS(SELECT FROM private.website_hello_jobs WHERE lead_id<>old) AND NOT EXISTS(SELECT FROM private.website_desk_tasks)
   AND NOT EXISTS(SELECT FROM net.requests),'starting sends nothing and picks up no earlier lead';

 -- TNPL with opt-in: Jaya's CRM lead, her private ticket first, then exactly one acknowledgement.
 first:=pg_temp.submit('9000000050','emi',true);
 ASSERT (SELECT assigned_to=b FROM public.leads WHERE id=first),'CRM owner is Jaya';
 ASSERT (SELECT state='manual' AND reason='desk_pending' AND route='jaya' AND opted_in AND attempted_at IS NULL
   FROM private.website_hello_jobs WHERE lead_id=first);
 ASSERT (SELECT phase='card' AND agent=630635 AND NOT pilot AND run_at=run FROM private.website_desk_tasks WHERE lead_id=first);
 ASSERT (SELECT count(*)=1 FROM net.requests) AND (SELECT stage='website-lead' FROM net.requests),'one immediate ticket wake';
 ASSERT public.claim_website_hello() IS NULL AND public.claim_website_inbox() IS NULL,'older workers stay silent';
 q:=pg_temp.take(first,'card'); k1:=(q->>'lease')::uuid;
 ASSERT k1 IS NOT NULL AND q->>'route'='jaya' AND q->>'agent'='630635' AND q->>'pilot'='false' AND q->>'opted'='true'
   AND q->>'onboarding'='false' AND q->>'phone'='9000000050' AND q->>'destination'='Maldives','TNPL task';
 ASSERT q->'lead'->>'lead_source_type'='traveler_emi_enquiry' AND q->'lead'->>'lead_source_page'='/for-travelers'
   AND q->'lead'->>'emi_flag'='true' AND q->'lead'->'metadata_json'->>'enquiry_travel_month'='February'
   AND q->'lead'->'metadata_json'->>'enquiry_budget_label'='₹1,00,000 – ₹2,00,000'
   AND q->'lead'->'metadata_json'->'website_whatsapp'='{"version":"website_enquiry_v1","granted":true}','the full TNPL brief fields';
 ASSERT pg_temp.take(first,'card') IS NULL,'no replay of a wake';
 ASSERT NOT public.website_desk_step(first,k1,'reserve_send'),'private brief before any template';
 ASSERT NOT public.website_desk_step(first,k1,'card','{"ticket":201,"agent":630633}'),'only Jaya can hold this ticket';
 ASSERT public.website_desk_step(first,k1,'card','{"ticket":201,"agent":630635}');
 ASSERT (SELECT state='assigned' AND agent_id=630635 AND channel_id=201 AND reason='brief_verified' FROM private.website_hello_inbox WHERE lead_id=first);
 ASSERT (SELECT attempted_at IS NULL FROM private.website_hello_jobs WHERE lead_id=first),'nothing sent yet';
 ASSERT public.website_desk_step(first,k1,'reserve_send') AND NOT public.website_desk_step(first,k1,'reserve_send'),'one reservation';
 ASSERT public.website_desk_step(first,k1,'accepted','{"provider":"synthetic-accept-11"}');
 ASSERT NOT public.website_desk_step(first,k1,'accepted','{"provider":"synthetic-accept-11"}');
 ASSERT (SELECT mode='live' AND dispatch_enabled FROM private.website_hello_settings WHERE id);
 q:=pg_temp.take(first,'waiting'); k1:=(q->>'lease')::uuid;
 ASSERT k1 IS NOT NULL AND q->>'route'='jaya' AND q->>'agent'='630635' AND NOT (q?'lead') AND q->>'staffTicket'='201';
 ASSERT public.website_desk_step(first,k1,'delivered','{"kind":"delivered","meta":"wamid.FixtureTnpl=="}');
 ASSERT public.website_desk_step(first,k1,'waiting','{"reason":"await_reply"}'),'a silent customer just waits';
 ASSERT (SELECT state='assigned' AND agent_id=630635 FROM private.website_hello_inbox WHERE lead_id=first)
   AND (SELECT assigned_to=b FROM public.leads WHERE id=first),'silence leaves Jaya with her lead';

 -- An hour later the customer replies: the same WhatsApp ticket goes to Jaya, with no second send.
 UPDATE private.website_hello_jobs SET accepted_at=now()-interval '1 hour',attempted_at=now()-interval '1 hour' WHERE lead_id=first;
 k1:=pg_temp.reply(first);
 ASSERT k1 IS NOT NULL AND NOT public.website_desk_step(first,k1,'reserve_send'),'a reply check can never send';
 proof:=jsonb_build_object('ticket',77,'at',clock_timestamp(),'proof','new_inbound_text','reason','owner_verified');
 ASSERT NOT public.website_desk_step(first,k1,'reserve_owner',proof||'{"ticket":201}'::jsonb),'never the private ticket';
 ASSERT public.website_desk_step(first,k1,'reserve_owner',proof) AND NOT public.website_desk_step(first,k1,'reserve_owner',proof),'single assignment';
 ASSERT NOT public.website_desk_step(first,k1,'assigned',proof||'{"ticket":78}'::jsonb),'same ticket only';
 ASSERT public.website_desk_step(first,k1,'assigned',proof);
 ASSERT (SELECT j.state='assigned' AND j.agent_id=630635 AND j.channel_id=77 AND j.replied_at IS NOT NULL AND d.phase='assigned'
   AND d.staff_ticket=201 AND d.wa_ticket=77 FROM private.website_hello_jobs j JOIN private.website_desk_tasks d USING(lead_id) WHERE lead_id=first);
 ASSERT (SELECT count(*)=1 FROM private.website_hello_jobs WHERE attempted_at IS NOT NULL AND lead_id<>old)
   AND (SELECT count(*)=1 FROM private.website_hello_jobs WHERE provider_id IS NOT NULL),'exactly one message';

 -- TNPL without opt-in: the same full private ticket for Jaya and never a customer message.
 l:=pg_temp.submit('9000000051','emi',false);
 ASSERT (SELECT assigned_to=b FROM public.leads WHERE id=l);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT k IS NOT NULL AND q->>'route'='jaya' AND q->>'agent'='630635' AND q->>'opted'='false'
   AND q->'lead'->'metadata_json'->>'enquiry_destination'='Maldives','no opt-in still gets the brief';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":202,"agent":630635}');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'no consent, no message';
 ASSERT public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT d.phase='staff_only' AND d.reason='no_opt_in' AND j.attempted_at IS NULL AND j.provider_id IS NULL
   FROM private.website_desk_tasks d JOIN private.website_hello_jobs j USING(lead_id) WHERE lead_id=l);
 ASSERT (SELECT state='assigned' AND agent_id=630635 AND channel_id=202 FROM private.website_hello_inbox WHERE lead_id=l),'ticket retained';

 -- Nanci's two Contact topics are unchanged, and the two owners cannot take each other's work.
 ins:=pg_temp.submit('9000000052','insurance',true);
 ASSERT (SELECT assigned_to=a FROM public.leads WHERE id=ins);
 q:=pg_temp.take(ins,'card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'route'='nanci' AND q->>'agent'='630633' AND q->>'opted'='true' AND q->>'onboarding'='false';
 ASSERT NOT public.website_desk_step(ins,k,'card','{"ticket":203,"agent":630635}'),'Jaya cannot hold Nanci''s ticket';
 ASSERT public.website_desk_step(ins,k,'card','{"ticket":203,"agent":630633}') AND public.website_desk_step(ins,k,'reserve_send');
 ASSERT public.website_desk_step(ins,k,'accepted','{"provider":"synthetic-accept-12"}');
 l:=pg_temp.submit('9000000053','onboarding',false);
 ASSERT (SELECT assigned_to=a FROM public.leads WHERE id=l);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'route'='nanci' AND q->>'agent'='630633' AND q->>'onboarding'='true' AND q->>'opted'='false';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":204,"agent":630633}') AND NOT public.website_desk_step(l,k,'reserve_send');
 ASSERT public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');

 -- Shibani's kinds (website-desk-all.sql) keep their CRM owner and, with no verified Shibani binding
 -- as here, get no ticket, wake or message. The EMI source from any other page gets no job at all.
 SELECT count(*) INTO n FROM net.requests; SELECT count(*) INTO m FROM private.website_hello_jobs;
 FOREACH fn IN ARRAY ARRAY['general','demo','support','quote','agent_quote','emi_elsewhere'] LOOP
  l:=pg_temp.submit('90000000'||(70+array_position(ARRAY['general','demo','support','quote','agent_quote','emi_elsewhere'],fn))::text,fn,true);
  ASSERT (SELECT assigned_to IS NOT NULL AND assigned_to NOT IN (a,b) FROM public.leads WHERE id=l),'CRM owner unchanged '||fn;
  ASSERT (fn='emi_elsewhere')=NOT EXISTS(SELECT FROM private.website_hello_jobs WHERE lead_id=l)
    AND NOT EXISTS(SELECT FROM private.website_hello_jobs WHERE lead_id=l AND (route<>'shibani' OR attempted_at IS NOT NULL))
    AND NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l),'unbound '||fn;
 END LOOP;
 ASSERT (SELECT count(*)=n FROM net.requests) AND (SELECT count(*)=m+5 FROM private.website_hello_jobs)
   AND (SELECT count(*)=4 FROM private.website_desk_tasks),'other sources never queue';
 ASSERT public.claim_website_hello() IS NULL AND public.claim_website_inbox() IS NULL;

 -- Any earlier attempt, however old: Jaya's ticket yes, message no, and nothing is held.
 l:=pg_temp.submit('9000000011','emi',true);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT k IS NOT NULL AND q->>'route'='jaya' AND q->>'opted'='false','prior attempt is told to stop at the ticket';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":205,"agent":630635}');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'prior attempt can never reserve';
 ASSERT public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT d.phase='staff_only' AND d.reason='prior_attempt' AND j.attempted_at IS NULL
   FROM private.website_desk_tasks d JOIN private.website_hello_jobs j USING(lead_id) WHERE lead_id=l);

 -- STOP between the brief and the template ends that lead; a stopped number gets no desk work.
 l:=pg_temp.submit('9000000054','emi',true);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(l,k,'card','{"ticket":206,"agent":630635}');
 INSERT INTO private.website_hello_stops(phone_hash,source) VALUES(private.website_hello_hash('9000000054'),'inbound');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'STOP';
 ASSERT public.website_desk_step(l,k,'review','{"reason":"stop_received"}');
 l:=pg_temp.submit('9000000054','emi',true);
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l) AND (SELECT assigned_to=b FROM public.leads WHERE id=l),'saved for Jaya, no desk work';
 ASSERT (SELECT hold_at IS NULL FROM private.website_desk_policy),'expected endings never hold';

 -- Jaya's binding stops being valid: fail closed. No other RM, no ticket, no message. Nanci carries on.
 UPDATE public.profiles SET status='inactive' WHERE user_id=b;
 SELECT count(*) INTO n FROM net.requests;
 l:=pg_temp.submit('9000000055','emi',true);
 ASSERT (SELECT assigned_to IS NULL FROM public.leads WHERE id=l),'unassigned, never a fallback RM';
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l) AND (SELECT count(*)=n FROM net.requests)
   AND (SELECT state='review' AND reason='desk_ineligible' FROM private.website_hello_inbox WHERE lead_id=l),'no ticket without the binding';
 ASSERT public.claim_website_hello() IS NULL AND public.claim_website_inbox() IS NULL;
 l:=pg_temp.submit('9000000056','insurance',false);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT (SELECT assigned_to=a FROM public.leads WHERE id=l) AND public.website_desk_step(l,k,'card','{"ticket":207,"agent":630633}')
   AND public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}'),'Nanci unaffected';
 UPDATE public.profiles SET status='active' WHERE user_id=b;
 -- A lead moved to another owner after intake loses its desk work at the next check.
 l:=pg_temp.submit('9000000064','emi',true);
 UPDATE public.leads SET assigned_to=a WHERE id=l;
 ASSERT pg_temp.take(l,'card') IS NULL,'owner must still be Jaya';
 ASSERT (SELECT phase='review' AND reason='ineligible' FROM private.website_desk_tasks WHERE lead_id=l);
 ASSERT (SELECT hold_at IS NULL FROM private.website_desk_policy);

 -- A failed acknowledgement on Jaya's route holds every later message; tickets and replies carry on.
 l:=pg_temp.submit('9000000057','emi',true);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'opted'='true' AND public.website_desk_step(l,k,'card','{"ticket":208,"agent":630635}') AND public.website_desk_step(l,k,'reserve_send');
 ASSERT public.website_desk_step(l,k,'review','{"reason":"send_unconfirmed"}');
 ASSERT (SELECT hold_at IS NOT NULL AND hold_reason='send_unconfirmed' FROM private.website_desk_policy),'held';
 ASSERT (SELECT state='assigned' AND channel_id=208 AND agent_id=630635 FROM private.website_hello_inbox WHERE lead_id=l),'ticket survives';
 ASSERT pg_temp.take(l,'card') IS NULL,'never replayed';
 l:=pg_temp.submit('9000000058','emi',true);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT k IS NOT NULL AND q->>'opted'='false','intake continues, messages do not';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":209,"agent":630635}') AND NOT public.website_desk_step(l,k,'reserve_send');
 ASSERT public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT reason='outbound_hold' FROM private.website_desk_tasks WHERE lead_id=l);
 l:=pg_temp.submit('9000000059','insurance',true);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'opted'='false' AND public.website_desk_step(l,k,'card','{"ticket":210,"agent":630633}')
   AND NOT public.website_desk_step(l,k,'reserve_send') AND public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT reason='outbound_hold' FROM private.website_desk_tasks WHERE lead_id=l),'the hold covers both owners';
 k:=pg_temp.reply(ins);
 ASSERT public.website_desk_step(ins,k,'delivered','{"kind":"read","meta":"wamid.FixtureNanci=="}');
 proof:=jsonb_build_object('ticket',78,'at',clock_timestamp(),'proof','meta_quote','reason','owner_verified');
 ASSERT public.website_desk_step(ins,k,'reserve_owner',proof) AND public.website_desk_step(ins,k,'assigned',proof),'a reply still reaches Nanci during a hold';
 ASSERT (SELECT state='assigned' AND agent_id=630633 AND channel_id=78 FROM private.website_hello_jobs WHERE lead_id=ins);
 ASSERT (SELECT hold_reason='send_unconfirmed' FROM private.website_desk_policy),'first cause is kept';
 UPDATE private.website_desk_policy SET hold_at=NULL,hold_reason=NULL; -- fixture only; in production stop and start

 -- Filler history for the caps: 100 rows that are no one's lead, made without any desk trigger.
 SET LOCAL session_replication_role=replica;
 INSERT INTO public.leads(id,full_name,created_at)
   SELECT ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'Synthetic filler',now()-interval '2 hours' FROM generate_series(1,100) i;
 INSERT INTO private.website_hello_jobs(lead_id,reference,opted_in,route,state,reason)
   SELECT ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'SK-F'||lpad(upper(to_hex(i)),11,'0'),false,'shibani','review','fixture' FROM generate_series(1,100) i;
 RESET session_replication_role;

 -- 25 customer acknowledgements per IST day, counting what was already used today.
 SELECT count(*) INTO m FROM private.website_hello_jobs WHERE attempted_at>=day;
 ASSERT m BETWEEN 1 AND 23;
 SET LOCAL session_replication_role=replica;
 UPDATE private.website_hello_jobs SET attempted_at=clock_timestamp() WHERE reference IN
   (SELECT 'SK-F'||lpad(upper(to_hex(i)),11,'0') FROM generate_series(1,24-m) i);
 RESET session_replication_role;
 ASSERT (SELECT count(*)=24 FROM private.website_hello_jobs WHERE attempted_at>=day);
 capped:=pg_temp.submit('9000000060','emi',true);
 q:=pg_temp.take(capped,'card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'opted'='true' AND public.website_desk_step(capped,k,'card','{"ticket":211,"agent":630635}')
   AND public.website_desk_step(capped,k,'reserve_send'),'the 25th message of the day is allowed';
 ASSERT public.website_desk_step(capped,k,'accepted','{"provider":"synthetic-accept-13"}');
 l:=pg_temp.submit('9000000061','emi',true);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'opted'='false' AND public.website_desk_step(l,k,'card','{"ticket":212,"agent":630635}')
   AND NOT public.website_desk_step(l,k,'reserve_send') AND public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}'),'the 26th is not';
 ASSERT (SELECT reason='daily_cap' FROM private.website_desk_tasks WHERE lead_id=l)
   AND (SELECT count(*)=25 FROM private.website_hello_jobs WHERE attempted_at>=day),'cap of 25 holds';
 ASSERT (SELECT state='assigned' AND channel_id=212 AND agent_id=630635 FROM private.website_hello_inbox WHERE lead_id=l),'the cap never costs Jaya the ticket';
 -- A reply to a message already sent is still assigned to Jaya at the cap.
 k:=pg_temp.reply(capped);
 ASSERT public.website_desk_step(capped,k,'delivered','{"kind":"delivered","meta":"wamid.FixtureCap=="}');
 proof:=jsonb_build_object('ticket',79,'at',clock_timestamp(),'proof','template_quote_time','reason','owner_verified');
 ASSERT public.website_desk_step(capped,k,'reserve_owner',proof) AND public.website_desk_step(capped,k,'assigned',proof);
 ASSERT (SELECT state='assigned' AND agent_id=630635 AND channel_id=79 FROM private.website_hello_jobs WHERE lead_id=capped);
 ASSERT (SELECT hold_at IS NULL FROM private.website_desk_policy),'a cap never holds';

 -- 100 private tickets per IST day, counting what was already used today.
 SELECT count(*) INTO n FROM private.website_desk_tasks WHERE created_at>=day;
 ASSERT n BETWEEN 1 AND 98;
 INSERT INTO private.website_desk_tasks(lead_id,run_at,pilot,agent,phase,reason)
   SELECT ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,run,false,630635,'expired','fixture' FROM generate_series(1,99-n) i;
 l:=pg_temp.submit('9000000062','emi',false);
 ASSERT (SELECT phase='card' AND agent=630635 FROM private.website_desk_tasks WHERE lead_id=l)
   AND (SELECT count(*)=100 FROM private.website_desk_tasks WHERE created_at>=day),'the 100th ticket of the day is allowed';
 SELECT count(*) INTO m FROM net.requests;
 first:=pg_temp.submit('9000000063','emi',true);
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=first)
   AND (SELECT reason='desk_limit' FROM private.website_hello_inbox WHERE lead_id=first)
   AND (SELECT count(*)=m FROM net.requests) AND (SELECT assigned_to=b FROM public.leads WHERE id=first),'the 101st is saved for Jaya without a ticket or message';
 ASSERT public.claim_website_hello() IS NULL AND public.claim_website_inbox() IS NULL;

 -- Stop needs the exact activation, restores the defaults and removes only its own timer.
 ASSERT NOT private.stop_website_desk_live(run+interval '1 microsecond') AND NOT private.stop_website_desk_live(NULL);
 ASSERT (SELECT mode='live' AND dispatch_enabled AND daily_limit=25 AND inbox_daily_limit=100 FROM private.website_hello_settings WHERE id)
   AND EXISTS(SELECT FROM cron.job),'wrong stop changes nothing';
 PERFORM cron.schedule('0 0 * * *','select 1');
 ASSERT private.stop_website_desk_live(run);
 EXECUTE off INTO ok; ASSERT ok,'defaults restored';
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_policy) AND (SELECT count(*)=1 AND min(command)='select 1' FROM cron.job),'own timer only';
 ASSERT (SELECT phase='review' AND reason='live_closed' AND lease IS NULL FROM private.website_desk_tasks WHERE lead_id=l),'open work closed for review';
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE phase NOT IN ('review','assigned','existing','staff_only','expired'));
 ASSERT (SELECT count(*)=3 FROM private.website_desk_tasks WHERE phase='assigned')
   AND (SELECT count(*)=7 FROM private.website_desk_tasks WHERE phase='staff_only'),'finished history is kept';
 ASSERT pg_temp.take(l,'card') IS NULL AND NOT private.stop_website_desk_live(run),'stopped';
 SELECT count(*) INTO n FROM private.website_hello_jobs; SELECT count(*) INTO m FROM net.requests;
 l:=pg_temp.submit('9000000065','emi',true);
 ASSERT (SELECT assigned_to IS NOT NULL AND assigned_to NOT IN (a,b) FROM public.leads WHERE id=l)
   AND (SELECT count(*)=n FROM private.website_hello_jobs),'after stop the EMI form only saves, with its installed CRM owner';
 PERFORM private.website_desk_tick();
 ASSERT (SELECT count(*)=m FROM net.requests);

 -- A later activation is a new one with the same caps: earlier leads are not picked up again.
 again:=private.start_website_desk_live();
 ASSERT again>run AND (SELECT hold_at IS NULL FROM private.website_desk_policy)
   AND (SELECT daily_limit=25 AND inbox_daily_limit=100 FROM private.website_hello_settings WHERE id);
 PERFORM private.website_desk_tick();
 ASSERT (SELECT count(*)=m FROM net.requests),'no backfill';
 ASSERT NOT private.stop_website_desk_live(run) AND private.stop_website_desk_live(again);
 EXECUTE off INTO ok; ASSERT ok;
END $test$;
SELECT 'TNPL desk fixture OK' AS result;
ROLLBACK;
