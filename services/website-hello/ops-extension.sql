-- Operator-reviewed, after the isolated Lovable draft migrations 0006–0008.
-- This script grants NO staff access on installation. No default binding.
-- It does not enable pg_net, pg_cron, ticket creation or WhatsApp.
BEGIN;
CREATE TABLE private.website_hello_owner_bindings (
  agent_id integer PRIMARY KEY CHECK (agent_id IN (630635,630640,630633,631180)),
  staff_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled_from timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE private.website_hello_owner_bindings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.website_hello_owner_bindings FROM PUBLIC, anon, authenticated, service_role;

-- Only the Edge function calls this with the server-verified staff UUID. It
-- must independently recheck the current open Hello ticket and exact owner.
CREATE FUNCTION public.website_hello_callback(_staff uuid, _ref text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT pg_catalog.jsonb_build_object(
    'agent',i.agent_id,'channel',i.channel_id,'route',j.route,'reference',j.reference,
    'phone',CASE WHEN j.phone_hash IS NOT NULL THEN private.website_hello_phone(l.mobile_number) END,
    'email',CASE WHEN j.phone_hash IS NULL AND public.can_view_lead(_staff,l.assigned_to) THEN l.email END,
    'destination',CASE WHEN l.lead_source_type::text = 'traveler_emi_enquiry'
                   THEN pg_catalog.left(l.metadata_json->>'enquiry_destination',60) END,
    'month',pg_catalog.left(l.metadata_json->>'enquiry_travel_month',15),
    'budget',pg_catalog.left(l.metadata_json->>'enquiry_budget_label',45),
    'source',CASE WHEN l.lead_source_type::text='contact_form' AND l.insurance_flag IS NOT TRUE
          AND l.metadata_json->>'website_intent'='agent_onboarding' THEN 'agent_onboarding'
          ELSE l.lead_source_type::text END,
    'can_view', public.can_view_lead(_staff,l.assigned_to),
    'lead_id',CASE WHEN public.can_view_lead(_staff,l.assigned_to) THEN j.lead_id END)
  FROM private.website_hello_jobs j
  JOIN private.website_hello_inbox i ON i.lead_id=j.lead_id
  JOIN public.leads l ON l.id=j.lead_id
  JOIN private.website_hello_owner_bindings b ON b.agent_id=i.agent_id AND b.staff_id=_staff
  JOIN public.profiles p ON p.user_id=_staff
  JOIN private.website_hello_settings s ON s.id
  WHERE j.reference=_ref AND _ref ~ '^SK-[0-9A-F]{12}$'
    AND s.dispatch_enabled AND s.inbox_mode='live' AND i.created_at >= s.inbox_enabled_from
    AND i.created_at >= b.enabled_from AND i.created_at > pg_catalog.now()-interval '7 days'
    AND i.state='assigned' AND i.channel_id IS NOT NULL
    AND j.route = CASE i.agent_id WHEN 630635 THEN 'jaya' WHEN 630640 THEN 'shibani' WHEN 630633 THEN 'nanci' WHEN 631180 THEN 'ayushi' END
    AND p.status::text='active' AND public.is_ops_member(_staff)
    AND l.import_batch_id IS NULL AND l.outcome::text='open' AND l.closed_at IS NULL
    AND l.status::text NOT IN ('converted','closed_lost')
    AND coalesce(l.stage::text,'') NOT IN ('won','lost','archived')
    AND private.website_hello_hash(private.website_hello_phone(l.mobile_number)) IS NOT DISTINCT FROM j.phone_hash
    AND (j.phone_hash IS NOT NULL OR public.can_view_lead(_staff,l.assigned_to))
    AND NOT EXISTS (SELECT 1 FROM private.website_hello_stops st WHERE st.phone_hash = j.phone_hash)
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.website_hello_callback(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_callback(uuid,text) TO service_role;

-- A deployment administrator can install the rescue timer once the required
-- extensions and project-specific target URL have been independently verified.
CREATE FUNCTION private.install_website_hello_cron()
RETURNS bigint LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_extension WHERE extname='pg_net') OR
     NOT EXISTS (SELECT FROM pg_catalog.pg_extension WHERE extname='pg_cron') THEN
    RAISE EXCEPTION 'pg_net and pg_cron must be enabled first';
  END IF;
  RETURN cron.schedule('website-hello-due-jobs','* * * * *','select private.kick_website_hello()');
END;
$$;
REVOKE ALL ON FUNCTION private.install_website_hello_cron() FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
