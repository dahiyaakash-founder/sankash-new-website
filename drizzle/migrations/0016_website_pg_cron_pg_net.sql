-- Approved extensions only. No schedule, no request, no grants, no data change.
DO $$
BEGIN
  IF EXISTS (SELECT FROM private.website_hello_settings WHERE dispatch_enabled OR mode<>'off' OR inbox_mode<>'off')
    THEN RAISE EXCEPTION 'Stop website dispatch before installing extensions'; END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
DO $$
BEGIN
  IF EXISTS (SELECT FROM private.website_hello_settings WHERE dispatch_enabled OR mode<>'off' OR inbox_mode<>'off')
    THEN RAISE EXCEPTION 'Website dispatch changed during install'; END IF;
END $$;