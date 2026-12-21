-- Synthetic, self-cancelling check of the private access-check authorisation.
-- Run with a privileged connection on an isolated database only. Every row it
-- creates is rolled back by the final exception, which carries the results
-- (booleans only; no nonce or identifier is printed).
DO $test$
DECLARE
  r jsonb := '{}'::jsonb;
  _mint text := 'private.mint_website_hello_access_check()';
  _take text := 'public.take_website_hello_access_check(text)';
  _idle text := 'private.website_hello_access_idle(timestamptz)';
  _tbl text := 'private.website_hello_access_checks';
  _n text; _n2 text; _b boolean; _before jsonb; _acl jsonb; _wake text := pg_catalog.gen_random_uuid()::text;
BEGIN
  IF EXISTS (SELECT FROM private.website_hello_jobs) OR EXISTS (SELECT FROM private.website_hello_wakes)
     OR EXISTS (SELECT FROM private.website_hello_access_checks)
     OR (SELECT dispatch_enabled OR mode <> 'off' OR inbox_mode <> 'off' FROM private.website_hello_settings WHERE id) THEN
    RAISE EXCEPTION 'fixture: refuse to run on a database with website jobs, wakes or an open gate';
  END IF;
  -- An isolated database may start without the settings row: that alone must fail closed.
  IF NOT EXISTS (SELECT FROM private.website_hello_settings WHERE id) THEN
    BEGIN PERFORM private.mint_website_hello_access_check(); _b := false;
    EXCEPTION WHEN insufficient_privilege THEN _b := true; END;
    r := r || jsonb_build_object('missing_settings_fail_closed', _b
      AND NOT public.take_website_hello_access_check(pg_catalog.repeat('a', 64)));
    INSERT INTO private.website_hello_settings (id, mode) VALUES (true, 'off');
  END IF;
  SELECT pg_catalog.to_jsonb(s) INTO _before FROM private.website_hello_settings s WHERE s.id;
  SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c.relacl::text) ORDER BY c.relname) INTO _acl
    FROM pg_catalog.pg_class c WHERE c.relnamespace = 'private'::regnamespace AND c.relname <> 'website_hello_access_checks';

  r := r || jsonb_build_object('take_is_service_role_only',
    pg_catalog.has_function_privilege('service_role', _take, 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('anon', _take, 'EXECUTE')
    AND NOT pg_catalog.has_function_privilege('authenticated', _take, 'EXECUTE')
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) x
                     WHERE p.oid = _take::regprocedure AND x.grantee = 0)
    AND (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] FROM pg_catalog.pg_proc p WHERE p.oid = _take::regprocedure));
  r := r || jsonb_build_object('mint_and_helper_closed_to_every_app_role',
    (SELECT bool_and(NOT pg_catalog.has_function_privilege(g, f, 'EXECUTE'))
       FROM pg_catalog.unnest(ARRAY[_mint, _idle]) f, pg_catalog.unnest(ARRAY['anon', 'authenticated', 'service_role']) g)
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) x
                     WHERE p.oid IN (_mint::regprocedure, _idle::regprocedure) AND x.grantee = 0)
    AND (SELECT NOT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = _mint::regprocedure)
    AND NOT pg_catalog.has_schema_privilege('anon', 'private', 'USAGE')
    AND NOT pg_catalog.has_schema_privilege('authenticated', 'private', 'USAGE'));
  r := r || jsonb_build_object('table_locked',
    (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = _tbl::regclass)
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_policy p WHERE p.polrelid = _tbl::regclass)
    AND (SELECT bool_and(NOT pg_catalog.has_table_privilege(g, _tbl, p))
           FROM pg_catalog.unnest(ARRAY['anon', 'authenticated', 'service_role']) g,
                pg_catalog.unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p)
    AND NOT EXISTS (SELECT FROM pg_catalog.pg_class c, pg_catalog.aclexplode(c.relacl) x
                     WHERE c.oid = _tbl::regclass AND x.grantee = 0));

  -- Mint: high entropy, hash only, 60 seconds at most, one at a time.
  _n := private.mint_website_hello_access_check();
  r := r || jsonb_build_object('nonce_is_64_hex_and_stored_hashed_only',
    _n ~ '^[0-9a-f]{64}$'
    AND (SELECT count(*) = 1 AND bool_and(nonce_hash = private.website_hello_hash(_n) AND nonce_hash <> _n
           AND expires_at - created_at <= interval '60 seconds' AND expires_at > pg_catalog.clock_timestamp())
           FROM private.website_hello_access_checks));
  BEGIN _n2 := private.mint_website_hello_access_check(); _b := false;
  EXCEPTION WHEN insufficient_privilege THEN _b := true; END;
  r := r || jsonb_build_object('only_one_pending', _b AND (SELECT count(*) = 1 FROM private.website_hello_access_checks));
  BEGIN UPDATE private.website_hello_access_checks SET expires_at = created_at + interval '61 seconds'; _b := false;
  EXCEPTION WHEN check_violation THEN _b := true; END;
  r := r || jsonb_build_object('window_cannot_exceed_60s', _b);

  -- Invalid, malformed and cross-purpose values never succeed and never burn the pending one.
  r := r || jsonb_build_object('wrong_or_malformed_refused',
    NOT public.take_website_hello_access_check(NULL) AND NOT public.take_website_hello_access_check('')
    AND NOT public.take_website_hello_access_check(pg_catalog.upper(_n))
    AND NOT public.take_website_hello_access_check(_n || '0')
    AND NOT public.take_website_hello_access_check(pg_catalog.repeat('a', 64))
    AND NOT public.take_website_hello_access_check(private.website_hello_hash(_n))
    AND (SELECT count(*) = 1 FROM private.website_hello_access_checks));
  r := r || jsonb_build_object('nonce_is_not_a_wake', NOT public.take_website_hello_wake(_n)
    AND (SELECT count(*) = 1 FROM private.website_hello_access_checks));
  INSERT INTO private.website_hello_wakes (token_hash, created_at)
  VALUES (private.website_hello_hash(_wake), pg_catalog.clock_timestamp() - interval '61 seconds');
  r := r || jsonb_build_object('wake_is_not_a_nonce', NOT public.take_website_hello_access_check(_wake)
    AND (SELECT count(*) = 1 FROM private.website_hello_wakes));
  DELETE FROM private.website_hello_wakes;

  -- Single use, then replay refused.
  r := r || jsonb_build_object('used_once', public.take_website_hello_access_check(_n)
    AND NOT EXISTS (SELECT FROM private.website_hello_access_checks));
  r := r || jsonb_build_object('replay_refused', NOT public.take_website_hello_access_check(_n));

  -- Expired: refused and removed.
  _n := private.mint_website_hello_access_check();
  UPDATE private.website_hello_access_checks
     SET created_at = created_at - interval '61 seconds', expires_at = expires_at - interval '61 seconds';
  r := r || jsonb_build_object('expired_refused', NOT public.take_website_hello_access_check(_n)
    AND NOT EXISTS (SELECT FROM private.website_hello_access_checks));
  -- An expired leftover does not block a new mint.
  INSERT INTO private.website_hello_access_checks (nonce_hash, created_at, expires_at)
  VALUES (pg_catalog.repeat('0', 64), pg_catalog.clock_timestamp() - interval '2 minutes', pg_catalog.clock_timestamp() - interval '1 minute');
  _n := private.mint_website_hello_access_check();
  r := r || jsonb_build_object('expired_leftover_replaced', (SELECT count(*) = 1 FROM private.website_hello_access_checks));

  -- A live wake blocks both use and mint; the matching nonce is still spent.
  INSERT INTO private.website_hello_wakes (token_hash) VALUES (private.website_hello_hash(_wake));
  r := r || jsonb_build_object('live_wake_blocks_use', NOT public.take_website_hello_access_check(_n)
    AND NOT EXISTS (SELECT FROM private.website_hello_access_checks));
  BEGIN _n := private.mint_website_hello_access_check(); _b := false;
  EXCEPTION WHEN insufficient_privilege THEN _b := true; END;
  r := r || jsonb_build_object('live_wake_blocks_mint', _b);
  DELETE FROM private.website_hello_wakes;

  -- Each gate alone blocks use of an already minted nonce, and blocks minting.
  _b := true;
  FOR _n2 IN SELECT pg_catalog.unnest(ARRAY[
    'dispatch_enabled = true', 'mode = ''pilot''', 'mode = ''live''', 'inbox_mode = ''pilot''', 'inbox_mode = ''live''']) LOOP
    _n := private.mint_website_hello_access_check();
    EXECUTE 'UPDATE private.website_hello_settings SET ' || _n2 || ' WHERE id';
    _b := _b AND NOT public.take_website_hello_access_check(_n)
      AND NOT EXISTS (SELECT FROM private.website_hello_access_checks);
    BEGIN PERFORM private.mint_website_hello_access_check(); _b := false;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    UPDATE private.website_hello_settings SET dispatch_enabled = false, mode = 'off', inbox_mode = 'off' WHERE id;
  END LOOP;
  r := r || jsonb_build_object('any_open_gate_blocks_use_and_mint', _b);

  -- App roles cannot call the mint or read the table; anon cannot call the consume RPC.
  _n := private.mint_website_hello_access_check();
  _b := true;
  FOREACH _n2 IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    BEGIN EXECUTE 'SET LOCAL ROLE ' || _n2; PERFORM private.mint_website_hello_access_check(); _b := false;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
    BEGIN EXECUTE 'SET LOCAL ROLE ' || _n2; PERFORM FROM private.website_hello_access_checks; _b := false;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
  END LOOP;
  FOREACH _n2 IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    BEGIN EXECUTE 'SET LOCAL ROLE ' || _n2; PERFORM public.take_website_hello_access_check(_n); _b := false;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    RESET ROLE;
  END LOOP;
  r := r || jsonb_build_object('app_roles_refused', _b AND (SELECT count(*) = 1 FROM private.website_hello_access_checks));
  SET LOCAL ROLE service_role;
  _b := public.take_website_hello_access_check(_n);
  RESET ROLE;
  r := r || jsonb_build_object('service_role_can_use_once', _b AND NOT EXISTS (SELECT FROM private.website_hello_access_checks));

  -- Nothing else moved: settings, other private grants, jobs and wakes.
  r := r || jsonb_build_object('no_side_effects',
    (SELECT pg_catalog.to_jsonb(s) = _before FROM private.website_hello_settings s WHERE s.id)
    AND _acl IS NOT DISTINCT FROM (SELECT pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c.relacl::text) ORDER BY c.relname)
          FROM pg_catalog.pg_class c WHERE c.relnamespace = 'private'::regnamespace AND c.relname <> 'website_hello_access_checks')
    AND NOT EXISTS (SELECT FROM private.website_hello_jobs) AND NOT EXISTS (SELECT FROM private.website_hello_wakes)
    AND public.claim_website_hello() IS NULL AND public.claim_website_hello_pilot() IS NULL);

  RAISE EXCEPTION 'ACCESS_SQL_RESULTS % ALL_PASS=% COUNT=%', r,
    (SELECT bool_and(value = 'true'::jsonb) FROM jsonb_each(r)), (SELECT count(*) FROM jsonb_object_keys(r));
END
$test$;
