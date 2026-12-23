-- Disposable database only, with the migrations through the all-enquiries desk. No network possible.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT FROM private.website_hello_jobs) OR EXISTS(SELECT FROM private.website_desk_policy)
   OR to_regnamespace('net') IS NOT NULL OR NOT private.website_hello_access_idle(clock_timestamp())
   THEN RAISE EXCEPTION 'refusing a nonempty or network-enabled fixture'; END IF;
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
DO $test$
DECLARE
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); l uuid; k uuid; q jsonb; result jsonb; tok text;
 h text:=private.website_hello_hash('9000000003'); start_at timestamptz:=now()-interval '1 minute';
 req text:='INTERNAL TEST ONLY. Travel insurance for two adults visiting Singapore for five days. No call, reply or follow-up.';
 meta jsonb:='{"website_whatsapp":{"version":"website_enquiry_v1","granted":true},"__submission_scope":"d83d1e2e-7466-4cc5-8d22-74316865a86f"}';
 proof jsonb;
BEGIN
 ASSERT NOT has_table_privilege('anon','private.website_desk_tasks','SELECT');
 ASSERT NOT has_function_privilege('authenticated','public.take_website_desk(text,text,text,text)','EXECUTE');
 ASSERT NOT has_function_privilege('service_role','private.website_desk_tick()','EXECUTE');
 INSERT INTO auth.users(id) VALUES(a),(b);
 INSERT INTO public.profiles(user_id,full_name,status) VALUES(a,'Demo one','active'),(b,'Demo two','active') ON CONFLICT DO NOTHING;
 INSERT INTO public.user_roles(user_id,role) VALUES(a,'team_member'),(b,'team_member') ON CONFLICT DO NOTHING;
 INSERT INTO private.website_hello_owner_bindings(agent_id,staff_id,enabled_from) VALUES(630633,a,now()-interval '1 day'),(630635,b,now()-interval '1 day');
 INSERT INTO private.website_desk_policy(scope,starts,accept_until,reply_until,pin) VALUES('pilot',start_at,start_at+interval '15 minutes',start_at+interval '2 hours',h);
 UPDATE private.website_hello_settings SET mode='pilot',enabled_from=start_at,pilot_hash=h,dispatch_enabled=true WHERE id;
 SET LOCAL ROLE anon;
 result:=public.upsert_lead_with_dedup(_full_name=>'there',_email=>'website-pilot@example.invalid',_mobile_number=>'9000000003',_message=>req,_lead_source_page=>'contact',_lead_source_type=>'contact_form',_insurance_flag=>true,_audience_type=>'traveler',_metadata_json=>meta);
 RESET ROLE;
 l:=(result->>'id')::uuid;
 ASSERT l IS NOT NULL AND result->>'assigned_to'=a::text,'CRM mapping';
 ASSERT (SELECT count(*)=1 FROM private.website_desk_tasks WHERE lead_id=l AND phase='card'),'immediate task';
 ASSERT (SELECT count(*)=1 FROM net.requests WHERE stage='website-lead'),'immediate wake';
 ASSERT public.website_hello_wake_due(l) IS NULL,'no second sender';
 ASSERT public.claim_website_hello() IS NULL,'old queue stays silent';
 result:=public.upsert_lead_with_dedup(_full_name=>'there',_email=>'website-pilot@example.invalid',_mobile_number=>'9000000003',_message=>req,_lead_source_page=>'contact',_lead_source_type=>'contact_form',_insurance_flag=>true,_audience_type=>'traveler',_metadata_json=>meta);
 ASSERT result->>'is_duplicate'='true' AND (SELECT count(*)=1 FROM net.requests),'dedup';
 SELECT token INTO tok FROM net.requests WHERE id=1;
 ASSERT public.take_website_desk(tok,'waiting','pilot',h) IS NULL;
 ASSERT public.take_website_desk(tok,'card','pilot',repeat('0',64)) IS NULL;
 q:=public.take_website_desk(tok,'card','pilot',h);
 k:=(q->>'lease')::uuid;
 ASSERT k IS NOT NULL AND q->'lead'->>'message'=req,'claim';
 ASSERT public.take_website_desk(tok,'card','pilot',h) IS NULL,'replay';
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'requires brief';
 ASSERT NOT public.website_desk_step(l,k,'card','{"ticket":17,"agent":630635}'),'other agent';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":17,"agent":630633}');
 ASSERT (SELECT state='assigned' AND channel_id=17 AND agent_id=630633 FROM private.website_hello_inbox WHERE lead_id=l);
 ASSERT (SELECT attempted_at IS NULL AND replied_at IS NULL AND delivery IS NULL FROM private.website_hello_jobs WHERE lead_id=l);
 INSERT INTO private.website_hello_stops(phone_hash,source) VALUES(h,'staff');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'STOP';
 DELETE FROM private.website_hello_stops WHERE phone_hash=h;
 ASSERT public.website_desk_step(l,k,'reserve_send');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'reservation replay';
 ASSERT public.website_desk_step(l,k,'accepted','{"provider":"synthetic-accept-01"}');
 ASSERT NOT public.website_desk_step(l,k,'accepted','{"provider":"synthetic-accept-01"}');
 SELECT token INTO tok FROM net.requests WHERE stage='website-reply' ORDER BY id DESC LIMIT 1;
 q:=public.take_website_desk(tok,'waiting','pilot',h); k:=(q->>'lease')::uuid;
 ASSERT k IS NOT NULL AND NOT (q?'lead') AND q->>'staffTicket'='17';
 ASSERT public.website_desk_step(l,k,'delivered','{"kind":"delivered","meta":"wamid.FixtureOne=="}');
 ASSERT public.website_desk_step(l,k,'waiting','{"reason":"await_reply"}');
 ASSERT (SELECT count(*)=1 FROM net.requests WHERE stage='website-lead');
 -- Simulate the existing new job being an hour older with all customer sending OFF.
 UPDATE private.website_hello_jobs SET accepted_at=now()-interval '1 hour',attempted_at=now()-interval '1 hour' WHERE lead_id=l;
 ASSERT (SELECT mode='off' AND NOT dispatch_enabled AND pilot_hash IS NULL AND enabled_from IS NULL FROM private.website_hello_settings WHERE id),'pilot send gate closed on acceptance';
 UPDATE private.website_desk_tasks SET due=now()-interval '1 second' WHERE lead_id=l;
 PERFORM private.website_desk_tick();
 PERFORM private.website_desk_tick();
 ASSERT (SELECT count(*)=2 FROM net.requests WHERE stage='website-reply'),'one wake per due row';
 SELECT token INTO tok FROM net.requests ORDER BY id DESC LIMIT 1;
 q:=public.take_website_desk(tok,'waiting','pilot',h); k:=(q->>'lease')::uuid;
 ASSERT k IS NOT NULL AND NOT public.website_desk_step(l,k,'reserve_send');
 proof:=jsonb_build_object('ticket',42,'at',clock_timestamp(),'proof','meta_quote','reason','owner_verified');
 ASSERT NOT public.website_desk_step(l,k,'reserve_owner',proof||'{"ticket":17}'::jsonb);
 ASSERT public.website_desk_step(l,k,'reserve_owner',proof);
 ASSERT NOT public.website_desk_step(l,k,'reserve_owner',proof),'single PUT';
 ASSERT NOT public.website_desk_step(l,k,'assigned',proof||'{"ticket":43}'::jsonb);
 ASSERT public.website_desk_step(l,k,'assigned',proof);
 ASSERT (SELECT j.agent_id=630633 AND j.channel_id=42 AND d.staff_ticket=17 AND d.wa_ticket=42 AND d.phase='assigned' FROM private.website_hello_jobs j JOIN private.website_desk_tasks d USING(lead_id) WHERE j.lead_id=l);
 PERFORM private.website_desk_tick();
 ASSERT (SELECT count(*)=3 FROM net.requests);
 ASSERT NOT EXISTS (SELECT FROM private.website_desk_policy),'pilot closed after verification';
 -- Live: Nanci's two Contact topics (website-desk-live.sql), Jaya's holiday EMI form
 -- (website-desk-tnpl.sql) and Shibani's private-only kinds (website-desk-all.sql). Without a
 -- verified Shibani binding, as here, her kinds keep their CRM owner and get no ticket or message.
 start_at:=now()-interval '20 seconds';
 INSERT INTO auth.users(id) VALUES('301e2938-8952-4cf1-ba33-4c26d2f88bc6') ON CONFLICT DO NOTHING;
 INSERT INTO private.website_desk_policy(scope,starts,accept_until,reply_until) VALUES('live',start_at,start_at+interval '12 hours',start_at+interval '36 hours');
 UPDATE private.website_hello_settings SET mode='live',dispatch_enabled=true,enabled_from=start_at,daily_limit=5,inbox_daily_limit=5 WHERE id;
 result:=public.upsert_lead_with_dedup(_full_name=>'Synthetic visitor',_email=>'visitor@example.invalid',_mobile_number=>'9000000003',_message=>'A later request',_lead_source_page=>'contact',_lead_source_type=>'demo_request',_audience_type=>'agent',_metadata_json=>meta-'__submission_scope');
 l:=(result->>'id')::uuid;
 ASSERT result->>'assigned_to' NOT IN (a::text,b::text),'a demo request keeps its CRM owner';
 ASSERT (SELECT route='shibani' AND attempted_at IS NULL FROM private.website_hello_jobs WHERE lead_id=l)
   AND (SELECT state='review' AND reason='desk_ineligible' FROM private.website_hello_inbox WHERE lead_id=l)
   AND NOT EXISTS(SELECT FROM private.website_desk_tasks WHERE lead_id=l) AND (SELECT count(*)=3 FROM net.requests),'a demo request without a verified Shibani binding only saves';
 result:=public.upsert_lead_with_dedup(_full_name=>'Agency',_mobile_number=>'9000000002',_message=>'Onboarding',_lead_source_page=>'contact',_lead_source_type=>'contact_form',_audience_type=>'agent',_metadata_json=>'{"website_intent":"agent_onboarding","website_whatsapp":{"version":"website_enquiry_v1","granted":false}}');
 l:=(result->>'id')::uuid;
 SELECT token INTO tok FROM net.requests ORDER BY id DESC LIMIT 1;
 q:=public.take_website_desk(tok,'card','live',NULL); k:=(q->>'lease')::uuid;
 ASSERT result->>'assigned_to'=a::text AND q->>'route'='nanci' AND q->>'onboarding'='true' AND q->>'opted'='false' AND k IS NOT NULL,'Nanci receives agency lead';
 ASSERT public.website_desk_step(l,k,'card','{"ticket":20,"agent":630633}');
 ASSERT NOT public.website_desk_step(l,k,'reserve_send'),'no consent';
 ASSERT public.website_desk_step(l,k,'staff_only','{"reason":"no_opt_in"}');
 ASSERT (SELECT count(*)=1 FROM private.website_hello_jobs WHERE attempted_at IS NOT NULL);
 ASSERT (SELECT count(*)=2 FROM private.website_hello_inbox WHERE state='assigned');
END $test$;
SELECT 'staff-first pilot fixture OK' AS result;
ROLLBACK;
