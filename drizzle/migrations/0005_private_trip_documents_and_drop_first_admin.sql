-- 1. Caller-only check: may the signed-in employee read this stored document?
--    Runs with definer rights so the *original* owning lead is found regardless of
--    which leads the caller can see; access is still decided by can_view_lead for the caller.
CREATE FUNCTION private.current_user_can_read_trip_document(_bucket text, _name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL
    AND _bucket IS NOT NULL
    AND _name IS NOT NULL
    AND private.current_profile_is_active()
    AND public.is_ops_member((SELECT auth.uid()))
    AND CASE _bucket
      WHEN 'lead-attachments' THEN
        EXISTS (
          SELECT 1
          FROM public.lead_attachments a
          JOIN public.leads l ON l.id = a.lead_id
          WHERE a.storage_path = _name
            -- same lead folder, exactly one file name beneath it
            AND pg_catalog.left(_name, 37) = a.lead_id::text || '/'
            AND pg_catalog.substr(_name, 38) ~ '^[^/\\[:cntrl:]]{1,255}$'
            AND pg_catalog.substr(_name, 38) NOT IN ('.', '..')
            AND public.can_view_lead((SELECT auth.uid()), l.assigned_to)
        )
      WHEN 'quote-files' THEN
        _name ~ '^[^/\\[:cntrl:]]{1,255}$'
        AND _name NOT IN ('.', '..')
        AND coalesce((
          -- only the first lead that referenced this exact file decides access
          SELECT public.can_view_lead((SELECT auth.uid()), l.assigned_to)
          FROM public.leads l
          WHERE l.quote_file_url IN (
            'quote:' || _name,
            'https://getrckogktmhklqtsjmu.supabase.co/storage/v1/object/public/quote-files/' || _name,
            'https://c--1a153cfa-0f25-4006-8564-64fa3ad6a462-prod.lovable.cloud/storage/v1/object/public/quote-files/' || _name
          )
          ORDER BY l.created_at, l.id
          LIMIT 1
        ), false)
      ELSE false
    END;
$$;

REVOKE ALL ON FUNCTION private.current_user_can_read_trip_document(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.current_user_can_read_trip_document(text, text) TO authenticated;

-- 2. Stored documents: no public reads. Guest uploads (INSERT) are left as they are.
DROP POLICY IF EXISTS "Anyone can view lead attachments" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can view quote files" ON storage.objects;

CREATE POLICY "Active staff can read documents of visible leads"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id IN ('lead-attachments', 'quote-files')
    AND private.current_user_can_read_trip_document(bucket_id, name)
  );

-- 3. Attachment records: guests register through register_trip_attachment only.
DROP POLICY IF EXISTS "Anon can insert attachments" ON public.lead_attachments;
DROP POLICY IF EXISTS "Ops members can insert attachments" ON public.lead_attachments;

CREATE POLICY "Active staff can attach to visible leads"
  ON public.lead_attachments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT private.current_profile_is_active())
    AND (SELECT public.is_ops_member((SELECT auth.uid())))
    AND pg_catalog.left(storage_path, 37) = lead_id::text || '/'
    AND pg_catalog.substr(storage_path, 38) ~ '^[^/\\[:cntrl:]]{1,255}$'
    AND pg_catalog.substr(storage_path, 38) NOT IN ('.', '..')
    AND EXISTS (
      SELECT 1
      FROM public.leads l
      WHERE l.id = lead_attachments.lead_id
        AND public.can_view_lead((SELECT auth.uid()), l.assigned_to)
    )
  );

-- 4. Remove the retired, unused first-admin placeholder. No CASCADE.
DROP FUNCTION IF EXISTS public.bootstrap_first_admin(uuid) RESTRICT;