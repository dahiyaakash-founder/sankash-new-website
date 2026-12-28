-- Invented people and cases only. Nine Ops users; user 1 is the verified owner. Checks what each may count and list, and that nothing private leaks.
INSERT INTO public.work_demo_owner VALUES (true,'owner@example.com');
INSERT INTO auth.users SELECT ('00000000-0000-4000-8000-00000000000'||n)::uuid, CASE n WHEN 1 THEN 'owner' ELSE 'u'||n END||'@example.com', now() FROM generate_series(1,9) n;
INSERT INTO public.profiles(user_id,full_name,supervisor_id) SELECT id, 'Person '||right(id::text,1), CASE WHEN right(id::text,1)='5' THEN '00000000-0000-4000-8000-000000000004'::uuid END FROM auth.users;
INSERT INTO public.user_roles(user_id,role) SELECT id, (CASE right(id::text,1) WHEN '1' THEN 'super_admin' WHEN '2' THEN 'admin' WHEN '3' THEN 'admin' WHEN '4' THEN 'team_supervisor' ELSE 'team_member' END)::public.app_role FROM auth.users;
INSERT INTO public.work_claims_staff(user_id) SELECT id FROM auth.users;
CREATE FUNCTION pg_temp.c(_src text,_queue text,_class text,_state text,_at timestamptz,_owner int DEFAULT NULL,_hist boolean DEFAULT false) RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.work_cases(id,queue,classification,origin,channels,display_name,reason,intent,tier,state,received_at,next_action,source_key,historic,owner_id,resolved_at,resolution_kind,resolution_ref)
 SELECT gen_random_uuid(),_queue,_class,CASE WHEN _src='whatsapp_8102' THEN 'whatsapp' ELSE 'email' END,'{}','PRIVATE NAME','PRIVATE REASON','x','regular',_state,_at,'review',_src,_hist,
  CASE WHEN _owner IS NOT NULL THEN ('00000000-0000-4000-8000-00000000000'||_owner)::uuid END, CASE WHEN _state='resolved' THEN now() END, CASE WHEN _state='resolved' THEN 'customer_confirmed' END, CASE WHEN _state='resolved' THEN 'REF-1' END $$;
SELECT pg_temp.c('whatsapp_8102','general','standard','new','2026-12-01 00:00+05:30',NULL,true); -- exactly on the boundary: counted
SELECT pg_temp.c('whatsapp_8102','sales','standard','new','2026-11-30 23:59:59+05:30',5,true);   -- one second before: never
SELECT pg_temp.c('gmail_support','support','standard','resolved',now()-interval '2 days',5);
SELECT pg_temp.c('gmail_support','support','standard','in_progress',now()-interval '2 days',5);
SELECT pg_temp.c('gmail_insurance','issuance','private','new',now()-interval '1 hour',1);
SELECT pg_temp.c('gmail_claims','claims','claims','new',now()-interval '5 days');
SELECT pg_temp.c('gmail_claims','claims','quarantine','new',now()-interval '5 days',1);
SELECT pg_temp.c('gmail_support','support','standard','suppressed',now(),5);
SELECT pg_temp.c(NULL,'support','standard','new',now(),5);                                       -- direct mail taken out of scope
INSERT INTO public.work_alerts(case_id,recipient_id,audience,kind,body,dedupe_key) SELECT id,'00000000-0000-4000-8000-000000000005','owner','first_response','x','k'||id FROM public.work_cases;
UPDATE public.work_sources SET connected=true,enabled=true,activation_at=now(),last_good_sync_at=now(),last_error='whatsapp_report_incomplete',sync_cursor='{"reader":"report","history":{"from":"2026-12-04","first":"2026-12-04","gaps":[{"from":"2026-12-01","to":"2026-12-03","tries":1,"at":1}]}}' WHERE key='whatsapp_8102';
UPDATE public.work_sources SET connected=true,activation_at=now(),sync_cursor='{"v":2,"through":1798448105,"back":1798444157}' WHERE key='gmail_stream';
DO $$ BEGIN PERFORM pg_temp.c('gmail_direct','support','standard','new',now()); RAISE EXCEPTION 'direct mail accepted'; EXCEPTION WHEN check_violation THEN NULL; END $$;
SET check_function_bodies=on;
DO $$ DECLARE n int; o jsonb; listed int; want int[] := ARRAY[6,4,4,3,3,1,1,1,1]; cov jsonb; BEGIN
 FOR n IN 1..9 LOOP
  PERFORM set_config('request.uid','00000000-0000-4000-8000-00000000000'||n,true); SET LOCAL ROLE authenticated;
  o := public.work_operations_overview(); cov := public.work_coverage();
  SELECT count(*) INTO listed FROM public.work_queue WHERE merged_into IS NULL AND received_at >= '2026-12-01 00:00+05:30' AND state <> 'suppressed';
  RAISE NOTICE 'person %: total %, pending %, completed %, unassigned %', n, o->>'total', o->>'pending', o->>'completed', o->>'unassigned';
  ASSERT (o->>'total')::int = want[n], 'wrong total for person '||n||': '||o; ASSERT listed = want[n], 'list and total differ';
  ASSERT (o->>'total')::int = (o->>'pending')::int + (o->>'completed')::int + (o->>'lost')::int; ASSERT (o->>'pending')::int = (SELECT sum(v::int) FROM jsonb_each_text(o->'ages') x(k,v)); 
  ASSERT (o->>'total')::int = (SELECT sum((v->>'total')::int) FROM jsonb_each(o->'sources') x(k,v)); ASSERT (o->>'total')::int = (SELECT sum((v->>'total')::int) FROM jsonb_each(o->'queues') x(k,v));
  ASSERT (o->>'pending')::int = (o->>'unassigned')::int + COALESCE((SELECT sum((v->>'pending')::int) FROM jsonb_array_elements(o->'owners') v),0);
  ASSERT o::text||cov::text !~ 'PRIVATE|@|"through"|report_incomplete'; ASSERT cov->'whatsapp_8102'->>'earlier'='reading' AND (cov->'whatsapp_8102'->>'missing')::boolean AND cov->'gmail_stream'->>'earlier'='waiting' AND NOT (cov->'gmail_stream'->>'on')::boolean;
  IF n >= 6 THEN ASSERT o->'sources'->'gmail_insurance' IS NULL, 'private work shown to staff'; END IF;
  IF n = 5 THEN ASSERT (SELECT count(*) FROM public.work_alerts) = 8, 'alert scope '||(SELECT count(*) FROM public.work_alerts); END IF;
  RESET ROLE;
 END LOOP;
 PERFORM set_config('request.uid','00000000-0000-4000-8000-0000000000ff',true); SET LOCAL ROLE authenticated;
 ASSERT (public.work_operations_overview()->>'total')::int = 0 AND public.work_coverage() IS NULL, 'outsider sees something'; RESET ROLE;
 UPDATE public.profiles SET status='inactive' WHERE user_id='00000000-0000-4000-8000-000000000009'; PERFORM set_config('request.uid','00000000-0000-4000-8000-000000000009',true); SET LOCAL ROLE authenticated;
 ASSERT (public.work_operations_overview()->>'total')::int = 0 AND public.work_coverage() IS NULL, 'inactive person sees something'; RESET ROLE;
 ASSERT NOT has_function_privilege('anon','public.work_operations_overview()','execute') AND NOT has_function_privilege('anon','public.work_coverage()','execute');
END $$;
