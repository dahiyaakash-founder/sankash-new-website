-- My work: WhatsApp inbox 8102 and mail of the three groups only, from 1 December 2026 (India). Adds counts for the overview. Changes no row, role or switch.

-- 1. Direct mail can no longer be filed in scope by anything. Existing direct cases already have no source and stay stored, hidden and untouched.
ALTER TABLE public.work_cases DROP CONSTRAINT work_cases_source_key_check;
ALTER TABLE public.work_cases ADD CONSTRAINT work_cases_source_key_check CHECK (source_key IN ('whatsapp_8102','gmail_insurance','gmail_support','gmail_claims'));

-- 2. Overview counts. Runs with the caller's own rights over the same protected list the inbox uses, so a person's totals hold only what that person may open.
CREATE FUNCTION public.work_operations_overview() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH every AS MATERIALIZED (
    SELECT q.source_key, q.queue, q.state, q.owner_id, q.received_at, q.historic, q.state IN ('new','in_progress','waiting_customer') AS pending, (q.ambiguous OR q.queue = 'general') AS unsorted
    FROM public.work_queue q WHERE q.merged_into IS NULL AND q.received_at >= timestamptz '2026-12-01 00:00:00+05:30'
  ), c AS (SELECT * FROM every WHERE state <> 'suppressed')
  SELECT jsonb_build_object(
    'total', count(*), 'pending', count(*) FILTER (WHERE pending), 'completed', count(*) FILTER (WHERE state = 'resolved'), 'lost', count(*) FILTER (WHERE state = 'lost'),
    'new', count(*) FILTER (WHERE state = 'new'), 'in_progress', count(*) FILTER (WHERE state = 'in_progress'), 'waiting_customer', count(*) FILTER (WHERE state = 'waiting_customer'),
    'review', count(*) FILTER (WHERE pending AND unsorted), 'older_pending', count(*) FILTER (WHERE pending AND historic),
    'opted_out', (SELECT count(*) FROM every WHERE state = 'suppressed'),
    'ages', jsonb_build_object('day', count(*) FILTER (WHERE pending AND received_at > now() - interval '1 day'),
      'three', count(*) FILTER (WHERE pending AND received_at <= now() - interval '1 day' AND received_at > now() - interval '3 days'),
      'week', count(*) FILTER (WHERE pending AND received_at <= now() - interval '3 days' AND received_at > now() - interval '7 days'),
      'over', count(*) FILTER (WHERE pending AND received_at <= now() - interval '7 days')),
    'sources', COALESCE((SELECT jsonb_object_agg(source_key, x) FROM (SELECT source_key, jsonb_build_object('total', count(*), 'pending', count(*) FILTER (WHERE pending), 'completed', count(*) FILTER (WHERE state = 'resolved')) x FROM c GROUP BY 1) s), '{}'::jsonb),
    'queues', COALESCE((SELECT jsonb_object_agg(queue, x) FROM (SELECT queue, jsonb_build_object('total', count(*), 'pending', count(*) FILTER (WHERE pending), 'completed', count(*) FILTER (WHERE state = 'resolved')) x FROM c GROUP BY 1) s), '{}'::jsonb),
    'unassigned', count(*) FILTER (WHERE pending AND owner_id IS NULL),
    'owners', COALESCE((SELECT jsonb_agg(jsonb_build_object('owner_id', o.owner_id, 'name', p.full_name, 'pending', o.n) ORDER BY o.n DESC, o.owner_id)
      FROM (SELECT owner_id, count(*) n FROM c WHERE pending AND owner_id IS NOT NULL GROUP BY 1) o LEFT JOIN public.profiles p ON p.user_id = o.owner_id), '[]'::jsonb))
  FROM c
$$;
REVOKE EXECUTE ON FUNCTION public.work_operations_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_operations_overview() TO authenticated;

-- 3. How far each reader has got, for every active Ops user: dates and yes/no only. No message or person counts, positions, errors or addresses.
CREATE FUNCTION public.work_coverage() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN public.is_ops_member(auth.uid()) AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = auth.uid() AND p.status = 'active') THEN (
    SELECT jsonb_object_agg(s.key, jsonb_build_object(
      'on', s.enabled AND s.connected AND (SELECT w.workers_enabled FROM public.work_settings w WHERE w.id), 'last_read', s.last_good_sync_at,
      'partial', s.last_error IN ('whatsapp_report_incomplete','binding_needs_review','more_pages_pending'), 'failed', s.last_error IS NOT NULL AND s.last_error NOT IN ('whatsapp_report_incomplete','binding_needs_review','more_pages_pending','older_mail_paused','mail_gone_review'),
      'earlier', CASE
        WHEN s.key = 'gmail_stream' THEN CASE WHEN s.j->>'v' IS DISTINCT FROM '3' THEN 'waiting' WHEN s.j->>'done' = 'true' THEN 'done' ELSE 'reading' END
        WHEN s.j->'history' IS NULL THEN 'waiting' WHEN s.j->'history'->>'blocked' IS NOT NULL THEN 'blocked'
        WHEN (s.j->'history'->>'from')::date > (now() AT TIME ZONE 'Asia/Kolkata')::date - 1 THEN 'done' ELSE 'reading' END,
      'read_to', CASE WHEN s.key = 'gmail_stream' THEN CASE WHEN s.j->>'v' = '3' THEN to_timestamp((s.j->>'old')::bigint) END ELSE ((s.j->'history'->>'from')::date)::timestamp AT TIME ZONE 'Asia/Kolkata' END,
      'first_found', s.j->'history'->>'first', 'missing', s.j->'history'->'gaps' IS NOT NULL OR s.j->'history'->'lost' IS NOT NULL))
    FROM (SELECT w.*, CASE WHEN w.sync_cursor LIKE '{%' THEN w.sync_cursor::jsonb END AS j FROM public.work_sources w WHERE w.key IN ('whatsapp_8102','gmail_stream')) s) END
$$;
REVOKE EXECUTE ON FUNCTION public.work_coverage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_coverage() TO authenticated;
