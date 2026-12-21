-- Synthetic, self-cancelling check of public.website_hello_wake_due().
-- Run with a privileged connection on an isolated database only. Every row it
-- creates is rolled back by the final exception, which carries the results
-- (booleans only; no wake value, phone or identifier is printed).
DO $test$
DECLARE
  r jsonb := '{}'::jsonb;
  _staff uuid;
  _other uuid;
  _phone text := '9000000002';
  _hash text := private.website_hello_hash('9000000002');
  _ok jsonb := '{"version":"website_enquiry_v1","granted":true}'::jsonb;
  _l0 uuid := pg_catalog.gen_random_uuid();
  _l1 uuid := pg_catalog.gen_random_uuid();
  _l2 uuid := pg_catalog.gen_random_uuid();
  _l3 uuid := pg_catalog.gen_random_uuid();
  _t text; _t2 text; _claim jsonb; _b boolean;
BEGIN
  SELECT p.user_id INTO _staff FROM public.profiles p
   WHERE p.status::text = 'active' AND public.is_ops_member(p.user_id) ORDER BY p.user_id LIMIT 1;
  SELECT p.user_id INTO _other FROM public.profiles p
   WHERE p.status::text = 'active' AND public.is_ops_member(p.user_id) AND p.user_id <> _staff ORDER BY p.user_id LIMIT 1;
  IF _staff IS NULL OR _other IS NULL THEN RAISE EXCEPTION 'fixture: two active synthetic staff are required'; END IF;
  IF EXISTS (SELECT FROM private.website_hello_jobs) OR EXISTS (SELECT FROM private.website_hello_wakes) THEN
    RAISE EXCEPTION 'fixture: refuse to run on a database that already has website jobs';
  END IF;

  r := r || jsonb_build_object('acl_service_role_only',
    pg_catalog.has_function_privilege('service_role', 'public.website_hello_wake_due()', 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon', 'public.website_hello_wake_due()', 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', 'public.website_hello_wake_due()', 'EXECUTE')
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) a
                     WHERE p.oid = 'public.website_hello_wake_due()'::regprocedure AND a.grantee = 0)
    AND (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""']
           FROM pg_catalog.pg_proc p WHERE p.oid = 'public.website_hello_wake_due()'::regprocedure));

  -- All gates off (the installed default).
  INSERT INTO private.website_hello_settings (id, mode, inbox_mode, dispatch_enabled, daily_limit)
  VALUES (true, 'off', 'off', false, 1)
  ON CONFLICT (id) DO UPDATE SET mode = 'off', inbox_mode = 'off', dispatch_enabled = false, daily_limit = 1,
    enabled_from = NULL, pilot_hash = NULL, inbox_enabled_from = NULL;
  r := r || jsonb_build_object('gates_off_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE private.website_hello_settings SET dispatch_enabled = true;
  r := r || jsonb_build_object('dispatch_only_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE private.website_hello_settings SET dispatch_enabled = false, mode = 'pilot',
    enabled_from = pg_catalog.now() - interval '12 minutes', pilot_hash = _hash;
  r := r || jsonb_build_object('mode_without_dispatch_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE private.website_hello_settings SET dispatch_enabled = true;
  r := r || jsonb_build_object('no_eligible_work_no_wake', public.website_hello_wake_due() IS NULL);

  INSERT INTO private.website_hello_owner_bindings (agent_id, staff_id, enabled_from)
  VALUES (630635, _staff, pg_catalog.now() - interval '20 minutes');

  -- Stale queued job (11 minutes old): the send window is gone.
  UPDATE private.website_hello_settings SET dispatch_enabled = false;
  INSERT INTO public.leads (id, full_name, mobile_number, lead_source_type, lead_source_page, audience_type,
    status, outcome, stage, metadata_json, assigned_to)
  VALUES (_l0, 'Synthetic Stale', _phone, 'traveler_emi_enquiry', '/for-travelers', 'traveler',
    'new', 'open', 'new', jsonb_build_object('website_whatsapp', _ok), _staff);
  INSERT INTO private.website_hello_jobs (lead_id, reference, created_at, phone_hash, opted_in, route, state)
  VALUES (_l0, 'SK-000000000A00', pg_catalog.now() - interval '11 minutes', _hash, true, 'jaya', 'queued');
  UPDATE private.website_hello_settings SET dispatch_enabled = true;
  r := r || jsonb_build_object('stale_job_no_wake', public.website_hello_wake_due() IS NULL
    AND (SELECT state = 'queued' FROM private.website_hello_jobs WHERE lead_id = _l0));
  DELETE FROM public.leads WHERE id = _l0;

  -- Fresh consented enquiry from the pilot number, through the real intake trigger.
  UPDATE private.website_hello_settings SET enabled_from = pg_catalog.now() - interval '1 minute';
  INSERT INTO public.leads (id, full_name, mobile_number, lead_source_type, lead_source_page, audience_type,
    status, outcome, stage, metadata_json, assigned_to)
  VALUES (_l1, 'Synthetic One', _phone, 'traveler_emi_enquiry', '/for-travelers', 'traveler',
    'new', 'open', 'new', jsonb_build_object('website_whatsapp', _ok), _staff);
  r := r || jsonb_build_object('fixture_queued_whatsapp_only',
    (SELECT j.state = 'queued' AND j.opted_in AND i.state = 'held' AND i.reason = 'whatsapp_only'
       FROM private.website_hello_jobs j JOIN private.website_hello_inbox i USING (lead_id) WHERE j.lead_id = _l1));

  -- Each single change must close the wake; each is put back.
  UPDATE private.website_hello_settings SET inbox_mode = 'pilot', inbox_enabled_from = pg_catalog.now();
  r := r || jsonb_build_object('inbox_on_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE private.website_hello_settings SET inbox_mode = 'off', inbox_enabled_from = NULL, mode = 'live';
  r := r || jsonb_build_object('live_mode_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE private.website_hello_settings SET mode = 'pilot', enabled_from = pg_catalog.now() - interval '31 minutes';
  r := r || jsonb_build_object('expired_pilot_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE private.website_hello_settings SET enabled_from = pg_catalog.now() + interval '1 minute';
  r := r || jsonb_build_object('future_cutoff_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE private.website_hello_settings SET enabled_from = pg_catalog.now() - interval '1 minute', daily_limit = 2;
  r := r || jsonb_build_object('limit_not_one_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE private.website_hello_settings SET daily_limit = 0;
  r := r || jsonb_build_object('limit_zero_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE private.website_hello_settings SET daily_limit = 1, pilot_hash = private.website_hello_hash('9000000003');
  r := r || jsonb_build_object('other_pilot_number_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE private.website_hello_settings SET pilot_hash = _hash;

  UPDATE public.leads SET metadata_json = '{"website_whatsapp":{"version":"website_enquiry_v1","granted":false}}' WHERE id = _l1;
  r := r || jsonb_build_object('consent_withdrawn_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE public.leads SET metadata_json = jsonb_build_object('website_whatsapp', _ok) WHERE id = _l1;
  INSERT INTO private.website_hello_stops (phone_hash, source) VALUES (_hash, 'staff');
  r := r || jsonb_build_object('opted_out_no_wake', public.website_hello_wake_due() IS NULL);
  DELETE FROM private.website_hello_stops WHERE phone_hash = _hash;
  UPDATE public.leads SET status = 'closed_lost' WHERE id = _l1;
  r := r || jsonb_build_object('closed_lead_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE public.leads SET status = 'new', assigned_to = _other WHERE id = _l1;
  r := r || jsonb_build_object('other_owner_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE public.leads SET assigned_to = _staff WHERE id = _l1;
  UPDATE public.profiles SET status = 'disabled' WHERE user_id = _staff;
  r := r || jsonb_build_object('inactive_owner_no_wake', public.website_hello_wake_due() IS NULL);
  UPDATE public.profiles SET status = 'active' WHERE user_id = _staff;
  UPDATE private.website_hello_owner_bindings SET enabled_from = pg_catalog.now() + interval '1 minute' WHERE agent_id = 630635;
  r := r || jsonb_build_object('binding_after_job_no_wake', public.website_hello_wake_due() IS NULL);
  DELETE FROM private.website_hello_owner_bindings WHERE agent_id = 630635;
  r := r || jsonb_build_object('no_binding_no_wake', public.website_hello_wake_due() IS NULL);
  INSERT INTO private.website_hello_owner_bindings (agent_id, staff_id, enabled_from)
  VALUES (630635, _staff, pg_catalog.now() - interval '20 minutes');
  r := r || jsonb_build_object('no_wake_minted_by_refusals', NOT EXISTS (SELECT FROM private.website_hello_wakes));

  -- Success: one wake, stored only as a digest, single active, single use.
  _t := public.website_hello_wake_due();
  r := r || jsonb_build_object('success_one_wake',
    _t ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (SELECT count(*) = 1 AND bool_and(token_hash = private.website_hello_hash(_t)) FROM private.website_hello_wakes));
  r := r || jsonb_build_object('second_wake_refused_while_active',
    public.website_hello_wake_due() IS NULL AND (SELECT count(*) = 1 FROM private.website_hello_wakes));
  r := r || jsonb_build_object('wake_is_one_use',
    public.take_website_hello_wake(_t) AND NOT public.take_website_hello_wake(_t)
    AND NOT public.take_website_hello_wake(pg_catalog.gen_random_uuid()::text));
  UPDATE private.website_hello_settings SET dispatch_enabled = false;
  _b := public.website_hello_wake_due() IS NULL;
  UPDATE private.website_hello_settings SET dispatch_enabled = true;
  _t2 := public.website_hello_wake_due();
  r := r || jsonb_build_object('unclaimed_job_gets_fresh_distinct_wake', _b AND _t2 IS NOT NULL AND _t2 <> _t);
  r := r || jsonb_build_object('worker_accepts_wake', public.take_website_hello_wake(_t2));

  -- Flow A: provider accepts. The follow-up lookup is never woken from here.
  _claim := public.claim_website_hello();
  r := r || jsonb_build_object('claim_send', _claim->>'action' = 'send' AND (_claim->>'lead_id')::uuid = _l1);
  r := r || jsonb_build_object('in_flight_no_wake', public.website_hello_wake_due() IS NULL);
  _b := public.finish_website_hello(_l1, (_claim->>'lease')::uuid, 'accepted', 'synthetic-request-1', NULL, NULL, NULL);
  UPDATE private.website_hello_jobs SET next_lookup_at = pg_catalog.now() - interval '1 minute' WHERE lead_id = _l1;
  r := r || jsonb_build_object('waiting_lookup_no_wake', _b
    AND (SELECT state = 'waiting' FROM private.website_hello_jobs WHERE lead_id = _l1)
    AND public.website_hello_wake_due() IS NULL);
  DELETE FROM public.leads WHERE id = _l1;

  -- Flow B: provider rejects. No replay, and a duplicate enquiry cannot restart it.
  INSERT INTO public.leads (id, full_name, mobile_number, lead_source_type, lead_source_page, audience_type,
    status, outcome, stage, metadata_json, assigned_to)
  VALUES (_l2, 'Synthetic Two', _phone, 'traveler_emi_enquiry', '/for-travelers', 'traveler',
    'new', 'open', 'new', jsonb_build_object('website_whatsapp', _ok), _staff);
  _t := public.website_hello_wake_due();
  _b := public.take_website_hello_wake(_t);
  _claim := public.claim_website_hello();
  r := r || jsonb_build_object('flow_b_claimed', _t IS NOT NULL AND _b AND (_claim->>'lead_id')::uuid = _l2);
  _b := public.finish_website_hello(_l2, (_claim->>'lease')::uuid, 'review', NULL, NULL, NULL, 'provider_error');
  r := r || jsonb_build_object('rejected_provider_no_replay', _b
    AND (SELECT state = 'review' AND reason = 'provider_error' FROM private.website_hello_jobs WHERE lead_id = _l2)
    AND public.website_hello_wake_due() IS NULL AND public.claim_website_hello() IS NULL);
  INSERT INTO public.leads (id, full_name, mobile_number, lead_source_type, lead_source_page, audience_type,
    status, outcome, stage, metadata_json, assigned_to)
  VALUES (_l3, 'Synthetic Two', _phone, 'traveler_emi_enquiry', '/for-travelers', 'traveler',
    'new', 'open', 'new', jsonb_build_object('website_whatsapp', _ok), _staff);
  r := r || jsonb_build_object('duplicate_enquiry_no_wake',
    (SELECT state = 'queued' FROM private.website_hello_jobs WHERE lead_id = _l3)
    AND public.website_hello_wake_due() IS NULL
    AND NOT EXISTS (SELECT FROM private.website_hello_wakes));
  r := r || jsonb_build_object('daily_cap_counted_once',
    (SELECT count(*) = 1 FROM private.website_hello_jobs WHERE attempted_at IS NOT NULL));

  RAISE EXCEPTION 'WAKE_SQL_RESULTS % ALL_PASS=%', r,
    (SELECT bool_and(value = 'true'::jsonb) FROM jsonb_each(r));
END
$test$;
