-- Private, single-use authorisation for one read-only access check of the website WhatsApp
-- worker. Separate from the dispatch wakes: it can never start, claim or finish a job.
-- No row is created here and no setting, gate, limit or existing grant is changed.

-- At most one pending authorisation, hash only, valid for at most 60 seconds.
CREATE TABLE private.website_hello_access_checks (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  nonce_hash text NOT NULL CHECK (nonce_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT website_hello_access_checks_window
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '60 seconds')
);
ALTER TABLE private.website_hello_access_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.website_hello_access_checks FROM PUBLIC, anon, authenticated, service_role;

-- True only while every website messaging gate is off and nothing is queued, in flight,
-- waiting on a lookup or holding a live wake.
CREATE FUNCTION private.website_hello_access_idle(_now timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT coalesce((SELECT s.dispatch_enabled IS FALSE AND s.mode = 'off' AND s.inbox_mode = 'off'
                     FROM private.website_hello_settings s WHERE s.id), false)
     AND NOT EXISTS (SELECT FROM private.website_hello_jobs j
                      WHERE j.state IN ('queued', 'sending', 'checking', 'waiting'))
     AND NOT EXISTS (SELECT FROM private.website_hello_inbox i
                      WHERE i.state IN ('queued', 'creating', 'verifying', 'waiting'))
     AND NOT EXISTS (SELECT FROM private.website_hello_wakes w
                      WHERE w.created_at > _now - interval '60 seconds');
$$;
REVOKE ALL ON FUNCTION private.website_hello_access_idle(timestamptz) FROM PUBLIC, anon, authenticated, service_role;

-- Database administrator only: no role is granted EXECUTE and the schema is private.
-- Returns the nonce once; only its hash is stored.
CREATE FUNCTION private.mint_website_hello_access_check()
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  _now timestamptz;
  _nonce text;
BEGIN
  -- Same lock as the job claims: a mint never interleaves with a claim or a wake.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim', 0));
  PERFORM FROM private.website_hello_settings WHERE id FOR SHARE;
  _now := pg_catalog.clock_timestamp();
  IF private.website_hello_access_idle(_now) IS NOT TRUE THEN
    RAISE EXCEPTION 'website messaging must be fully off and idle' USING ERRCODE = '42501';
  END IF;
  DELETE FROM private.website_hello_access_checks WHERE expires_at <= _now;
  IF EXISTS (SELECT FROM private.website_hello_access_checks) THEN
    RAISE EXCEPTION 'an access check is already pending' USING ERRCODE = '42501';
  END IF;
  -- Two version 4 identifiers: 244 random bits, 64 lowercase hex characters.
  _nonce := pg_catalog.replace(pg_catalog.gen_random_uuid()::text || pg_catalog.gen_random_uuid()::text, '-', '');
  INSERT INTO private.website_hello_access_checks (id, nonce_hash, created_at, expires_at)
  VALUES (true, private.website_hello_hash(_nonce), _now, _now + interval '60 seconds');
  RETURN _nonce;
END;
$$;
REVOKE ALL ON FUNCTION private.mint_website_hello_access_check() FROM PUBLIC, anon, authenticated, service_role;

-- Worker only: uses the authorisation once. A matching nonce is always removed, even when
-- it is refused because it expired or a gate is on.
CREATE FUNCTION public.take_website_hello_access_check(_nonce text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _now timestamptz;
  _expires timestamptz;
BEGIN
  IF (_nonce ~ '^[0-9a-f]{64}$') IS NOT TRUE THEN RETURN false; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim', 0));
  PERFORM FROM private.website_hello_settings WHERE id FOR SHARE;
  _now := pg_catalog.clock_timestamp();
  DELETE FROM private.website_hello_access_checks
   WHERE nonce_hash = private.website_hello_hash(_nonce)
  RETURNING expires_at INTO _expires;
  RETURN _expires IS NOT NULL AND _expires > _now AND private.website_hello_access_idle(_now) IS TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.take_website_hello_access_check(text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.take_website_hello_access_check(text) TO service_role;