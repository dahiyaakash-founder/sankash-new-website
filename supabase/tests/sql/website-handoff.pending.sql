-- NOT YET EXECUTED. Written for migration 0014 (pilot handoff). Run only as the database
-- owner on a disposable copy with no website jobs. Synthetic rows only; no provider is
-- contacted and everything is rolled back.
BEGIN;
DO $test$
DECLARE
  _staff uuid := pg_catalog.gen_random_uuid();
  _hash text := private.website_hello_hash('9000000003');
  _lead uuid;
  _send uuid := pg_catalog.gen_random_uuid();
  _lease uuid;
  _meta text := 'wamid.SyntheticHandoff01==';
  _now timestamptz;
  _note jsonb;
  _text text;
BEGIN
  IF EXISTS (SELECT FROM private.website_hello_jobs) OR EXISTS (SELECT FROM private.website_hello_handoff_optin)
     OR (SELECT dispatch_enabled OR mode <> 'off' OR inbox_mode <> 'off' FROM private.website_hello_settings WHERE id) THEN
    RAISE EXCEPTION 'fixture: refuse to run on a database with website jobs or an open gate';
  END IF;

  -- Authorisation: owner only, off and idle only, one at a time, 30 minutes at most.
  ASSERT NOT has_function_privilege('service_role', 'private.authorize_website_hello_handoff(text, integer)', 'EXECUTE'), 'owner only';
  BEGIN PERFORM private.authorize_website_hello_handoff(_hash, 31); ASSERT false, 'window too long';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM private.authorize_website_hello_handoff(_hash, 30);
  BEGIN PERFORM private.authorize_website_hello_handoff(_hash, 5); ASSERT false, 'second authorisation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- Fixture only: one transaction has one start time, so move the authorisation back.
  UPDATE private.website_hello_handoff_optin SET created_at = created_at - interval '2 minutes',
    expires_at = expires_at - interval '2 minutes' WHERE id;

  UPDATE private.website_hello_settings SET dispatch_enabled = true, mode = 'pilot', inbox_mode = 'off',
    daily_limit = 1, enabled_from = pg_catalog.clock_timestamp() - interval '1 minute', pilot_hash = _hash WHERE id;
  BEGIN PERFORM private.authorize_website_hello_handoff(_hash, 5); ASSERT false, 'authorised while on';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  INSERT INTO auth.users (id, instance_id, aud, role, email)
    VALUES (_staff, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'handoff-check@example.com');
  INSERT INTO public.profiles (user_id, full_name, status) VALUES (_staff, 'Synthetic Staff', 'active')
    ON CONFLICT DO NOTHING;
  INSERT INTO public.user_roles (user_id, role) VALUES (_staff, 'team_member') ON CONFLICT DO NOTHING;
  INSERT INTO private.website_hello_owner_bindings (agent_id, staff_id, enabled_from)
    VALUES (630633, _staff, pg_catalog.clock_timestamp() - interval '2 minutes');
  INSERT INTO public.leads (full_name, mobile_number, email, message, lead_source_type, lead_source_page,
      audience_type, insurance_flag, assigned_to, metadata_json)
    VALUES ('Synthetic <b>Tester</b>', '9000000003', 'tester@example.com',
      E'Cover for two\u200B travellers.\nSchengen, 10 days.', 'contact_form', 'contact', 'traveler', true, _staff,
      '{"website_whatsapp":{"version":"website_enquiry_v1","granted":true}}')
    RETURNING id INTO _lead;
  ASSERT (SELECT state = 'queued' AND route = 'nanci' FROM private.website_hello_jobs WHERE lead_id = _lead), 'queued';

  -- A live authorisation blocks anything that is not the exact leased job.
  ASSERT public.website_hello_handoff_arm(_lead, _send) = 'blocked', 'not leased yet';
  UPDATE private.website_hello_jobs SET state = 'sending', lease = _send,
    leased_at = pg_catalog.clock_timestamp(), attempted_at = pg_catalog.clock_timestamp() WHERE lead_id = _lead;
  ASSERT public.website_hello_handoff_arm(_lead, pg_catalog.gen_random_uuid()) = 'blocked', 'wrong lease';
  ASSERT public.website_hello_handoff_begin(_lead, 'synthetic-req-01') IS NULL, 'begin before arm';
  ASSERT public.website_hello_handoff_arm(_lead, _send) = 'armed', 'arm';
  ASSERT public.website_hello_handoff_arm(_lead, _send) = 'none', 'authorisation is single use';
  ASSERT public.website_hello_handoff_begin(_lead, 'synthetic-req-01') IS NULL, 'begin before acceptance';
  ASSERT public.finish_website_hello(_lead, _send, 'accepted', 'synthetic-req-01', NULL, NULL, 'await_ticket'), 'accept';
  ASSERT public.website_hello_handoff_begin(_lead, 'synthetic-req-02') IS NULL, 'another request id';
  _lease := public.website_hello_handoff_begin(_lead, 'synthetic-req-01');
  ASSERT _lease IS NOT NULL, 'begin';
  ASSERT public.website_hello_handoff_begin(_lead, 'synthetic-req-01') IS NULL, 'begin once';
  ASSERT public.website_hello_handoff_permitted(_lead, _lease), 'permitted';
  ASSERT NOT public.website_hello_handoff_permitted(_lead, pg_catalog.gen_random_uuid()), 'wrong lease';

  -- Proof order: receipt, then reply, then the one write.
  _now := pg_catalog.clock_timestamp();
  ASSERT NOT public.website_hello_handoff_reply(_lead, _lease, 'meta_quote', _meta, _now), 'reply before receipt';
  ASSERT NOT public.website_hello_handoff_mark_put(_lead, _lease, 4242), 'write before proof';
  ASSERT NOT public.website_hello_handoff_receipt(_lead, _lease, 'sent', _meta, _now), 'not delivered';
  ASSERT NOT public.website_hello_handoff_receipt(_lead, _lease, 'delivered', 'not-a-meta-id', _now), 'no Meta ID';
  ASSERT public.website_hello_handoff_receipt(_lead, _lease, 'delivered', _meta, NULL), 'receipt without send time';
  ASSERT NOT public.website_hello_handoff_receipt(_lead, _lease, 'delivered', 'wamid.SyntheticHandoff02==', NULL), 'second Meta ID';
  ASSERT NOT public.website_hello_handoff_reply(_lead, _lease, 'template_quote_time', NULL, _now), 'fallback without send time';
  ASSERT NOT public.website_hello_handoff_reply(_lead, _lease, 'template_quote_time', _meta, _now), 'fallback never carries a Meta ID';
  ASSERT NOT public.website_hello_handoff_reply(_lead, _lease, 'meta_quote', 'wamid.SyntheticHandoff02==', _now), 'wrong quote';
  ASSERT NOT public.website_hello_handoff_reply(_lead, _lease, 'meta_quote', _meta, _now + interval '1 hour'), 'future reply';
  ASSERT NOT public.website_hello_handoff_finish(_lead, _lease, 'already_owned', 'x', 4242), 'owner before reply';
  ASSERT public.website_hello_handoff_reply(_lead, _lease, 'meta_quote', _meta, _now), 'reply';

  -- Gates are re-read: off blocks the write, on restores it. A STOP blocks it for good.
  UPDATE private.website_hello_settings SET dispatch_enabled = false WHERE id;
  ASSERT NOT public.website_hello_handoff_mark_put(_lead, _lease, 4242), 'gate off';
  UPDATE private.website_hello_settings SET dispatch_enabled = true WHERE id;
  ASSERT NOT public.website_hello_handoff_finish(_lead, _lease, 'owner_assigned', 'x', 4242), 'assigned without write';
  ASSERT public.website_hello_handoff_mark_put(_lead, _lease, 4242), 'write once';
  ASSERT NOT public.website_hello_handoff_mark_put(_lead, _lease, 4242), 'write twice';
  ASSERT NOT public.website_hello_handoff_finish(_lead, _lease, 'already_owned', 'x', 4242), 'already owned after write';
  ASSERT NOT public.website_hello_handoff_finish(_lead, _lease, 'owner_assigned', 'x', 4243), 'other ticket';
  ASSERT NOT EXISTS (SELECT FROM private.website_hello_note_outbox), 'no note request before the owner is confirmed';
  ASSERT public.website_hello_handoff_finish(_lead, _lease, 'owner_assigned', 'x', 4242), 'finish';
  ASSERT NOT public.website_hello_handoff_finish(_lead, _lease, 'review', 'late', NULL), 'finish twice';
  ASSERT (SELECT state <> 'assigned' AND agent_id IS NULL AND channel_id IS NULL
            FROM private.website_hello_jobs WHERE lead_id = _lead), 'job untouched';
  ASSERT NOT EXISTS (SELECT FROM private.website_hello_v5_proof WHERE lead_id = _lead), 'no signed-receipt proof written';
  ASSERT (private.website_hello_handoff_status(_lead) ->> 'note') = 'pending', 'note pending';

  -- Note request: owner only, exact lead and ticket, once, read-back required.
  ASSERT NOT has_function_privilege('service_role', 'private.claim_website_hello_note(uuid, bigint)', 'EXECUTE'), 'claim owner only';
  ASSERT private.claim_website_hello_note(_lead, 4243) IS NULL, 'other ticket';
  ASSERT (SELECT pg_catalog.count(*) = 3 AND pg_catalog.bool_and(c.column_name NOT IN ('text', 'phone', 'name', 'email'))
            FROM information_schema.columns c WHERE c.table_schema = 'private' AND c.table_name = 'website_hello_note_outbox'
             AND c.column_name IN ('lead_id', 'channel_id', 'text_hash')), 'no customer content column';
  _note := private.claim_website_hello_note(_lead, 4242);
  _text := _note #>> '{content,text}';
  ASSERT (_note - 'content') = '{"type":"note","chat_id":4242,"message_type":"text","new_state":"open"}'::jsonb, 'strict payload';
  ASSERT ((_note -> 'content') - 'text') = '{"attachment":[],"mentioned_agent_id":[]}'::jsonb, 'strict content';
  ASSERT _text LIKE E'🟠 WEBSITE LEAD · TRAVEL INSURANCE · DIRECT CUSTOMER\nINTERNAL TEST ONLY · No call, reply or follow-up.\n%', 'header';
  ASSERT _text LIKE '%Synthetic b Tester /b · +919000000003 · tester@example.com%', 'contact, sanitised';
  ASSERT _text LIKE '%Customer request — “Cover for two travellers. Schengen, 10 days.”%', 'full request, sanitised';
  ASSERT _text ~ 'Assigned to Nanci · SK-[0-9A-F]{12} \(staff only\)$', 'owner and staff-only reference';
  ASSERT _text !~ '[<>]', 'no markup';
  ASSERT private.claim_website_hello_note(_lead, 4242) IS NULL, 'claimed once';
  ASSERT (private.website_hello_handoff_status(_lead) ->> 'note') = 'claimed', 'claimed';
  ASSERT private.confirm_website_hello_note(_lead, 4243, 'verified', _text) IS NULL, 'confirm other ticket';
  ASSERT private.confirm_website_hello_note(_lead, 4242, 'verified', _text) = 'verified', 'read back';
  ASSERT private.confirm_website_hello_note(_lead, 4242, 'failed', NULL) IS NULL, 'closed once';

  -- A wrong read-back is uncertain, never verified and never retried.
  UPDATE private.website_hello_note_outbox SET state = 'claimed', finished_at = NULL, reason = NULL WHERE lead_id = _lead;
  ASSERT private.confirm_website_hello_note(_lead, 4242, 'verified', _text || ' ') = 'uncertain', 'mismatch';
  ASSERT private.claim_website_hello_note(_lead, 4242) IS NULL, 'never claimed again';

  -- STOP or an expired request closes the note path.
  UPDATE private.website_hello_note_outbox SET state = 'pending', claimed_at = NULL, text_hash = NULL,
    finished_at = NULL, reason = NULL WHERE lead_id = _lead;
  PERFORM public.suppress_website_hello('9000000003');
  ASSERT private.claim_website_hello_note(_lead, 4242) IS NULL, 'STOP';
  RAISE NOTICE 'pilot handoff guard: all assertions passed';
END
$test$;
ROLLBACK;
