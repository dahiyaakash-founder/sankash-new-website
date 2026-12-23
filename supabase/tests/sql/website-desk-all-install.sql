-- Disposable database only, with the application schema through the TNPL desk migration, that is
-- BEFORE the all-enquiries desk. Run with psql from the repository root: this file itself applies
-- services/website-hello/all-enquiries-desk.sql in the middle of a running live activation, checks
-- that nothing running was touched, and rolls everything back. Synthetic data only.
-- No network possible: pg_net and pg_cron are local stand-ins.
\set ON_ERROR_STOP 1
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT FROM private.website_hello_jobs) OR EXISTS(SELECT FROM private.website_desk_policy)
   OR to_regnamespace('net') IS NOT NULL OR EXISTS(SELECT FROM pg_extension WHERE extname IN ('pg_net','pg_cron'))
   OR NOT private.website_hello_access_idle(clock_timestamp()) OR to_regprocedure('private.website_desk_live_send(uuid)') IS NOT NULL
   THEN RAISE EXCEPTION 'refusing a nonempty, network-enabled or already changed fixture'; END IF;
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
 INSERT INTO net.requests(stage,token) VALUES(split_part(url,'/',-1),headers->>'x-desk-wake') RETURNING id INTO n;
 RETURN n;
END $$;
CREATE FUNCTION pg_temp.submit(_kind text,_phone text,_opt boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb; w jsonb:=jsonb_build_object('website_whatsapp',jsonb_build_object('version','website_enquiry_v1','granted',_opt));
BEGIN
 SET LOCAL ROLE anon;
 r:=CASE _kind
  WHEN 'general' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'A question',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_audience_type=>'other',_metadata_json=>w)
  WHEN 'insurance' THEN public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>_phone||'@example.invalid',_mobile_number=>_phone,
    _message=>'Cover for a family trip',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_insurance_flag=>true,_audience_type=>'traveler',_metadata_json=>w)
  WHEN 'emi' THEN public.upsert_lead_with_dedup(_full_name=>'Traveler Enquiry',_mobile_number=>_phone,_message=>'Holiday EMI enquiry',
    _destination_type=>'Maldives',_lead_source_page=>'/for-travelers',_lead_source_type=>'traveler_emi_enquiry',_emi_flag=>true,_audience_type=>'traveler',
    _metadata_json=>w||'{"enquiry_destination":"Maldives"}')
 END;
 RESET ROLE;
 ASSERT r->>'id' IS NOT NULL,'saved '||_kind;
 RETURN (r->>'id')::uuid;
END $$;
CREATE FUNCTION pg_temp.take(_lead uuid,_kind text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.take_website_desk((SELECT r.token FROM net.requests r JOIN private.website_desk_tasks t
   ON t.nonce_hash=private.website_hello_hash(r.token) WHERE t.lead_id=_lead),_kind,'live',NULL)
$$;
-- Everything a running activation consists of, as one comparable value.
CREATE FUNCTION pg_temp.running() RETURNS text LANGUAGE sql AS $$
 SELECT md5(concat_ws('|',
   (SELECT string_agg(x::text,';') FROM private.website_hello_settings x),
   (SELECT string_agg(x::text,';') FROM private.website_desk_policy x),
   (SELECT string_agg(x::text,';' ORDER BY jobid) FROM cron.job x),
   (SELECT string_agg(x::text,';' ORDER BY lead_id) FROM private.website_desk_tasks x),
   (SELECT string_agg(x::text,';' ORDER BY lead_id) FROM private.website_hello_jobs x),
   (SELECT string_agg(x::text,';' ORDER BY lead_id) FROM private.website_hello_inbox x),
   (SELECT string_agg(x::text,';' ORDER BY id) FROM public.leads x),
   (SELECT string_agg(x::text,';' ORDER BY agent_id) FROM private.website_hello_owner_bindings x WHERE agent_id<>630640),
   (SELECT string_agg(x::text,';' ORDER BY id) FROM net.requests x),
   (SELECT string_agg(x::text,';' ORDER BY user_id,role) FROM public.user_roles x),
   (SELECT string_agg(x::text,';' ORDER BY phone_hash) FROM private.website_hello_stops x)))
$$;
CREATE TEMP TABLE fixture(a uuid,b uuid,c uuid,run timestamptz,ins uuid,emi uuid,gen uuid,before text);
DO $setup$
DECLARE a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 s constant uuid:='301e2938-8952-4cf1-ba33-4c26d2f88bc6';
 run timestamptz; ins uuid; emi uuid; gen uuid; k uuid; q jsonb;
BEGIN
 INSERT INTO auth.users(id) VALUES(a),(b),(c),(s),('078484c9-32d3-4203-a334-6ee5bee926a9');
 INSERT INTO public.profiles(user_id,full_name,status) VALUES(a,'Demo one','active'),(b,'Demo two','active'),(c,'Demo three','active'),
   (s,'Shibani Demo','active') ON CONFLICT DO NOTHING;
 INSERT INTO public.user_roles(user_id,role) VALUES(a,'team_member'),(b,'team_member'),(c,'team_member'),(s,'team_member') ON CONFLICT DO NOTHING;
 INSERT INTO private.website_hello_owner_bindings(agent_id,staff_id,enabled_from)
   VALUES(630633,a,now()-interval '1 day'),(630635,b,now()-interval '1 day');
 SET LOCAL allow_system_table_mods=on;
 INSERT INTO pg_catalog.pg_extension(oid,extname,extowner,extnamespace,extrelocatable,extversion)
   VALUES(990001,'pg_net',10,'net'::regnamespace,false,'0'),(990002,'pg_cron',10,'cron'::regnamespace,false,'0');
 RESET allow_system_table_mods;
 run:=private.start_website_desk_live()-interval '1 hour';
 UPDATE private.website_desk_policy SET starts=run;
 UPDATE private.website_hello_settings SET enabled_from=run WHERE id;
 -- Work in flight when the change arrives: one accepted message waiting for a reply, one ticket not
 -- yet claimed, and a general enquiry that today's rules save without any job.
 ins:=pg_temp.submit('insurance','9000000201',true);
 q:=pg_temp.take(ins,'card'); k:=(q->>'lease')::uuid;
 ASSERT public.website_desk_step(ins,k,'card','{"ticket":501,"agent":630633}') AND public.website_desk_step(ins,k,'reserve_send')
   AND public.website_desk_step(ins,k,'accepted','{"provider":"synthetic-accept-81"}');
 emi:=pg_temp.submit('emi','9000000202',false);
 gen:=pg_temp.submit('general','9000000203',true);
 ASSERT NOT EXISTS(SELECT FROM private.website_hello_jobs WHERE lead_id=gen) AND (SELECT assigned_to=s FROM public.leads WHERE id=gen),'before: saved only';
 INSERT INTO fixture VALUES(a,b,c,run,ins,emi,gen,pg_temp.running());
END $setup$;

-- Fail closed: an unverifiable Shibani account, a conflicting binding or an unexpected desk state
-- stops the whole change and leaves everything exactly as it was.
CREATE FUNCTION pg_temp.untouched(_case text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 ASSERT to_regprocedure('private.website_desk_live_send(uuid)') IS NULL
   AND NOT EXISTS(SELECT FROM private.website_hello_owner_bindings WHERE agent_id=630640 AND staff_id='301e2938-8952-4cf1-ba33-4c26d2f88bc6')
   AND (SELECT pg_get_functiondef('private.website_desk_route()'::regprocedure) NOT LIKE '%630640%'),'refused: '||_case;
END $$;
SAVEPOINT refuse;
UPDATE public.profiles SET status='inactive' WHERE user_id='301e2938-8952-4cf1-ba33-4c26d2f88bc6';
\set ON_ERROR_STOP 0
\o /dev/null
\i services/website-hello/all-enquiries-desk.sql
\set ON_ERROR_STOP 1
ROLLBACK TO refuse;
SELECT pg_temp.untouched('inactive account');
DELETE FROM public.user_roles WHERE user_id='301e2938-8952-4cf1-ba33-4c26d2f88bc6';
\set ON_ERROR_STOP 0
\i services/website-hello/all-enquiries-desk.sql
\set ON_ERROR_STOP 1
ROLLBACK TO refuse;
SELECT pg_temp.untouched('not an Ops member');
UPDATE public.profiles SET full_name='Someone Else' WHERE user_id='301e2938-8952-4cf1-ba33-4c26d2f88bc6';
\set ON_ERROR_STOP 0
\i services/website-hello/all-enquiries-desk.sql
\set ON_ERROR_STOP 1
ROLLBACK TO refuse;
SELECT pg_temp.untouched('a different person');
INSERT INTO private.website_hello_owner_bindings(agent_id,staff_id) SELECT 630640,c FROM fixture;
\set ON_ERROR_STOP 0
\i services/website-hello/all-enquiries-desk.sql
\set ON_ERROR_STOP 1
ROLLBACK TO refuse;
SELECT pg_temp.untouched('630640 already bound to someone else');
INSERT INTO private.website_hello_owner_bindings(agent_id,staff_id) VALUES(631180,'301e2938-8952-4cf1-ba33-4c26d2f88bc6');
\set ON_ERROR_STOP 0
\i services/website-hello/all-enquiries-desk.sql
\set ON_ERROR_STOP 1
ROLLBACK TO refuse;
SELECT pg_temp.untouched('the account already bound to another agent');
UPDATE private.website_hello_settings SET inbox_mode='live' WHERE id;
\set ON_ERROR_STOP 0
\i services/website-hello/all-enquiries-desk.sql
\set ON_ERROR_STOP 1
ROLLBACK TO refuse;
SELECT pg_temp.untouched('old inbox on');
UPDATE private.website_desk_policy SET starts=starts-interval '1 second';
\set ON_ERROR_STOP 0
\i services/website-hello/all-enquiries-desk.sql
\set ON_ERROR_STOP 1
ROLLBACK TO refuse;
SELECT pg_temp.untouched('policy and gate from different activations');
UPDATE private.website_hello_settings SET dispatch_enabled=false WHERE id;
\set ON_ERROR_STOP 0
\i services/website-hello/all-enquiries-desk.sql
\set ON_ERROR_STOP 1
ROLLBACK TO refuse;
SELECT pg_temp.untouched('half-stopped activation');
RELEASE refuse;
DO $$ BEGIN ASSERT (SELECT before=pg_temp.running() FROM fixture),'every refusal left the running activation as it was'; END $$;

-- The real install, in the middle of the running activation.
\i services/website-hello/all-enquiries-desk.sql
\o
DO $test$
DECLARE f fixture%ROWTYPE; s constant uuid:='301e2938-8952-4cf1-ba33-4c26d2f88bc6';
 l uuid; k uuid; q jsonb; n integer; proof jsonb;
BEGIN
 SELECT * INTO f FROM fixture;
 -- Nothing running was touched: same start time, gates, caps, hold, timer, tasks, jobs, tickets,
 -- leads, roles, stops and the two existing bindings. Nothing was woken.
 ASSERT f.before=pg_temp.running(),'the running activation is byte-for-byte as it was';
 ASSERT (SELECT mode='live' AND dispatch_enabled AND inbox_mode='off' AND enabled_from=f.run AND daily_limit=25 AND inbox_daily_limit=100
   FROM private.website_hello_settings WHERE id) AND (SELECT scope='live' AND starts=f.run AND hold_at IS NULL FROM private.website_desk_policy)
   AND (SELECT count(*)=1 AND min(command)='select private.website_desk_tick()' FROM cron.job),'still the same activation';
 -- Exactly one new binding, for that one account, from now on only.
 ASSERT (SELECT count(*)=3 FROM private.website_hello_owner_bindings)
   AND (SELECT staff_id=s AND enabled_from>now() AND enabled_from<=clock_timestamp() FROM private.website_hello_owner_bindings WHERE agent_id=630640),'prospective binding';
 ASSERT NOT has_function_privilege('service_role','private.website_desk_live_send(uuid)','EXECUTE')
   AND NOT has_function_privilege('anon','private.website_desk_live_send(uuid)','EXECUTE')
   AND NOT has_function_privilege('authenticated','private.website_desk_live_send(uuid)','EXECUTE')
   AND has_function_privilege('service_role','public.take_website_desk(text,text,text,text)','EXECUTE')
   AND NOT has_function_privilege('anon','public.take_website_desk(text,text,text,text)','EXECUTE')
   AND has_function_privilege('anon','public.upsert_lead_with_dedup(text,text,text,text,text,public.audience_type,text,public.lead_source_type,text,text,numeric,text,text,text,boolean,boolean,boolean,text,jsonb)','EXECUTE'),'no access opened or closed';

 -- No backfill: the general enquiry saved before the change is never picked up.
 SELECT count(*) INTO n FROM net.requests;
 PERFORM private.website_desk_tick();
 ASSERT NOT EXISTS(SELECT FROM private.website_hello_jobs WHERE lead_id=f.gen) AND (SELECT count(*)=n FROM net.requests),'no replay of earlier enquiries';
 -- An enquiry that began before the binding existed (this transaction) is saved without a brief.
 l:=pg_temp.submit('general','9000000204',false);
 ASSERT (SELECT assigned_to=s FROM public.leads WHERE id=l) AND NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l)
   AND (SELECT count(*)=n FROM net.requests),'future intake only';

 -- As if later transactions: from here on the binding predates each new enquiry.
 UPDATE private.website_hello_owner_bindings SET enabled_from=now()-interval '1 minute' WHERE agent_id=630640;
 l:=pg_temp.submit('general','9000000205',true);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT (SELECT assigned_to=s FROM public.leads WHERE id=l) AND q->>'route'='shibani' AND q->>'agent'='630640' AND q->>'opted'='false'
   AND NOT (q->'lead'->'metadata_json' ? 'website_whatsapp'),'Shibani now gets her private-only task';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":502,"agent":630640}') AND NOT public.website_desk_step(l,k,'reserve_send')
   AND public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT reason='private_only' FROM private.website_desk_tasks WHERE lead_id=l);

 -- Work that was in flight carries on under the new rules exactly as before.
 q:=pg_temp.take(f.emi,'card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'route'='jaya' AND q->>'agent'='630635' AND public.website_desk_step(f.emi,k,'card','{"ticket":503,"agent":630635}')
   AND public.website_desk_step(f.emi,k,'staff_only','{"reason":"no_opt_in"}'),'the unclaimed ticket is still Jaya''s';
 UPDATE private.website_desk_tasks SET due=now()-interval '1 second',nonce_until=now()-interval '1 second' WHERE lead_id=f.ins;
 PERFORM private.website_desk_tick();
 k:=(pg_temp.take(f.ins,'waiting')->>'lease')::uuid;
 ASSERT public.website_desk_step(f.ins,k,'delivered','{"kind":"delivered","meta":"wamid.FixtureInstall=="}');
 proof:=jsonb_build_object('ticket',88,'at',clock_timestamp(),'proof','meta_quote','reason','owner_verified');
 ASSERT public.website_desk_step(f.ins,k,'reserve_owner',proof) AND public.website_desk_step(f.ins,k,'assigned',proof),'the reply to the earlier message still reaches Nanci';
 ASSERT (SELECT state='assigned' AND agent_id=630633 AND channel_id=88 FROM private.website_hello_jobs WHERE lead_id=f.ins);
 l:=pg_temp.submit('insurance','9000000206',true);
 q:=pg_temp.take(l,'card'); k:=(q->>'lease')::uuid;
 ASSERT q->>'route'='nanci' AND q->>'opted'='true' AND public.website_desk_step(l,k,'card','{"ticket":504,"agent":630633}')
   AND public.website_desk_step(l,k,'reserve_send'),'the old route still acknowledges after its brief';
 ASSERT (SELECT count(*)=2 FROM private.website_hello_jobs WHERE attempted_at IS NOT NULL)
   AND NOT EXISTS(SELECT FROM private.website_hello_jobs WHERE attempted_at IS NOT NULL AND route='shibani')
   AND public.claim_website_hello() IS NULL AND public.claim_website_inbox() IS NULL AND NOT private.kick_website_hello()
   AND NOT EXISTS(SELECT FROM net.requests WHERE stage NOT IN ('website-lead','website-reply')),'no new or legacy send';
 -- The same start time still stops it.
 ASSERT (SELECT hold_at IS NULL FROM private.website_desk_policy) AND private.stop_website_desk_live(f.run);
END $test$;
SELECT 'all-enquiries install fixture OK' AS result;
ROLLBACK;
