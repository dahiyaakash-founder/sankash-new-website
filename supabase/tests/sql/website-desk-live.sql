-- Disposable database only, with the application schema through the all-enquiries desk migration.
-- Nanci's two Contact topics; Jaya's holiday EMI route is in website-desk-tnpl.sql.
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
BEGIN
 SET LOCAL ROLE anon;
 r:=CASE _kind
  WHEN 'insurance' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'Cover for a family trip',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_insurance_flag=>true,_audience_type=>'traveler',_metadata_json=>w)
  WHEN 'onboarding' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic agency',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'Onboarding',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_audience_type=>'agent',_metadata_json=>w||'{"website_intent":"agent_onboarding"}')
  WHEN 'general' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'A question',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_audience_type=>'other',_metadata_json=>w)
  WHEN 'demo' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'A demo',_lead_source_page=>'contact',_lead_source_type=>'demo_request',_audience_type=>'agent',_metadata_json=>w)
  WHEN 'emi' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_mobile_number=>_phone,_message=>'Holiday EMI',
    _lead_source_page=>'/for-travelers',_lead_source_type=>'traveler_emi_enquiry',_emi_flag=>true,_audience_type=>'traveler',_metadata_json=>w)
  WHEN 'support' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'Help',_lead_source_page=>'contact',_lead_source_type=>'support_request',_audience_type=>'other',_metadata_json=>w)
 END;
 RESET ROLE;
 ASSERT r->>'id' IS NOT NULL AND r->>'is_duplicate' IS DISTINCT FROM 'true','saved '||_kind;
 RETURN (r->>'id')::uuid;
END $$;
CREATE FUNCTION pg_temp.take(_kind text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.take_website_desk((SELECT token FROM net.requests ORDER BY id DESC LIMIT 1),_kind,'live',NULL)
$$;
CREATE FUNCTION pg_temp.refused(_sql text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE _sql; RETURN false; EXCEPTION WHEN insufficient_privilege THEN RETURN true; END $$;
DO $test$
DECLARE
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); l uuid; first uuid; old uuid:=gen_random_uuid(); k uuid; k1 uuid; q jsonb;
 run timestamptz; again timestamptz; n integer; proof jsonb; fn text;
 off constant text:=$q$SELECT mode='off' AND inbox_mode='off' AND NOT dispatch_enabled AND pilot_hash IS NULL AND enabled_from IS NULL
   AND daily_limit=1 AND inbox_daily_limit=1 FROM private.website_hello_settings WHERE id$q$;
 ok boolean;
BEGIN
 -- Owner only: no API role can start, stop or read the new helpers; worker access is unchanged.
 FOREACH fn IN ARRAY ARRAY['private.start_website_desk_live()','private.stop_website_desk_live(timestamptz)',
   'private.website_desk_live_lead(uuid)','private.website_desk_skip(uuid)','private.website_desk_tick()',
   'private.website_desk_allowed(uuid,uuid)'] LOOP
  ASSERT NOT has_function_privilege('anon',fn,'EXECUTE') AND NOT has_function_privilege('authenticated',fn,'EXECUTE')
    AND NOT has_function_privilege('service_role',fn,'EXECUTE') AND NOT has_function_privilege('public',fn,'EXECUTE'),fn;
 END LOOP;
 FOREACH fn IN ARRAY ARRAY['public.take_website_desk(text,text,text,text)','public.website_desk_step(uuid,uuid,text,jsonb)'] LOOP
  ASSERT has_function_privilege('service_role',fn,'EXECUTE') AND NOT has_function_privilege('anon',fn,'EXECUTE')
    AND NOT has_function_privilege('authenticated',fn,'EXECUTE'),fn;
 END LOOP;
 ASSERT NOT (SELECT prosecdef FROM pg_proc WHERE oid='private.start_website_desk_live()'::regprocedure);
 ASSERT NOT (SELECT prosecdef FROM pg_proc WHERE oid='private.stop_website_desk_live(timestamptz)'::regprocedure);
 ASSERT NOT has_table_privilege('service_role','private.website_desk_policy','SELECT');

 INSERT INTO auth.users(id) VALUES(a),(b);
 -- The installed CRM owners for sources outside live.
 INSERT INTO auth.users(id) VALUES('301e2938-8952-4cf1-ba33-4c26d2f88bc6'),('078484c9-32d3-4203-a334-6ee5bee926a9') ON CONFLICT DO NOTHING;
 INSERT INTO public.profiles(user_id,full_name,status) VALUES(a,'Demo one','active'),(b,'Demo two','active') ON CONFLICT DO NOTHING;
 INSERT INTO public.user_roles(user_id,role) VALUES(a,'team_member'),(b,'team_member') ON CONFLICT DO NOTHING;
 INSERT INTO private.website_hello_owner_bindings(agent_id,staff_id,enabled_from) VALUES(630635,b,now()-interval '1 day');

 -- Activation refuses until every prerequisite holds, and changes nothing when it refuses.
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'needs both extensions';
 SET LOCAL allow_system_table_mods=on;
 INSERT INTO pg_catalog.pg_extension(oid,extname,extowner,extnamespace,extrelocatable,extversion)
   VALUES(990001,'pg_net',10,'net'::regnamespace,false,'0'),(990002,'pg_cron',10,'cron'::regnamespace,false,'0');
 RESET allow_system_table_mods;
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'needs the verified Nanci binding';
 INSERT INTO private.website_hello_owner_bindings(agent_id,staff_id,enabled_from) VALUES(630633,a,now()-interval '1 day');
 UPDATE public.profiles SET status='inactive' WHERE user_id=a;
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'needs an active owner';
 UPDATE public.profiles SET status='active' WHERE user_id=a;
 PERFORM cron.schedule('* * * * *','select private.website_desk_tick()');
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'refuses a second timer';
 DELETE FROM cron.job;
 UPDATE private.website_hello_settings SET daily_limit=3 WHERE id;
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'needs the default limits';
 UPDATE private.website_hello_settings SET daily_limit=1,pilot_hash=repeat('0',64) WHERE id;
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'refuses beside a pilot pin';
 UPDATE private.website_hello_settings SET pilot_hash=NULL WHERE id;
 EXECUTE off INTO ok; ASSERT ok AND NOT EXISTS(SELECT FROM private.website_desk_policy) AND NOT EXISTS(SELECT FROM cron.job),'refusals change nothing';

 -- A live gate without its policy queues nothing for anyone.
 UPDATE private.website_hello_settings SET mode='live',dispatch_enabled=true,enabled_from=now()-interval '1 minute' WHERE id;
 l:=pg_temp.submit('9000000010','insurance',true);
 ASSERT NOT EXISTS(SELECT FROM private.website_hello_jobs) AND NOT EXISTS(SELECT FROM net.requests),'no policy, no job';
 ASSERT public.claim_website_hello() IS NULL,'old sender finds nothing';
 UPDATE private.website_hello_settings SET mode='off',dispatch_enabled=false,enabled_from=NULL WHERE id;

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
   AND daily_limit=25 AND inbox_daily_limit=100 FROM private.website_hello_settings WHERE id),'live gates and caps';
 ASSERT (SELECT scope='live' AND starts=run AND pin IS NULL AND hold_at IS NULL AND reply_until='infinity'
   AND accept_until>now()+interval '100 years' AND timer_id IS NOT NULL FROM private.website_desk_policy),'long-lived policy';
 ASSERT (SELECT count(*)=1 AND min(schedule)='* * * * *' AND min(command)='select private.website_desk_tick()'
   AND min(jobname) IS NULL FROM cron.job),'one unnamed minute timer';
 ASSERT pg_temp.refused('SELECT private.start_website_desk_live()'),'no second activation';
 ASSERT pg_temp.refused($q$SELECT private.start_website_desk_pilot(repeat('1',64))$q$),'no pilot beside live';

 -- Shibani's kinds (website-desk-all.sql) keep their normal CRM save. With no verified Shibani
 -- binding, as here, they get no ticket, wake or message.
 FOREACH fn IN ARRAY ARRAY['general','demo','support'] LOOP
  l:=pg_temp.submit('90000000'||(20+array_position(ARRAY['general','demo','support'],fn))::text,fn,true);
  ASSERT (SELECT assigned_to IS NOT NULL AND assigned_to NOT IN (a,b) FROM public.leads WHERE id=l),'CRM owner unchanged '||fn;
  ASSERT (SELECT route='shibani' AND attempted_at IS NULL FROM private.website_hello_jobs WHERE lead_id=l)
    AND (SELECT state='review' AND reason='desk_ineligible' FROM private.website_hello_inbox WHERE lead_id=l),'unbound '||fn;
 END LOOP;
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_tasks) AND NOT EXISTS(SELECT FROM net.requests),'other routes never queue';
 ASSERT public.claim_website_hello() IS NULL AND public.claim_website_inbox() IS NULL,'older workers stay silent';

 -- Travel insurance, fresh opt-in: private ticket first, one message, reply assigned to Nanci.
 first:=pg_temp.submit('9000000030','insurance',true);
 ASSERT (SELECT assigned_to=a FROM public.leads WHERE id=first),'CRM owner';
 ASSERT (SELECT state='manual' AND reason='desk_pending' AND route='nanci' AND opted_in FROM private.website_hello_jobs WHERE lead_id=first);
 ASSERT (SELECT phase='card' AND agent=630633 AND NOT pilot AND run_at=run FROM private.website_desk_tasks WHERE lead_id=first);
 ASSERT (SELECT count(*)=1 FROM net.requests WHERE stage='website-lead'),'immediate wake';
 ASSERT public.take_website_desk((SELECT token FROM net.requests ORDER BY id DESC LIMIT 1),'card','pilot',NULL) IS NULL,'scope must match';
 q:=pg_temp.take('card'); k1:=(q->>'lease')::uuid;
 ASSERT k1 IS NOT NULL AND q->>'route'='nanci' AND q->>'agent'='630633' AND q->>'pilot'='false' AND q->>'opted'='true'
   AND q->>'onboarding'='false' AND q->'lead'->>'insurance_flag'='true','insurance task';
 ASSERT NOT public.website_desk_step(first,k1,'reserve_send'),'ticket before message';
 ASSERT public.website_desk_step(first,k1,'card','{"ticket":101,"agent":630633}');
 ASSERT public.website_desk_step(first,k1,'reserve_send') AND NOT public.website_desk_step(first,k1,'reserve_send'),'one reservation';
 ASSERT public.website_desk_step(first,k1,'accepted','{"provider":"synthetic-accept-01"}');
 ASSERT (SELECT mode='live' AND dispatch_enabled FROM private.website_hello_settings WHERE id),'live stays open after a send';
 ASSERT (SELECT phase='waiting' FROM private.website_desk_tasks WHERE lead_id=first) AND (SELECT count(*)=1 FROM net.requests WHERE stage='website-reply');
 q:=pg_temp.take('waiting'); k1:=(q->>'lease')::uuid;
 ASSERT k1 IS NOT NULL AND q->>'opted'='true' AND NOT (q?'lead') AND q->>'staffTicket'='101';
 ASSERT public.website_desk_step(first,k1,'delivered','{"kind":"delivered","meta":"wamid.FixtureOne=="}');
 ASSERT public.website_desk_step(first,k1,'waiting','{"reason":"await_reply"}'),'a silent customer just waits';

 -- Agent onboarding without opt-in: full private ticket, never a message.
 l:=pg_temp.submit('9000000031','onboarding',false);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT k IS NOT NULL AND q->>'route'='nanci' AND q->>'onboarding'='true' AND q->>'opted'='false','onboarding task';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":102,"agent":630633}');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'no consent, no message';
 ASSERT public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT phase='staff_only' AND reason='no_opt_in' FROM private.website_desk_tasks WHERE lead_id=l);

 -- Agent onboarding with a fresh opt-in may message.
 l:=pg_temp.submit('9000000032','onboarding',true);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'onboarding'='true' AND q->>'opted'='true';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":103,"agent":630633}') AND public.website_desk_step(l,k,'reserve_send');
 ASSERT public.website_desk_step(l,k,'accepted','{"provider":"synthetic-accept-02"}');

 -- Any earlier attempt, however old: ticket yes, message no, and nothing is held.
 l:=pg_temp.submit('9000000011','insurance',true);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT k IS NOT NULL AND q->>'opted'='false','prior attempt is told to stop at the ticket';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":104,"agent":630633}');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'prior attempt can never reserve';
 ASSERT public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT d.phase='staff_only' AND d.reason='prior_attempt' AND j.attempted_at IS NULL
   FROM private.website_desk_tasks d JOIN private.website_hello_jobs j USING(lead_id) WHERE lead_id=l),'real reason kept';

 -- An existing chat, a closed lead and STOP end one lead only.
 l:=pg_temp.submit('9000000033','insurance',true);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(l,k,'card','{"ticket":105,"agent":630633}');
 ASSERT public.website_desk_step(l,k,'review','{"reason":"active_chat"}');
 l:=pg_temp.submit('9000000034','insurance',true);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(l,k,'review','{"reason":"no_permission"}');
 l:=pg_temp.submit('9000000035','insurance',true);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(l,k,'card','{"ticket":106,"agent":630633}');
 INSERT INTO private.website_hello_stops(phone_hash,source) VALUES(private.website_hello_hash('9000000035'),'inbound');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'STOP';
 ASSERT public.website_desk_step(l,k,'review','{"reason":"stop_received"}');
 l:=pg_temp.submit('9000000035','insurance',true);
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l),'opted-out number gets no desk work';
 ASSERT (SELECT hold_at IS NULL FROM private.website_desk_policy),'expected endings never hold';

 -- The customer-message day cap stops messages, not tickets or replies.
 UPDATE private.website_hello_jobs SET attempted_at=now() WHERE lead_id=old; -- 3 used today
 UPDATE private.website_hello_settings SET daily_limit=3 WHERE id;
 l:=pg_temp.submit('9000000036','insurance',true);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'opted'='false' AND public.website_desk_step(l,k,'card','{"ticket":107,"agent":630633}');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send') AND public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT reason='daily_cap' FROM private.website_desk_tasks WHERE lead_id=l);
 ASSERT public.website_desk_step(first,k1,'check') IS FALSE,'released lease';
 UPDATE private.website_desk_tasks SET due=now()-interval '1 second' WHERE lead_id=first;
 PERFORM private.website_desk_tick();
 q:=pg_temp.take('waiting'); k1:=(q->>'lease')::uuid;
 ASSERT q->>'lead_id'=first::text AND public.website_desk_step(first,k1,'check'),'replies continue at the cap';
 ASSERT public.website_desk_step(first,k1,'waiting','{"reason":"await_reply"}');
 UPDATE private.website_hello_settings SET daily_limit=25 WHERE id;
 UPDATE private.website_hello_jobs SET attempted_at=now()-interval '10 days' WHERE lead_id=old;

 -- A failed customer message holds every later message; tickets and replies carry on.
 l:=pg_temp.submit('9000000037','insurance',true);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'opted'='true' AND public.website_desk_step(l,k,'card','{"ticket":108,"agent":630633}') AND public.website_desk_step(l,k,'reserve_send');
 ASSERT public.website_desk_step(l,k,'review','{"reason":"send_unconfirmed"}');
 ASSERT (SELECT hold_at IS NOT NULL AND hold_reason='send_unconfirmed' FROM private.website_desk_policy),'held';
 ASSERT (SELECT state='assigned' AND channel_id=108 FROM private.website_hello_inbox WHERE lead_id=l),'ticket survives';
 l:=pg_temp.submit('9000000038','onboarding',true);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT k IS NOT NULL AND q->>'opted'='false','intake continues, messages do not';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":109,"agent":630633}');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'held';
 ASSERT public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT reason='outbound_hold' FROM private.website_desk_tasks WHERE lead_id=l);
 UPDATE private.website_desk_tasks SET due=now()-interval '1 second' WHERE lead_id=first;
 PERFORM private.website_desk_tick();
 q:=pg_temp.take('waiting'); k1:=(q->>'lease')::uuid;
 proof:=jsonb_build_object('ticket',42,'at',clock_timestamp(),'proof','meta_quote','reason','owner_verified');
 ASSERT public.website_desk_step(first,k1,'reserve_owner',proof) AND public.website_desk_step(first,k1,'assigned',proof),'reply still reaches Nanci';
 ASSERT (SELECT j.state='assigned' AND j.agent_id=630633 AND j.channel_id=42 FROM private.website_hello_jobs j WHERE lead_id=first);
 ASSERT (SELECT hold_reason='send_unconfirmed' FROM private.website_desk_policy),'first cause is kept';

 -- The other failures that hold: a failed ticket, a failed reply assignment, a lost write.
 UPDATE private.website_desk_policy SET hold_at=NULL,hold_reason=NULL;
 l:=pg_temp.submit('9000000039','insurance',false);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(l,k,'review','{"reason":"brief_unconfirmed"}');
 ASSERT (SELECT hold_reason='brief_unconfirmed' FROM private.website_desk_policy),'failed ticket holds';
 UPDATE private.website_desk_policy SET hold_at=NULL,hold_reason=NULL;
 SELECT lead_id INTO l FROM private.website_desk_tasks WHERE staff_ticket=103;
 UPDATE private.website_desk_tasks SET due=now()-interval '1 second',nonce_until=now()-interval '1 second' WHERE lead_id=l; -- its first wake went unanswered
 PERFORM private.website_desk_tick();
 q:=pg_temp.take('waiting'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(l,k,'delivered','{"kind":"delivered","meta":"wamid.FixtureTwo=="}');
 proof:=jsonb_build_object('ticket',43,'at',clock_timestamp(),'proof','meta_quote');
 ASSERT public.website_desk_step(l,k,'reserve_owner',proof) AND public.website_desk_step(l,k,'review','{"reason":"assignment_uncertain"}');
 ASSERT (SELECT hold_reason='assignment_uncertain' FROM private.website_desk_policy),'failed assignment holds';
 UPDATE private.website_desk_policy SET hold_at=NULL,hold_reason=NULL;
 l:=pg_temp.submit('9000000040','insurance',true);
 q:=pg_temp.take('card'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(l,k,'card','{"ticket":110,"agent":630633}') AND public.website_desk_step(l,k,'reserve_send');
 UPDATE private.website_desk_tasks SET lease_until=now()-interval '1 second' WHERE lead_id=l;
 PERFORM private.website_desk_tick();
 ASSERT (SELECT phase='review' AND reason='uncertain_write' FROM private.website_desk_tasks WHERE lead_id=l);
 ASSERT (SELECT hold_reason='uncertain_write' FROM private.website_desk_policy),'lost write holds';
 ASSERT (SELECT count(*)=4 FROM private.website_hello_jobs WHERE attempted_at IS NOT NULL AND lead_id<>old),'no repeat, no extra send';

 -- The private-ticket day cap, counting today's earlier use.
 SELECT count(*) INTO n FROM private.website_desk_tasks;
 UPDATE private.website_hello_settings SET inbox_daily_limit=n WHERE id;
 l:=pg_temp.submit('9000000041','insurance',false);
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l)
   AND (SELECT reason='desk_limit' FROM private.website_hello_inbox WHERE lead_id=l),'ticket cap';
 UPDATE private.website_hello_settings SET inbox_daily_limit=100 WHERE id;

 -- Stop needs the exact activation, then restores the defaults and removes only its timer.
 l:=pg_temp.submit('9000000042','insurance',false);
 ASSERT NOT private.stop_website_desk_live(run+interval '1 microsecond') AND NOT private.stop_website_desk_live(NULL);
 ASSERT (SELECT mode='live' AND dispatch_enabled FROM private.website_hello_settings WHERE id) AND EXISTS(SELECT FROM cron.job),'wrong stop changes nothing';
 PERFORM cron.schedule('0 0 * * *','select 1');
 ASSERT private.stop_website_desk_live(run);
 EXECUTE off INTO ok; ASSERT ok,'defaults restored';
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_policy) AND (SELECT count(*)=1 AND min(command)='select 1' FROM cron.job),'own timer only';
 ASSERT (SELECT phase='review' AND reason='live_closed' AND lease IS NULL FROM private.website_desk_tasks WHERE lead_id=l),'open work closed for review';
 ASSERT NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE phase NOT IN ('review','assigned','existing','staff_only','expired'));
 ASSERT pg_temp.take('card') IS NULL AND NOT private.stop_website_desk_live(run),'stopped';
 SELECT count(*) INTO n FROM private.website_hello_jobs;
 l:=pg_temp.submit('9000000043','insurance',true);
 ASSERT (SELECT count(*)=n FROM private.website_hello_jobs) AND EXISTS(SELECT FROM public.leads WHERE id=l),'after stop the form only saves';
 PERFORM private.website_desk_tick();
 SELECT count(*) INTO n FROM net.requests;

 -- A later activation is a new one: earlier leads are not picked up again.
 again:=private.start_website_desk_live();
 ASSERT again>run AND (SELECT hold_at IS NULL FROM private.website_desk_policy);
 PERFORM private.website_desk_tick();
 ASSERT (SELECT count(*)=n FROM net.requests),'no backfill';
 ASSERT NOT private.stop_website_desk_live(run) AND private.stop_website_desk_live(again);
 EXECUTE off INTO ok; ASSERT ok;
END $test$;
SELECT 'live desk fixture OK' AS result;
ROLLBACK;
