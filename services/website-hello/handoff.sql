-- Insurance pilot only: one explicitly authorised handoff after the first accepted template.
-- Additive. It creates no row, changes no setting, gate, limit, lead, job, existing grant,
-- schedule or trigger, and makes no network call. Without an authorisation row every routine
-- here answers "none", "false" or NULL and the existing behaviour is unchanged.
DO $guard$
BEGIN
  IF EXISTS (SELECT FROM private.website_hello_settings WHERE id AND
      (dispatch_enabled OR mode <> 'off' OR inbox_mode <> 'off')) THEN
    RAISE EXCEPTION 'Pause dispatch before installing the pilot handoff';
  END IF;
END
$guard$;

-- The single authorisation: one number (hash only), at most 30 minutes, one job.
CREATE TABLE private.website_hello_handoff_optin (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  phone_hash text NOT NULL CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  consumed_lead uuid,
  CONSTRAINT website_hello_handoff_optin_window
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 minutes'),
  CONSTRAINT website_hello_handoff_optin_use CHECK ((consumed_at IS NULL) = (consumed_lead IS NULL))
);
ALTER TABLE private.website_hello_handoff_optin ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.website_hello_handoff_optin FROM PUBLIC, anon, authenticated, service_role;

-- One row per lead, ever. It holds hashes, times and states only, never customer content.
-- It never marks the job as handed over and never writes to the signed-receipt proof table.
CREATE TABLE private.website_hello_handoffs (
  lead_id uuid PRIMARY KEY REFERENCES private.website_hello_jobs(lead_id) ON DELETE CASCADE,
  armed_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  provider_id text CHECK (provider_id ~ '^[A-Za-z0-9_.:-]{6,64}$'),
  accepted_at timestamptz,
  lease uuid,
  started_at timestamptz,
  state text NOT NULL DEFAULT 'armed'
    CHECK (state IN ('armed', 'checking', 'owner_assigned', 'already_owned', 'review')),
  reason text CHECK (reason ~ '^[a-z0-9_]{1,40}$'),
  receipt_hash text CHECK (receipt_hash ~ '^[0-9a-f]{64}$'),
  receipt_kind text CHECK (receipt_kind IN ('delivered', 'read')),
  receipt_sent_at timestamptz,
  proof_type text CHECK (proof_type IN ('meta_quote', 'template_quote_time')),
  reply_at timestamptz,
  channel_id bigint CHECK (channel_id > 0),
  put_at timestamptz,
  finished_at timestamptz,
  CHECK ((state = 'checking') = (lease IS NOT NULL)),
  CHECK (state = 'armed' OR state = 'review' OR (provider_id IS NOT NULL AND accepted_at IS NOT NULL)),
  CHECK (state NOT IN ('owner_assigned', 'already_owned') OR (channel_id IS NOT NULL
    AND receipt_hash IS NOT NULL AND proof_type IS NOT NULL AND reply_at IS NOT NULL)),
  CHECK (state <> 'owner_assigned' OR put_at IS NOT NULL),
  CHECK (state <> 'already_owned' OR put_at IS NULL)
);
COMMENT ON TABLE private.website_hello_handoffs IS
  'Insurance pilot handoff. proof_type meta_quote = the reply quoted our Meta message ID; template_quote_time = the distinct pilot-only proof from the quoted template, button and send time. owner_assigned = this step assigned Nanci and read it back; already_owned = Nanci owned it before any write here. Neither means the private note exists.';
ALTER TABLE private.website_hello_handoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.website_hello_handoffs FROM PUBLIC, anon, authenticated, service_role;

-- Short-lived request for the agent-side note connector. No customer content is stored:
-- the note text is derived from the lead only when the claim is made.
CREATE TABLE private.website_hello_note_outbox (
  lead_id uuid PRIMARY KEY REFERENCES private.website_hello_handoffs(lead_id) ON DELETE CASCADE,
  channel_id bigint NOT NULL CHECK (channel_id > 0),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'claimed', 'verified', 'failed', 'uncertain')),
  claimed_at timestamptz,
  text_hash text CHECK (text_hash ~ '^[0-9a-f]{64}$'),
  finished_at timestamptz,
  reason text CHECK (reason ~ '^[a-z0-9_]{1,40}$'),
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '10 minutes'),
  CHECK ((state = 'pending') = (claimed_at IS NULL)),
  CHECK (state = 'pending' OR text_hash IS NOT NULL),
  CHECK ((state IN ('verified', 'failed', 'uncertain')) = (finished_at IS NOT NULL))
);
ALTER TABLE private.website_hello_note_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.website_hello_note_outbox FROM PUBLIC, anon, authenticated, service_role;

-- The lead itself: a consented, open, traveller travel-insurance Contact enquiry owned by
-- the active staff member bound to Nanci (630633), with no STOP. Read-only.
CREATE FUNCTION private.website_hello_handoff_lead_ok(_lead uuid, _hash text, _created timestamptz)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM public.leads l
      JOIN private.website_hello_inbox i ON i.lead_id = l.id
      JOIN private.website_hello_owner_bindings b ON b.agent_id = 630633
      JOIN public.profiles p ON p.user_id = b.staff_id AND p.status::text = 'active'
     WHERE l.id = _lead AND _hash IS NOT NULL AND _created IS NOT NULL
       AND l.lead_source_type::text = 'contact_form' AND l.lead_source_page = 'contact'
       AND l.insurance_flag IS TRUE AND l.audience_type::text = 'traveler'
       AND private.website_hello_hash(private.website_hello_phone(l.mobile_number)) = _hash
       AND (l.metadata_json -> 'website_whatsapp') = '{"version":"website_enquiry_v1","granted":true}'::jsonb
       AND NOT EXISTS (SELECT FROM private.website_hello_stops st WHERE st.phone_hash = _hash)
       AND l.status::text NOT IN ('converted', 'closed_lost')
       AND l.outcome::text = 'open'
       AND l.stage::text NOT IN ('won', 'lost', 'archived')
       AND l.closed_at IS NULL
       AND l.import_batch_id IS NULL
       AND i.state = 'held' AND i.reason = 'whatsapp_only' AND i.channel_id IS NULL
       AND _created >= b.enabled_from
       AND b.staff_id = l.assigned_to
       AND public.is_ops_member(b.staff_id)
  );
$$;
REVOKE ALL ON FUNCTION private.website_hello_handoff_lead_ok(uuid, text, timestamptz) FROM PUBLIC, anon, authenticated, service_role;

-- Database owner only: no role is granted EXECUTE and the schema is private. Allowed only
-- while every website gate is off and nothing is queued, in flight or holding a wake.
CREATE FUNCTION private.authorize_website_hello_handoff(_phone_hash text, _minutes integer DEFAULT 30)
RETURNS timestamptz LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  _now timestamptz;
BEGIN
  IF (_phone_hash ~ '^[0-9a-f]{64}$') IS NOT TRUE OR (_minutes BETWEEN 1 AND 30) IS NOT TRUE THEN
    RAISE EXCEPTION 'a phone hash and a window of 1 to 30 minutes are required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim', 0));
  PERFORM FROM private.website_hello_settings WHERE id FOR SHARE;
  _now := pg_catalog.clock_timestamp();
  IF private.website_hello_access_idle(_now) IS NOT TRUE THEN
    RAISE EXCEPTION 'website messaging must be fully off and idle' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT FROM private.website_hello_stops WHERE phone_hash = _phone_hash) THEN
    RAISE EXCEPTION 'that number has opted out' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT FROM private.website_hello_handoffs WHERE state = 'checking') THEN
    RAISE EXCEPTION 'a handoff check is still open' USING ERRCODE = '42501';
  END IF;
  DELETE FROM private.website_hello_handoff_optin WHERE consumed_at IS NOT NULL OR expires_at <= _now;
  IF EXISTS (SELECT FROM private.website_hello_handoff_optin) THEN
    RAISE EXCEPTION 'a handoff authorisation is already pending' USING ERRCODE = '42501';
  END IF;
  INSERT INTO private.website_hello_handoff_optin (id, phone_hash, created_at, expires_at)
  VALUES (true, _phone_hash, _now, _now + pg_catalog.make_interval(mins => _minutes));
  RETURN _now + pg_catalog.make_interval(mins => _minutes);
END;
$$;
REVOKE ALL ON FUNCTION private.authorize_website_hello_handoff(text, integer) FROM PUBLIC, anon, authenticated, service_role;

-- Database owner only: withdraws an authorisation that has not been used.
CREATE FUNCTION private.withdraw_website_hello_handoff()
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  DELETE FROM private.website_hello_handoff_optin WHERE consumed_at IS NULL;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION private.withdraw_website_hello_handoff() FROM PUBLIC, anon, authenticated, service_role;

-- Before the send. 'none' = no live authorisation, existing behaviour applies. 'armed' = this
-- exact leased job used the authorisation. 'blocked' = an authorisation is live but a
-- condition is not met, so the worker must stop before sending.
CREATE FUNCTION public.website_hello_handoff_arm(_lead_id uuid, _lease uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _now timestamptz;
  _o private.website_hello_handoff_optin%ROWTYPE;
  _s private.website_hello_settings%ROWTYPE;
  _j private.website_hello_jobs%ROWTYPE;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('private.website_hello_jobs:claim', 0));
  _now := pg_catalog.clock_timestamp();
  SELECT * INTO _o FROM private.website_hello_handoff_optin WHERE id FOR UPDATE;
  IF NOT FOUND OR _o.consumed_at IS NOT NULL OR _now >= _o.expires_at THEN RETURN 'none'; END IF;
  SELECT * INTO _s FROM private.website_hello_settings WHERE id FOR SHARE;
  SELECT * INTO _j FROM private.website_hello_jobs WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR _lease IS NULL OR _j.lease IS DISTINCT FROM _lease
     OR (_j.state = 'sending' AND _j.opted_in AND _j.route = 'nanci' AND _j.provider_id IS NULL
         AND _j.channel_id IS NULL AND _j.agent_id IS NULL AND _j.accepted_at IS NULL
         AND _j.phone_hash = _o.phone_hash) IS NOT TRUE
     OR (_s.id AND _s.dispatch_enabled AND _s.mode = 'pilot' AND _s.inbox_mode = 'off' AND _s.daily_limit = 1
         AND _s.pilot_hash = _o.phone_hash AND _s.enabled_from >= _o.created_at AND _s.enabled_from <= _now
         AND _j.created_at >= _s.enabled_from) IS NOT TRUE
     OR private.website_hello_handoff_lead_ok(_j.lead_id, _j.phone_hash, _j.created_at) IS NOT TRUE
     OR (SELECT private.website_hello_intake_enabled(l.mobile_number, l.metadata_json)
           FROM public.leads l WHERE l.id = _j.lead_id) IS NOT TRUE
     OR EXISTS (SELECT FROM private.website_hello_jobs o WHERE o.lead_id <> _j.lead_id
                 AND o.state IN ('queued', 'sending', 'checking', 'waiting'))
     OR EXISTS (SELECT FROM private.website_hello_handoffs h WHERE h.lead_id = _j.lead_id) THEN
    RETURN 'blocked';
  END IF;
  UPDATE private.website_hello_handoff_optin SET consumed_at = _now, consumed_lead = _j.lead_id WHERE id;
  INSERT INTO private.website_hello_handoffs (lead_id, armed_at) VALUES (_j.lead_id, _now);
  RETURN 'armed';
END;
$$;
REVOKE ALL ON FUNCTION public.website_hello_handoff_arm(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_handoff_arm(uuid, uuid) TO service_role;

-- Every condition of the restricted pilot, re-read at each step after the acceptance.
CREATE FUNCTION private.website_hello_handoff_gate(_lead uuid, _provider text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM private.website_hello_handoffs h
      JOIN private.website_hello_jobs j ON j.lead_id = h.lead_id
      JOIN public.leads l ON l.id = j.lead_id
      JOIN private.website_hello_settings s ON s.id
      JOIN private.website_hello_handoff_optin o ON o.id
     WHERE h.lead_id = _lead AND _provider IS NOT NULL
       AND j.route = 'nanci' AND j.opted_in AND j.lease IS NULL AND j.state = 'waiting'
       AND j.provider_id = _provider
       AND j.accepted_at > pg_catalog.clock_timestamp() - interval '5 minutes'
       AND j.channel_id IS NULL AND j.agent_id IS NULL
       AND j.delivery IS DISTINCT FROM 'failed'
       AND s.dispatch_enabled AND s.mode = 'pilot' AND s.inbox_mode = 'off' AND s.daily_limit = 1
       AND s.pilot_hash IS NOT NULL AND s.pilot_hash = j.phone_hash
       AND s.enabled_from <= pg_catalog.clock_timestamp() AND j.created_at >= s.enabled_from
       AND o.consumed_lead = j.lead_id AND o.phone_hash = j.phone_hash
       AND o.created_at <= s.enabled_from AND pg_catalog.clock_timestamp() < o.expires_at
       AND private.website_hello_intake_enabled(l.mobile_number, l.metadata_json)
       AND private.website_hello_handoff_lead_ok(j.lead_id, j.phone_hash, j.created_at)
       -- One lead only: nothing else in flight, and no other acceptance for this number.
       AND NOT EXISTS (SELECT FROM private.website_hello_jobs x
                        WHERE x.lead_id <> j.lead_id
                          AND (x.state IN ('queued', 'sending', 'checking', 'waiting')
                            OR (x.phone_hash = j.phone_hash AND x.provider_id IS NOT NULL
                                AND x.accepted_at > pg_catalog.clock_timestamp() - interval '24 hours')))
  );
$$;
REVOKE ALL ON FUNCTION private.website_hello_handoff_gate(uuid, text) FROM PUBLIC, anon, authenticated, service_role;

-- Starts the single check straight after the acceptance was saved. Not a queue claim.
CREATE FUNCTION public.website_hello_handoff_begin(_lead_id uuid, _provider_id text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _j private.website_hello_jobs%ROWTYPE;
  _h private.website_hello_handoffs%ROWTYPE;
  _lease uuid := pg_catalog.gen_random_uuid();
BEGIN
  IF _lead_id IS NULL OR (_provider_id ~ '^[A-Za-z0-9_.:-]{6,64}$') IS NOT TRUE THEN RETURN NULL; END IF;
  SELECT * INTO _j FROM private.website_hello_jobs WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO _h FROM private.website_hello_handoffs WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR _h.state <> 'armed' OR _j.state <> 'waiting' OR _j.lookup_count <> 0
     OR _j.replied_at IS NOT NULL OR _j.provider_id IS DISTINCT FROM _provider_id OR _j.accepted_at IS NULL
     OR _j.accepted_at <= pg_catalog.clock_timestamp() - interval '30 seconds'
     OR private.website_hello_handoff_gate(_lead_id, _provider_id) IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  UPDATE private.website_hello_handoffs
     SET state = 'checking', provider_id = _provider_id, accepted_at = _j.accepted_at, lease = _lease,
         started_at = pg_catalog.clock_timestamp()
   WHERE lead_id = _lead_id;
  RETURN _lease;
END;
$$;
REVOKE ALL ON FUNCTION public.website_hello_handoff_begin(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_handoff_begin(uuid, text) TO service_role;

-- True only inside the short window, with the same acceptance and every gate still on.
CREATE FUNCTION public.website_hello_handoff_permitted(_lead_id uuid, _lease uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((
    SELECT true FROM private.website_hello_handoffs h
      JOIN private.website_hello_jobs j ON j.lead_id = h.lead_id
     WHERE h.lead_id = _lead_id AND _lease IS NOT NULL AND h.lease = _lease
       AND h.state = 'checking'
       AND h.started_at > pg_catalog.clock_timestamp() - interval '150 seconds'
       AND j.accepted_at = h.accepted_at
       AND private.website_hello_handoff_gate(h.lead_id, h.provider_id)
  ), false);
$$;
REVOKE ALL ON FUNCTION public.website_hello_handoff_permitted(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_handoff_permitted(uuid, uuid) TO service_role;

-- The verified provider receipt for the exact request: a hash of its Meta ID, its status and
-- its reported send time. Stored here only, never in the signed-webhook proof table.
CREATE FUNCTION public.website_hello_handoff_receipt(
  _lead_id uuid, _lease uuid, _kind text, _meta text, _sent_at timestamptz
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _h private.website_hello_handoffs%ROWTYPE;
  _now timestamptz := pg_catalog.clock_timestamp();
  _tag text;
BEGIN
  SELECT * INTO _h FROM private.website_hello_handoffs WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR public.website_hello_handoff_permitted(_lead_id, _lease) IS NOT TRUE
     OR _h.put_at IS NOT NULL OR _h.proof_type IS NOT NULL
     OR (_kind IN ('delivered', 'read')) IS NOT TRUE
     OR (pg_catalog.length(_meta) <= 506 AND _meta ~ '^wamid\.[A-Za-z0-9+/=_-]{6,}$') IS NOT TRUE
     OR (_sent_at IS NOT NULL AND (_sent_at < _h.accepted_at - interval '5 seconds'
                                   OR _sent_at > _now + interval '5 seconds')) THEN
    RETURN false;
  END IF;
  _tag := private.website_hello_hash(_meta);
  IF _h.receipt_hash IS NOT NULL THEN
    RETURN _h.receipt_hash = _tag AND _h.receipt_sent_at IS NOT DISTINCT FROM _sent_at;
  END IF;
  UPDATE private.website_hello_handoffs
     SET receipt_hash = _tag, receipt_kind = _kind, receipt_sent_at = _sent_at
   WHERE lead_id = _lead_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.website_hello_handoff_receipt(uuid, uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_handoff_receipt(uuid, uuid, text, text, timestamptz) TO service_role;

-- The customer's button reply, recorded with its proof type. meta_quote needs the quoted
-- Meta ID to equal the stored receipt. template_quote_time carries no Meta ID at all and
-- needs a receipt with a reported send time; it is never stored as a quoted Meta ID.
CREATE FUNCTION public.website_hello_handoff_reply(
  _lead_id uuid, _lease uuid, _proof text, _meta text, _reply_at timestamptz
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _h private.website_hello_handoffs%ROWTYPE;
  _now timestamptz := pg_catalog.clock_timestamp();
BEGIN
  SELECT * INTO _h FROM private.website_hello_handoffs WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR public.website_hello_handoff_permitted(_lead_id, _lease) IS NOT TRUE
     OR _h.put_at IS NOT NULL OR _h.receipt_hash IS NULL OR _reply_at IS NULL
     OR _reply_at < _h.accepted_at - interval '5 seconds' OR _reply_at > _now + interval '5 seconds'
     OR (_proof = 'meta_quote' AND _meta IS NOT NULL
         AND private.website_hello_hash(_meta) = _h.receipt_hash) IS NOT TRUE
        AND (_proof = 'template_quote_time' AND _meta IS NULL AND _h.receipt_sent_at IS NOT NULL
             AND _reply_at >= pg_catalog.date_trunc('second', _h.receipt_sent_at)) IS NOT TRUE THEN
    RETURN false;
  END IF;
  IF _h.proof_type IS NOT NULL THEN
    RETURN _h.proof_type = _proof AND _h.reply_at = _reply_at;
  END IF;
  UPDATE private.website_hello_handoffs SET proof_type = _proof, reply_at = _reply_at WHERE lead_id = _lead_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.website_hello_handoff_reply(uuid, uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_handoff_reply(uuid, uuid, text, text, timestamptz) TO service_role;

-- Permission for the one assignment request, recorded before it so it is never repeated.
CREATE FUNCTION public.website_hello_handoff_mark_put(_lead_id uuid, _lease uuid, _channel_id bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _h private.website_hello_handoffs%ROWTYPE;
BEGIN
  SELECT * INTO _h FROM private.website_hello_handoffs WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR (_channel_id > 0) IS NOT TRUE OR _h.put_at IS NOT NULL
     OR _h.receipt_hash IS NULL OR _h.proof_type IS NULL OR _h.reply_at IS NULL
     OR public.website_hello_handoff_permitted(_lead_id, _lease) IS NOT TRUE THEN
    RETURN false;
  END IF;
  UPDATE private.website_hello_handoffs
     SET put_at = pg_catalog.clock_timestamp(), channel_id = _channel_id
   WHERE lead_id = _lead_id;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.website_hello_handoff_mark_put(uuid, uuid, bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_handoff_mark_put(uuid, uuid, bigint) TO service_role;

-- Closes the check. A hold for review can always be recorded. A confirmed Nanci owner needs
-- the gates, the lease and the stored proof to hold, and opens the short note request.
CREATE FUNCTION public.website_hello_handoff_finish(
  _lead_id uuid, _lease uuid, _result text, _reason text, _channel_id bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  _h private.website_hello_handoffs%ROWTYPE;
  _now timestamptz := pg_catalog.clock_timestamp();
  _why text := CASE WHEN pg_catalog.lower(_reason) ~ '^[a-z0-9_]{1,40}$' THEN pg_catalog.lower(_reason) END;
BEGIN
  IF _lead_id IS NULL OR _lease IS NULL OR _result IS NULL THEN RETURN false; END IF;
  SELECT * INTO _h FROM private.website_hello_handoffs WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR _h.lease IS NULL OR _h.lease <> _lease OR _h.state <> 'checking' THEN RETURN false; END IF;
  IF _result = 'review' THEN
    UPDATE private.website_hello_handoffs
       SET state = 'review', reason = coalesce(_why, 'unspecified'), lease = NULL, finished_at = _now
     WHERE lead_id = _lead_id;
    RETURN true;
  END IF;
  IF _result NOT IN ('owner_assigned', 'already_owned') OR (_channel_id > 0) IS NOT TRUE
     OR _h.receipt_hash IS NULL OR _h.proof_type IS NULL OR _h.reply_at IS NULL
     OR public.website_hello_handoff_permitted(_lead_id, _lease) IS NOT TRUE
     OR (_result = 'owner_assigned' AND (_h.put_at IS NULL OR _h.channel_id IS DISTINCT FROM _channel_id))
     OR (_result = 'already_owned' AND _h.put_at IS NOT NULL) THEN
    RETURN false;
  END IF;
  UPDATE private.website_hello_handoffs
     SET state = _result, channel_id = _channel_id, lease = NULL, finished_at = _now,
         reason = CASE _result WHEN 'owner_assigned' THEN 'owner_verified' ELSE 'owner_already_nanci' END
   WHERE lead_id = _lead_id;
  INSERT INTO private.website_hello_note_outbox (lead_id, channel_id, created_at, expires_at)
  VALUES (_lead_id, _channel_id, _now, _now + interval '10 minutes');
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.website_hello_handoff_finish(uuid, uuid, text, text, bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.website_hello_handoff_finish(uuid, uuid, text, text, bigint) TO service_role;

-- Staff-only note text helpers. Control, formatting and angle-bracket characters are removed.
CREATE FUNCTION private.website_hello_note_clean(_v text, _n integer)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT nullif(pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.regexp_replace(_v,
    '[\u0001-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u2064\uFEFF<>]', ' ', 'g'),
    '\s+', ' ', 'g')), _n), '');
$$;
REVOKE ALL ON FUNCTION private.website_hello_note_clean(text, integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.website_hello_note_text(_lead uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT pg_catalog.concat_ws(E'\n',
    '🟠 WEBSITE LEAD · TRAVEL INSURANCE · DIRECT CUSTOMER',
    'INTERNAL TEST ONLY · No call, reply or follow-up.',
    pg_catalog.concat_ws(' · ', private.website_hello_note_clean(l.full_name, 80),
      '+91' || private.website_hello_phone(l.mobile_number), private.website_hello_note_clean(l.email, 180)),
    nullif(pg_catalog.concat_ws(' · ', private.website_hello_note_clean(l.company_name, 80),
      private.website_hello_note_clean(l.city, 60)), ''),
    'Destination — ' || private.website_hello_note_clean(
      coalesce(nullif(l.metadata_json ->> 'enquiry_destination', ''), l.destination_type), 100),
    'Travel details — ' || nullif(pg_catalog.concat_ws(' · ',
      private.website_hello_note_clean(l.metadata_json ->> 'enquiry_travel_month', 16),
      private.website_hello_note_clean(l.metadata_json ->> 'enquiry_travel_dates', 60),
      private.website_hello_note_clean(l.metadata_json ->> 'enquiry_travellers', 40)), ''),
    'Customer request — “' || private.website_hello_note_clean(l.message, 2000) || '”',
    'Assigned to Nanci · ' || j.reference || ' (staff only)')
  FROM public.leads l JOIN private.website_hello_jobs j ON j.lead_id = l.id
  WHERE l.id = _lead;
$$;
REVOKE ALL ON FUNCTION private.website_hello_note_text(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Everything the note needs to still be true: the same lead and ticket, a confirmed Nanci
-- owner, the open pilot window and gates, the consent, no STOP and an unexpired request.
CREATE FUNCTION private.website_hello_note_ok(_lead uuid, _channel bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT FROM private.website_hello_note_outbox n
      JOIN private.website_hello_handoffs h ON h.lead_id = n.lead_id
      JOIN private.website_hello_jobs j ON j.lead_id = n.lead_id
      JOIN private.website_hello_settings s ON s.id
      JOIN private.website_hello_handoff_optin o ON o.id
     WHERE n.lead_id = _lead AND _channel IS NOT NULL AND n.channel_id = _channel
       AND pg_catalog.clock_timestamp() < n.expires_at
       AND h.state IN ('owner_assigned', 'already_owned') AND h.channel_id = _channel
       AND j.route = 'nanci' AND j.opted_in
       AND s.dispatch_enabled AND s.mode = 'pilot' AND s.inbox_mode = 'off' AND s.pilot_hash = j.phone_hash
       AND o.consumed_lead = j.lead_id AND o.phone_hash = j.phone_hash
       AND pg_catalog.clock_timestamp() < o.expires_at
       AND private.website_hello_handoff_lead_ok(j.lead_id, j.phone_hash, j.created_at)
  );
$$;
REVOKE ALL ON FUNCTION private.website_hello_note_ok(uuid, bigint) FROM PUBLIC, anon, authenticated, service_role;

-- Database owner only (the agent-side connector's own secure connection). Returns the strict
-- private-note payload once for this exact lead and ticket, or NULL. No send, no assignment.
CREATE FUNCTION private.claim_website_hello_note(_lead_id uuid, _channel_id bigint)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  _n private.website_hello_note_outbox%ROWTYPE;
  _text text;
BEGIN
  SELECT * INTO _n FROM private.website_hello_note_outbox WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR _n.state <> 'pending'
     OR private.website_hello_note_ok(_lead_id, _channel_id) IS NOT TRUE THEN
    RETURN NULL;
  END IF;
  _text := private.website_hello_note_text(_lead_id);
  IF _text IS NULL OR pg_catalog.length(_text) > 3000 THEN RETURN NULL; END IF;
  UPDATE private.website_hello_note_outbox
     SET state = 'claimed', claimed_at = pg_catalog.clock_timestamp(),
         text_hash = private.website_hello_hash(_text)
   WHERE lead_id = _lead_id;
  RETURN pg_catalog.jsonb_build_object(
    'type', 'note', 'chat_id', _n.channel_id, 'message_type', 'text',
    'content', pg_catalog.jsonb_build_object('text', _text, 'attachment', '[]'::jsonb,
      'mentioned_agent_id', '[]'::jsonb),
    'new_state', 'open');
END;
$$;
REVOKE ALL ON FUNCTION private.claim_website_hello_note(uuid, bigint) FROM PUBLIC, anon, authenticated, service_role;

-- Database owner only. 'verified' needs the note read back from the same ticket to be the
-- exact text that was claimed. 'failed' means the post was refused and nothing was written.
-- Anything else is 'uncertain'. A claimed request never returns to pending.
CREATE FUNCTION private.confirm_website_hello_note(
  _lead_id uuid, _channel_id bigint, _result text, _readback text DEFAULT NULL
) RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  _n private.website_hello_note_outbox%ROWTYPE;
  _state text;
  _why text;
BEGIN
  SELECT * INTO _n FROM private.website_hello_note_outbox WHERE lead_id = _lead_id FOR UPDATE;
  IF NOT FOUND OR _n.state <> 'claimed' OR _n.channel_id IS DISTINCT FROM _channel_id THEN RETURN NULL; END IF;
  IF _result = 'verified' AND _readback IS NOT NULL
     AND private.website_hello_hash(_readback) = _n.text_hash
     AND private.website_hello_note_ok(_lead_id, _channel_id) THEN
    _state := 'verified'; _why := 'note_read_back';
  ELSIF _result = 'failed' THEN
    _state := 'failed'; _why := 'note_refused';
  ELSE
    _state := 'uncertain';
    _why := CASE WHEN _result = 'verified' THEN 'readback_mismatch' ELSE 'note_unconfirmed' END;
  END IF;
  UPDATE private.website_hello_note_outbox
     SET state = _state, reason = _why, finished_at = pg_catalog.clock_timestamp()
   WHERE lead_id = _lead_id;
  RETURN _state;
END;
$$;
REVOKE ALL ON FUNCTION private.confirm_website_hello_note(uuid, bigint, text, text) FROM PUBLIC, anon, authenticated, service_role;

-- Database owner only: states, reasons and times for one lead. No customer content.
CREATE FUNCTION private.website_hello_handoff_status(_lead_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT pg_catalog.jsonb_build_object(
    'state', h.state, 'reason', h.reason, 'proof', h.proof_type, 'receipt', h.receipt_kind,
    'assigned_here', h.put_at IS NOT NULL AND h.state = 'owner_assigned', 'channel', h.channel_id,
    'finished_at', h.finished_at,
    'note', CASE WHEN n.lead_id IS NULL THEN 'not_started'
                 WHEN n.state = 'pending' AND pg_catalog.clock_timestamp() >= n.expires_at THEN 'expired'
                 ELSE n.state END,
    'note_reason', n.reason)
  FROM private.website_hello_handoffs h
  LEFT JOIN private.website_hello_note_outbox n ON n.lead_id = h.lead_id
  WHERE h.lead_id = _lead_id;
$$;
REVOKE ALL ON FUNCTION private.website_hello_handoff_status(uuid) FROM PUBLIC, anon, authenticated, service_role;
