-- Synthetic, self-cancelling check of the pilot enquiry wake, the extra pilot
-- authorisation and its dedicated claim. Run with a privileged connection on an
-- isolated database only. Every row it creates is rolled back by the final
-- exception, which carries the results (booleans only; no wake value, phone or
-- identifier is printed).
DO $test$
DECLARE
  r jsonb := '{}'::jsonb;
  _staff uuid; _other uuid;
  _phone text := '9000000002';
  _hash text := private.website_hello_hash('9000000002');
  _old_hash text := private.website_hello_hash('9000000003');
  _ok jsonb := '{"version":"website_enquiry_v1","granted":true}'::jsonb;
  _f1 uuid := pg_catalog.gen_random_uuid(); _f2 uuid := pg_catalog.gen_random_uuid(); _f3 uuid := pg_catalog.gen_random_uuid();
  _a uuid; _b2 uuid; _c uuid; _t text; _t2 text; _claim jsonb; _b boolean; _n integer; _today timestamptz;
  _wake text := 'public.website_hello_wake_due(uuid)'; _pc text := 'public.claim_website_hello_pilot()';
BEGIN
  SELECT p.user_id INTO _staff FROM public.profiles p
   WHERE p.status::text = 'active' AND public.is_ops_member(p.user_id) ORDER BY p.user_id LIMIT 1;
  SELECT p.user_id INTO _other FROM public.profiles p
   WHERE p.status::text = 'active' AND public.is_ops_member(p.user_id) AND p.user_id <> _staff ORDER BY p.user_id LIMIT 1;
  IF _staff IS NULL OR _other IS NULL THEN RAISE EXCEPTION 'fixture: two active synthetic staff are required'; END IF;
  IF EXISTS (SELECT FROM private.website_hello_jobs) OR EXISTS (SELECT FROM private.website_hello_wakes)
     OR EXISTS (SELECT FROM private.website_hello_pilot_grant) THEN
    RAISE EXCEPTION 'fixture: refuse to run on a database that already has website jobs or an authorisation';
  END IF;
  _today := pg_catalog.date_trunc('day', pg_catalog.now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata';
  _today := _today + (pg_catalog.now() - _today) / 2;   -- always today in IST, always in the past

  r := r || jsonb_build_object('acl_service_only',
    (SELECT bool_and(pg_catalog.has_function_privilege('service_role', f, 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('anon', f, 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('authenticated', f, 'EXECUTE')
        AND NOT EXISTS (SELECT FROM pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) x
                         WHERE p.oid = f::regprocedure AND x.grantee = 0)
        AND (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] FROM pg_catalog.pg_proc p WHERE p.oid = f::regprocedure))
       FROM pg_catalog.unnest(ARRAY[_wake, _pc]) f));
  r := r || jsonb_build_object('acl_private_helpers_closed',
    (SELECT bool_and(NOT pg_catalog.has_function_privilege(g, f, 'EXECUTE'))
       FROM pg_catalog.unnest(ARRAY['private.website_hello_pilot_pick(timestamptz,interval)', 'private.guard_website_hello_pilot_grant()']) f,
            pg_catalog.unnest(ARRAY['anon', 'authenticated', 'service_role']) g));
  r := r || jsonb_build_object('old_scheduled_wake_removed', pg_catalog.to_regprocedure('public.website_hello_wake_due()') IS NULL);
  r := r || jsonb_build_object('authorisation_table_private_and_empty',
    (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = 'private.website_hello_pilot_grant'::regclass)
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_policy WHERE polrelid = 'private.website_hello_pilot_grant'::regclass)
    AND (SELECT bool_and(NOT pg_catalog.has_table_privilege(g, 'private.website_hello_pilot_grant', p))
           FROM pg_catalog.unnest(ARRAY['anon', 'authenticated', 'service_role']) g,
                pg_catalog.unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p));

  -- Gates off (the installed default): the enquiry is saved, nothing is queued or woken.
  INSERT INTO private.website_hello_settings (id, mode, inbox_mode, dispatch_enabled, daily_limit)
  VALUES (true, 'off', 'off', false, 1)
  ON CONFLICT (id) DO UPDATE SET mode = 'off', inbox_mode = 'off', dispatch_enabled = false, daily_limit = 1,
    enabled_from = NULL, pilot_hash = NULL, inbox_enabled_from = NULL;
  INSERT INTO private.website_hello_owner_bindings (agent_id, staff_id, enabled_from)
  VALUES (630633, _staff, pg_catalog.now() - interval '20 minutes');
  _a := pg_catalog.gen_random_uuid();
  INSERT INTO public.leads (id, full_name, mobile_number, lead_source_type, lead_source_page, insurance_flag, metadata_json, assigned_to)
  VALUES (_a, 'Synthetic Off', _phone, 'contact_form', 'contact', true, jsonb_build_object('website_whatsapp', _ok), _staff);
  r := r || jsonb_build_object('gates_off_saved_no_job_no_wake', _a IS NOT NULL
    AND NOT EXISTS (SELECT FROM private.website_hello_jobs) AND public.website_hello_wake_due(_a) IS NULL);
  DELETE FROM public.leads WHERE id = _a;

  UPDATE private.website_hello_settings SET dispatch_enabled = true, mode = 'pilot',
    enabled_from = pg_catalog.now() - interval '5 minutes', pilot_hash = _hash;

  -- Unrelated and unconsented traffic on the pilot number is saved as before and never woken.
  _a := (public.upsert_lead_with_dedup(_full_name => 'Synthetic EMI', _mobile_number => _phone,
    _lead_source_page => '/for-travelers', _lead_source_type => 'traveler_emi_enquiry',
    _metadata_json => jsonb_build_object('website_whatsapp', _ok)) ->> 'id')::uuid;
  r := r || jsonb_build_object('holiday_emi_job_no_wake',
    (SELECT state = 'queued' AND route = 'jaya' FROM private.website_hello_jobs WHERE lead_id = _a)
    AND public.website_hello_wake_due(_a) IS NULL);
  DELETE FROM public.leads WHERE id = _a;
  _a := (public.upsert_lead_with_dedup(_full_name => 'Synthetic Agent', _email => 's1@example.invalid', _mobile_number => _phone,
    _lead_source_page => 'contact', _lead_source_type => 'contact_form',
    _metadata_json => jsonb_build_object('website_whatsapp', _ok, 'website_intent', 'agent_onboarding')) ->> 'id')::uuid;
  r := r || jsonb_build_object('onboarding_job_no_wake',
    (SELECT state = 'queued' AND route = 'nanci' FROM private.website_hello_jobs WHERE lead_id = _a)
    AND public.website_hello_wake_due(_a) IS NULL);
  DELETE FROM public.leads WHERE id = _a;
  _a := pg_catalog.gen_random_uuid();
  INSERT INTO public.leads (id, full_name, mobile_number, lead_source_type, lead_source_page, insurance_flag, metadata_json, assigned_to)
  VALUES (_a, 'Synthetic No Consent', _phone, 'contact_form', 'contact', true,
    '{"website_whatsapp":{"version":"website_enquiry_v1","granted":false}}', _staff);
  r := r || jsonb_build_object('unconsented_saved_no_job_no_wake', _a IS NOT NULL
    AND NOT EXISTS (SELECT FROM private.website_hello_jobs WHERE state = 'queued')
    AND public.website_hello_wake_due(_a) IS NULL);
  DELETE FROM public.leads WHERE id = _a;

  -- The exact new consented insurance enquiry, through the real intake.
  _a := (public.upsert_lead_with_dedup(_full_name => 'Synthetic One', _email => 's3@example.invalid', _mobile_number => _phone,
    _lead_source_page => 'contact', _lead_source_type => 'contact_form', _insurance_flag => true,
    _metadata_json => jsonb_build_object('website_whatsapp', _ok)) ->> 'id')::uuid;
  r := r || jsonb_build_object('fixture_nanci_owned_queued',
    (SELECT j.state = 'queued' AND j.route = 'nanci' AND l.assigned_to = _staff AND i.state = 'held' AND i.reason = 'whatsapp_only'
       FROM private.website_hello_jobs j JOIN public.leads l ON l.id = j.lead_id
       JOIN private.website_hello_inbox i ON i.lead_id = j.lead_id WHERE j.lead_id = _a));
  r := r || jsonb_build_object('null_or_other_lead_no_wake',
    public.website_hello_wake_due(NULL) IS NULL AND public.website_hello_wake_due(pg_catalog.gen_random_uuid()) IS NULL
    AND public.website_hello_wake_due(_staff) IS NULL);

  -- Each single change closes the wake; each is put back.
  UPDATE private.website_hello_settings SET dispatch_enabled = false;
  r := r || jsonb_build_object('dispatch_off_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE private.website_hello_settings SET dispatch_enabled = true, mode = 'live';
  r := r || jsonb_build_object('live_mode_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE private.website_hello_settings SET mode = 'pilot', inbox_mode = 'pilot', inbox_enabled_from = pg_catalog.now();
  r := r || jsonb_build_object('inbox_on_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE private.website_hello_settings SET inbox_mode = 'off', inbox_enabled_from = NULL, daily_limit = 2;
  r := r || jsonb_build_object('limit_not_one_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE private.website_hello_settings SET daily_limit = 1, pilot_hash = _old_hash;
  r := r || jsonb_build_object('other_pilot_number_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE private.website_hello_settings SET pilot_hash = _hash, enabled_from = pg_catalog.now() - interval '31 minutes';
  r := r || jsonb_build_object('expired_cutoff_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE private.website_hello_settings SET enabled_from = pg_catalog.now() - interval '5 minutes';
  UPDATE public.leads SET metadata_json = '{"website_whatsapp":{"version":"website_enquiry_v1","granted":false}}' WHERE id = _a;
  r := r || jsonb_build_object('consent_withdrawn_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE public.leads SET metadata_json = jsonb_build_object('website_whatsapp', _ok), insurance_flag = false WHERE id = _a;
  r := r || jsonb_build_object('not_insurance_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE public.leads SET insurance_flag = true WHERE id = _a;
  INSERT INTO private.website_hello_stops (phone_hash, source) VALUES (_hash, 'staff');
  r := r || jsonb_build_object('opted_out_no_wake', public.website_hello_wake_due(_a) IS NULL);
  DELETE FROM private.website_hello_stops WHERE phone_hash = _hash;
  UPDATE public.leads SET status = 'closed_lost' WHERE id = _a;
  r := r || jsonb_build_object('closed_lead_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE public.leads SET status = 'new', assigned_to = _other WHERE id = _a;
  r := r || jsonb_build_object('other_owner_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE public.leads SET assigned_to = _staff WHERE id = _a;
  UPDATE public.profiles SET status = 'disabled' WHERE user_id = _staff;
  r := r || jsonb_build_object('inactive_owner_no_wake', public.website_hello_wake_due(_a) IS NULL);
  UPDATE public.profiles SET status = 'active' WHERE user_id = _staff;
  DELETE FROM private.website_hello_owner_bindings WHERE agent_id = 630633;
  r := r || jsonb_build_object('no_binding_no_wake', public.website_hello_wake_due(_a) IS NULL);
  INSERT INTO private.website_hello_owner_bindings (agent_id, staff_id, enabled_from)
  VALUES (630633, _staff, pg_catalog.now() - interval '20 minutes');
  -- A second queued job: the queue is no longer empty otherwise.
  _b2 := (public.upsert_lead_with_dedup(_full_name => 'Synthetic Second', _email => 's4@example.invalid', _mobile_number => _phone,
    _lead_source_page => 'contact', _lead_source_type => 'contact_form', _insurance_flag => true,
    _metadata_json => jsonb_build_object('website_whatsapp', _ok)) ->> 'id')::uuid;
  r := r || jsonb_build_object('two_queued_no_wake_for_either',
    public.website_hello_wake_due(_a) IS NULL AND public.website_hello_wake_due(_b2) IS NULL);
  DELETE FROM public.leads WHERE id = _b2;
  -- A prior enquiry (61 seconds old) is not "just saved".
  SET LOCAL session_replication_role = replica;
  UPDATE private.website_hello_jobs SET created_at = pg_catalog.clock_timestamp() - interval '61 seconds' WHERE lead_id = _a;
  SET LOCAL session_replication_role = origin;
  r := r || jsonb_build_object('prior_lead_no_wake', public.website_hello_wake_due(_a) IS NULL);
  SET LOCAL session_replication_role = replica;
  UPDATE private.website_hello_jobs SET created_at = pg_catalog.clock_timestamp() - interval '5 seconds' WHERE lead_id = _a;
  SET LOCAL session_replication_role = origin;
  r := r || jsonb_build_object('no_wake_minted_by_refusals', NOT EXISTS (SELECT FROM private.website_hello_wakes));

  -- Within the normal limit: one wake, one use, claimed by the unchanged general claim.
  _t := public.website_hello_wake_due(_a);
  r := r || jsonb_build_object('exact_new_job_one_wake',
    _t ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND (SELECT count(*) = 1 AND bool_and(token_hash = private.website_hello_hash(_t)) FROM private.website_hello_wakes));
  r := r || jsonb_build_object('second_wake_refused_while_active', public.website_hello_wake_due(_a) IS NULL
    AND (SELECT count(*) = 1 FROM private.website_hello_wakes));
  r := r || jsonb_build_object('wake_is_one_use', public.take_website_hello_wake(_t) AND NOT public.take_website_hello_wake(_t));
  r := r || jsonb_build_object('pilot_claim_unused_within_limit', public.claim_website_hello_pilot() IS NULL);
  _claim := public.claim_website_hello();
  r := r || jsonb_build_object('general_claim_takes_it', (_claim ->> 'lead_id')::uuid = _a AND _claim ->> 'action' = 'send');
  r := r || jsonb_build_object('in_flight_no_wake', public.website_hello_wake_due(_a) IS NULL);
  DELETE FROM public.leads WHERE id = _a;

  -- Today's two known failed attempts (another number, neither reached the provider).
  UPDATE private.website_hello_settings SET dispatch_enabled = false;
  INSERT INTO public.leads (id, full_name, mobile_number, lead_source_type, lead_source_page, metadata_json)
  VALUES (_f1, 'Synthetic Failed 1', '9000000003', 'contact_form', 'contact', '{}'),
         (_f2, 'Synthetic Failed 2', '9000000003', 'contact_form', 'contact', '{}'),
         (_f3, 'Synthetic Failed 3', '9000000003', 'contact_form', 'contact', '{}');
  DELETE FROM private.website_hello_jobs WHERE lead_id IN (_f1, _f2, _f3);
  INSERT INTO private.website_hello_jobs (lead_id, reference, phone_hash, opted_in, route, state, reason, attempted_at)
  VALUES (_f1, 'SK-00000000F001', _old_hash, true, 'nanci', 'review', 'hello_window_expired', _today),
         (_f2, 'SK-00000000F002', _old_hash, true, 'nanci', 'review', 'provider_error', _today);
  UPDATE private.website_hello_settings SET dispatch_enabled = true, enabled_from = pg_catalog.now() - interval '5 minutes';
  _a := (public.upsert_lead_with_dedup(_full_name => 'Synthetic Extra', _email => 's5@example.invalid', _mobile_number => _phone,
    _lead_source_page => 'contact', _lead_source_type => 'contact_form', _insurance_flag => true,
    _metadata_json => jsonb_build_object('website_whatsapp', _ok)) ->> 'id')::uuid;
  r := r || jsonb_build_object('over_limit_no_grant_nothing',
    (SELECT state = 'queued' FROM private.website_hello_jobs WHERE lead_id = _a)
    AND public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL
    AND public.claim_website_hello() IS NULL
    AND (SELECT state = 'queued' AND attempted_at IS NULL FROM private.website_hello_jobs WHERE lead_id = _a));

  -- Authorisation rows that must be refused outright.
  BEGIN
    INSERT INTO private.website_hello_pilot_grant (phone_hash, enabled_from, expires_at)
    VALUES (_hash, pg_catalog.now(), pg_catalog.now() + interval '31 minutes');
    _b := false;
  EXCEPTION WHEN check_violation THEN _b := true; END;
  r := r || jsonb_build_object('grant_longer_than_30_minutes_refused', _b);
  BEGIN
    INSERT INTO private.website_hello_pilot_grant (phone_hash, enabled_from, expires_at)
    VALUES (_old_hash, pg_catalog.now(), pg_catalog.now() + interval '10 minutes');
    _b := false;
  EXCEPTION WHEN insufficient_privilege THEN _b := true; END;
  r := r || jsonb_build_object('grant_for_recently_attempted_number_refused', _b);
  BEGIN
    INSERT INTO private.website_hello_pilot_grant (phone_hash, enabled_from, expires_at, consumed_at, consumed_lead)
    VALUES (_hash, pg_catalog.now(), pg_catalog.now() + interval '10 minutes', pg_catalog.now(), _a);
    _b := false;
  EXCEPTION WHEN insufficient_privilege THEN _b := true; END;
  r := r || jsonb_build_object('grant_cannot_start_used', _b);

  -- Mismatched, expired and not-yet-valid authorisations do nothing.
  INSERT INTO private.website_hello_pilot_grant (phone_hash, enabled_from, expires_at)
  VALUES (private.website_hello_hash('9000000004'), pg_catalog.now() - interval '4 minutes', pg_catalog.now() + interval '20 minutes');
  r := r || jsonb_build_object('mismatched_grant_nothing',
    public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL);
  DELETE FROM private.website_hello_pilot_grant;
  INSERT INTO private.website_hello_pilot_grant (phone_hash, enabled_from, expires_at)
  VALUES (_hash, pg_catalog.now() - interval '40 minutes', pg_catalog.now() - interval '11 minutes');
  r := r || jsonb_build_object('expired_grant_nothing',
    public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL);
  DELETE FROM private.website_hello_pilot_grant;
  INSERT INTO private.website_hello_pilot_grant (phone_hash, enabled_from, expires_at)
  VALUES (_hash, pg_catalog.now() + interval '1 minute', pg_catalog.now() + interval '20 minutes');
  r := r || jsonb_build_object('future_grant_nothing',
    public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL);
  DELETE FROM private.website_hello_pilot_grant;

  -- The valid authorisation, still refused unless today's history is exactly the two known failures.
  INSERT INTO private.website_hello_pilot_grant (phone_hash, enabled_from, expires_at)
  VALUES (_hash, pg_catalog.now() - interval '4 minutes', pg_catalog.now() + interval '20 minutes');
  BEGIN
    INSERT INTO private.website_hello_pilot_grant (id, phone_hash, enabled_from, expires_at)
    VALUES (true, _hash, pg_catalog.now(), pg_catalog.now() + interval '10 minutes');
    _b := false;
  EXCEPTION WHEN unique_violation THEN _b := true; END;
  r := r || jsonb_build_object('grant_is_a_singleton', _b);
  UPDATE private.website_hello_jobs SET reason = 'send_stale' WHERE lead_id = _f1;
  r := r || jsonb_build_object('other_failure_reason_nothing',
    public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL);
  UPDATE private.website_hello_jobs SET reason = 'provider_error' WHERE lead_id = _f1;
  r := r || jsonb_build_object('same_reason_twice_nothing',
    public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL);
  UPDATE private.website_hello_jobs SET reason = 'hello_window_expired', provider_id = 'synthetic-request-1' WHERE lead_id = _f1;
  r := r || jsonb_build_object('provider_reached_nothing',
    public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL);
  UPDATE private.website_hello_jobs SET provider_id = NULL, state = 'manual' WHERE lead_id = _f1;
  r := r || jsonb_build_object('not_in_review_nothing',
    public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL);
  UPDATE private.website_hello_jobs SET state = 'review' WHERE lead_id = _f1;
  INSERT INTO private.website_hello_jobs (lead_id, reference, phone_hash, opted_in, route, state, reason, attempted_at)
  VALUES (_f3, 'SK-00000000F003', _old_hash, true, 'nanci', 'review', 'provider_error', _today);
  r := r || jsonb_build_object('three_attempts_nothing',
    public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL);
  DELETE FROM public.leads WHERE id = _f3;
  DELETE FROM private.website_hello_jobs WHERE lead_id = _f2;
  r := r || jsonb_build_object('one_attempt_nothing',
    public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL);
  INSERT INTO private.website_hello_jobs (lead_id, reference, phone_hash, opted_in, route, state, reason, attempted_at)
  VALUES (_f2, 'SK-00000000F002', _old_hash, true, 'nanci', 'review', 'provider_error', _today);
  UPDATE private.website_hello_settings SET dispatch_enabled = false;
  r := r || jsonb_build_object('gate_off_with_grant_nothing',
    public.website_hello_wake_due(_a) IS NULL AND public.claim_website_hello_pilot() IS NULL);
  UPDATE private.website_hello_settings SET dispatch_enabled = true;
  r := r || jsonb_build_object('refusals_left_grant_and_job_untouched',
    (SELECT consumed_at IS NULL FROM private.website_hello_pilot_grant)
    AND (SELECT state = 'queued' AND attempted_at IS NULL FROM private.website_hello_jobs WHERE lead_id = _a)
    AND NOT EXISTS (SELECT FROM private.website_hello_wakes));

  -- The one extra pilot.
  _t := public.website_hello_wake_due(_a);
  _b := public.take_website_hello_wake(_t);
  r := r || jsonb_build_object('extra_pilot_wake', _t IS NOT NULL AND _b);
  r := r || jsonb_build_object('general_claim_still_respects_limit', public.claim_website_hello() IS NULL
    AND (SELECT consumed_at IS NULL FROM private.website_hello_pilot_grant));
  _claim := public.claim_website_hello_pilot();
  r := r || jsonb_build_object('extra_pilot_claimed_and_used_together',
    (_claim ->> 'lead_id')::uuid = _a AND _claim ->> 'action' = 'send' AND _claim ->> 'route' = 'nanci'
    AND _claim ->> 'phone' = _phone AND (_claim ->> 'lease') IS NOT NULL
    AND (SELECT consumed_at IS NOT NULL AND consumed_lead = _a FROM private.website_hello_pilot_grant)
    AND (SELECT state = 'sending' AND attempted_at IS NOT NULL FROM private.website_hello_jobs WHERE lead_id = _a));
  r := r || jsonb_build_object('worker_permission_check_holds',
    public.website_thread_permitted(_a, (_claim ->> 'lease')::uuid, 'pilot'));
  r := r || jsonb_build_object('no_second_use_while_in_flight',
    public.claim_website_hello_pilot() IS NULL AND public.website_hello_wake_due(_a) IS NULL);
  _b := public.finish_website_hello(_a, (_claim ->> 'lease')::uuid, 'review', NULL, NULL, NULL, 'provider_error');
  _c := (public.upsert_lead_with_dedup(_full_name => 'Synthetic Again', _email => 's6@example.invalid', _mobile_number => _phone,
    _lead_source_page => 'contact', _lead_source_type => 'contact_form', _insurance_flag => true,
    _metadata_json => jsonb_build_object('website_whatsapp', _ok)) ->> 'id')::uuid;
  r := r || jsonb_build_object('no_second_pilot_after_use', _b
    AND (SELECT state = 'queued' FROM private.website_hello_jobs WHERE lead_id = _c)
    AND public.website_hello_wake_due(_c) IS NULL AND public.claim_website_hello_pilot() IS NULL
    AND public.claim_website_hello() IS NULL AND NOT EXISTS (SELECT FROM private.website_hello_wakes)
    AND (SELECT count(*) = 3 FROM private.website_hello_jobs WHERE attempted_at IS NOT NULL));
  BEGIN UPDATE private.website_hello_pilot_grant SET consumed_at = NULL, consumed_lead = NULL; _b := false;
  EXCEPTION WHEN insufficient_privilege THEN _b := true; END;
  BEGIN UPDATE private.website_hello_pilot_grant SET expires_at = expires_at + interval '1 minute'; _b := false;
  EXCEPTION WHEN insufficient_privilege THEN _b := _b AND true; END;
  BEGIN DELETE FROM private.website_hello_pilot_grant; _b := false;
  EXCEPTION WHEN insufficient_privilege THEN _b := _b AND true; END;
  r := r || jsonb_build_object('used_grant_cannot_be_renewed_changed_or_removed', _b
    AND (SELECT count(*) = 1 FROM private.website_hello_pilot_grant));

  RAISE EXCEPTION 'PILOT_SQL_RESULTS % ALL_PASS=% COUNT=%', r,
    (SELECT bool_and(value = 'true'::jsonb) FROM jsonb_each(r)), (SELECT count(*) FROM jsonb_object_keys(r));
END
$test$;
