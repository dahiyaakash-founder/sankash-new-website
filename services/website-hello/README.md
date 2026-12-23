# SanKash website enquiries in MSG91 Hello

> **Current behavior (migration 0019):** Every new signed-out public enquiry with a usable phone or email is saved in Ops and gets one deduplicated private Website Enquiries brief. Contact insurance/onboarding and standalone `insurance_query` go to Nanci (630633), holiday EMI to Jaya (630635), and general contact, demo, support, agent quote review, traveller quote/first trip-callback contact, integration, sandbox and production access enquiries to Shibani (630640). Shibani's routes support email-only contact. Contact-free uploads or plans wait for first contact; staff/import/manual/stale records and backfills are excluded.
>
> Only the original explicitly opted-in Contact insurance/onboarding and holiday EMI routes can send WhatsApp, and only after a verified private brief; standalone `insurance_query` and every other newly covered route are staff-only regardless of consent. Existing STOP, review, reassignment, cap and hold behavior remains. The running activation was not changed. The existing start helper checks only Nanci and Jaya, so a future restart must separately verify Shibani's active binding and Website Enquiries access. This notice does not claim verified provider delivery. See [Live staff-first behavior](staff-first.md#live-migrations-00170019).
>
> **Everything below is historical design, pilot and rollout material, not current operating instructions.**

This is a release candidate. Keep production off until the private test has passed. There is no Node host, ChatGPT runtime, local browser or team laptop in the proposed execution path.

## What the team sees

For a new, opted-in submission use **Hello → WhatsApp**. Staff should see the website acknowledgement, the private lead note and the customer's replies in one conversation. Use this thread for the follow-up. Check the customer reply window before sending personal text. The automatic message asks the customer to reply Hi. The reference is for staff reconciliation only. Keep it out of customer text, public confirmation pages and WhatsApp links.

| Form | Owner | Hello agent |
| --- | --- | --- |
| Holiday EMI / TNPL | Jaya | 630635 |
| Travel insurance form or selected insurance topic | Nanci (Nayansi Sharma) | 630633 |
| Agent onboarding enquiry via Contact or Get onboarding help | Nanci (Nayansi Sharma) | 630633 |
| Agent quote, demo, general, support, other traveller or developer enquiry | Shibani | 630640 |

Consent is optional. The private widget is reserved for callback-only work. The WhatsApp path never creates a duplicate website ticket. The service suppresses repeat claims, holds incompatible owners for review and checks STOP, the exact sender, the unique recipient, the channel, an authenticated delivery receipt and the time and body of the delivered message before attaching details. A plain Hi, a business app echo or an agent's name cannot prove a match. A missing or ambiguous match must be reviewed without resending.

For TNPL the internal note contains the name, callable number, destination, budget, month and selected trip estimate when provided. For insurance and onboarding it includes the contact, company and submitted requirement. Direct registration stays on the agent portal. A person selecting the agent audience alone has not requested onboarding. Only use a private note in the verified ticket. Trip cost and the amount to finance are different. For example, if the trip estimate is ₹1.5 lakh, ask how much the customer would like to finance and for how many months. Never put customer details into a WhatsApp reply as a fallback if notes fail.

### Restricted test on the website

Leave the public build flag unset. Only a direct URL ending in `#website-pilot` previews the form controls. The fragment has no effect on server permissions and must never contain personal information. For an insurance test use `/contact?intent=insurance#website-pilot`, for onboarding use `/contact?intent=onboarding#website-pilot`, and for EMI use `/for-travelers#website-pilot`. Direct registration stays separate.

Keep the widget off for a WhatsApp-only test. The server requires pilot mode, an exact matching phone hash on both sides, explicit consent, a daily cap of 1 and a cutoff less than 30 minutes old. Other numbers and out-of-window requests keep their existing Ops routing. Never put the test phone, the phone hash or any credential in frontend code or commit history. Leave the public switch off while testing. After one run disable dispatch, return both modes to off and remove the test hash and pin. Never resend an uncertain attempt.

For a verified existing chat, pin its ID with WEBSITE_HELLO_PILOT_CHAT and confirm the signed-in service operator via MSG91_WEBSITE_SERVICE_AGENT_ID. If the chat is closed and the window expired, set WEBSITE_HELLO_PILOT_STATE to closed. The closed case requires the correct previous agent and no open or snoozed ticket. It composes a single approved template, validates the sole resulting open WhatsApp chat and proves a new delivery before attaching the private note. Never pre-open the ticket to make the test pass. A closed conversation tests returning contacts only.

Record the visible acknowledgement, Hi button, one agent-only note with the submitted details, and owner after any provider reassignment. A pinned test can release the previous test owner for that chat only. For first contact omit the pin, configure V5 delivery and signed event handling and use a consenting contact with no history. The form must be submitted through the deployed website and processed unattended before approving a public release. UI-only or connector-operated rehearsals do not establish this.

### Callback-only channel

**Website Enquiries** is integration 56619, contact centre inbox 65737. Each live submission uses a separate random identity. A pilot uses a stable pseudonym derived from its synthetic lead ID so an existing conversation blocks a repeat send. Neither sends phone numbers or email addresses for contact matching. Keep this integration private and disable any bot, forwarding or email notification on it before a test. Do not publish its widget script or client credentials. Verify client authentication, creation response, channel origin and ownership with one admin-only test. Stop if MSG91 does not support the server-mediated widget client. Do not use agent sessions or credentials of another product.

### Private callback pilot

In MSG91 Hello, the **Website pilot admin only** workflow on this chat inbox checks whether the message contains `INTERNAL TEST · Dummy form · No follow-up`. Its only action is to assign that conversation to Akash Dahiya. Verify this rule and the admin-only participant list before running the test. Disable the test rule after verification. No staff or customer routing rules are installed by this test.

Use only the dedicated widget token. The pilot does not load the account Authkey, make assignment requests or process WhatsApp jobs. It checks the widget ID, name, teams and bot state, rejects linked contacts and existing chats, submits one synthetic message and separately checks the same client's chat list. Only one open chat with the matching ID and Akash as agent counts as `pilot_admin`. A timeout, delayed routing or conflicting owner requires manual review in Hello. Match the unique reference before taking action and never resubmit an uncertain test. An observed pilot assignment never releases a WhatsApp job.

The callback brief includes the request type, reference, constrained travel fields and at most four phone digits. Customer contact details belong behind the signed-in callback link. The optional callback feature only works for a verified current owner of a newly assigned, still open ticket with a matching, individually approved staff binding and active Ops membership. It expires after seven days, checks the number has not changed and withholds stopped leads. An email-only record still requires normal Ops visibility. No notes, uploads or account histories are exposed. No binding is shipped. A staff account needs its own existing Ops account and a separately verified Hello ID.

**Ops → MSG91** lists only accessible website records. It separates confirmed handoff, customer acknowledgement, provider delivery and matched replies. It refreshes while visible every 30 seconds. Recheck in Hello before following up. When Hello is unavailable, use Leads for follow-up.

## Rollout and rollback

1. Review the [isolated Lovable database draft](https://lovable.dev/projects/f3637cff-ff4a-4ee4-be18-4feb3d95829c?thread=thr_yg4cits1uvx7) and its rollback tests. The tracked migrations 0006–0008 and metadata belong to the draft.
   In a disposable database, apply the draft migrations 0006–0008, then ops-extension.sql and single-chat.sql with every gate off. Verify that the installed intake RPC still matches the reviewed schema. Bind each real, active Ops staff UUID to its independently verified Hello agent before enabling traffic. Never guess a staff UUID. Fresh TI and TNPL enquiries without a valid binding stay unassigned in Ops and cannot be sent. Historical rows keep their original owner.
2. Deploy website-hello, website-hello-events, website-hello-callback, the receipt-checked capture-traveler-contact and the website build. Check protected login and lead capture with all automation disabled. Verify the Supabase host in private.kick_website_hello matches the deployed project. Never point draft test data at the production runner. Install pg_net and pg_cron through the approved database change. A deployment admin can then run SELECT private.install_website_hello_cron() once. Check the named schedule. No cron or extension is installed by default.
3. Use Lovable server Secrets only. Never put keys in frontend code, SQL, URLs, logs or messages. Before any live rollout, separately verify the dedicated Authkey with the production IP restrictions and confirm that MSG91 permits narrowly scoped ticket lookup and assignment from this runtime. Do not disable IP security or reuse Shubham’s key. Do not log phone numbers in outgoing GET URLs, webhook bodies, bearer tokens or authentication headers.
4. Test one newly submitted synthetic record first. Use an authorized staff test phone hash, fresh cutoff and limit 1. Set the internal ticket mode to pilot in the database and Edge, dispatch_enabled true and WhatsApp mode off. Check that admin Akash alone receives the assignment in Website Enquiries and there is no customer or email traffic. The pilot is marked as a test and cannot send a WhatsApp message. Verify a single provider ticket, timestamp, UTF-8 rendering and owner via a separate read. A successful API call alone does not prove this. Stop on mismatch or duplicate. Target one verified ticket within 60 seconds. The scanner, access checks and paid plan must also be clear before live launch.
5. After the private test and approval for staff rollout, restrict access to the new inbox to admins and individually assigned agents. Verify per-agent visibility with one fresh example per route. Create only verified staff bindings with a new cutoff. Confirm other agents cannot fetch the contact card. Switch the database and Edge inbox modes together for new traffic only. No replay. Use an appropriate reviewed daily cap. The draft defaults to one internal ticket per India day and supports a maximum of 500.
6. Keep the automatic WhatsApp pilot disabled until the approved template and sender, isolated provider credentials, private-note permissions, delivery events and STOP have been verified. The pilot uses the same phone hash in the DB and Edge, with daily limit 1. Use WhatsApp inbox 8102, contact centre 65514. Widget mode can remain off. Only pilot the approved routes. A withheld route needs manual review. Verify website submission through actual delivery, one agent-only note, agent ownership and a real customer reply on the same ticket before rollout. UI-assisted delivery does not establish that the background worker works unattended.
7. Monitor new jobs, oldest outstanding job, review reasons, unconfirmed writes and delivery failures. The database wakes the function immediately and the recovery timer can wake it for due work. Only one-use database-issued headers may start a run. After an uncertain ticket creation the service checks once and requires a pinned chat ID for later verification. It never automatically replays an uncertain write. Ticket handoff is best effort and a failed wake should leave the underlying lead saved.
8. To stop, disable dispatch_enabled, inbox_mode and mode in the website settings and turn off the Edge modes including the optional callback gate. Keep authenticated STOP handling enabled. Check in-flight jobs manually and use fresh cutoffs on reactivation.

### Server-only settings

| Variable | Use |
| --- | --- |
| MSG91_AUTHKEY | Leave unset for the private inbox test. Live mode requires a dedicated Hello ticket lookup and edit key. Add sender access only at a separately approved stage. |
| MSG91_WEBSITE_WIDGET_TOKEN | Separate token for the new website chat integration only |
| WEBSITE_INBOX_MODE | off, pilot or live. Must match the database inbox_mode. |
| WEBSITE_CALLBACK_MODE | Leave unset until the staff binding and owner check are both validated. Use enabled to activate. |
| MSG91_WEBSITE_HOOK | Independent high-entropy random header secret, at least 32 bytes. Required before enabling any customer send. |
| WEBSITE_HELLO_MODE | off, pilot or live. Keep off throughout the admin-only ticket test. |
| MSG91_WEBSITE_TEMPLATE_NAMESPACE | Sender-specific namespace shown in the approved MSG91 template code. Configure on the server only. |
| WEBSITE_HELLO_PILOT_CHAT | Optional verified chat ID for a single pilot. Unset during first contact and in live mode. |
| WEBSITE_HELLO_PILOT_STATE | Use closed only for a verified closed ticket with an expired reply window. The default requires an open chat. |
| VITE_WEBSITE_ENQUIRIES | Public UI flag. Leave unset until a separately authorised launch. The server enforces scope independently. |
| WEBSITE_HELLO_APPROVED_TEMPLATE | TNPL only. Set to sk_website_tnpl_v2 after Meta approval, sender verification and pilot authorization. |
| WEBSITE_HELLO_APPROVED_GENERAL | For other enquiries only. Leave unset until sk_website_enquiry_v2 is approved separately. |
| MSG91_WEBSITE_SERVICE_AGENT | Requires a provider-authorized, isolated service identity for Hello reads and private notes. Never use a staff browser session, cookie or personal token. Leave unset if unavailable. |
| MSG91_WEBSITE_SERVICE_AGENT_ID | In live mode only a dedicated automation agent can release a verified template to the correct agent. The isolated, pinned test uses the authenticated test operator ID, never a copied session credential. |
| WEBSITE_HELLO_PILOT_HASH | Lowercase SHA-256 of the authorized ten-digit internal mobile number for a WhatsApp pilot |

## Verification required before deployment

The approved text and the exact indexed variables must match copyFor in website-hello.ts. Verify the quick reply button Hi, blank line before STOP, and the private note on mobile. The Hello API documentation does not fully describe private mentions or template composition. Confirm the provider's supported service authentication and request schema in an isolated pilot. The worker uses the MSG91 WhatsApp template endpoint for sends and restricts the agent endpoint to history and private notes. A manual composer test cannot validate those requests. Verify that the approved sender actually mirrors outbound templates in Hello and delivers a matching request ID before enabling traffic. If message history is incomplete or a note cannot be confirmed, handle the case privately and never replay the send.

## Webhook contract

Set up separate HTTPS POST JSON events for SanKash’s WhatsApp sender ending 6006 to /functions/v1/website-hello-events. Do not replace any existing provider callbacks. Set x-sk-website-hook using the dedicated secret. Cap request size, configure rate limits and ensure MSG91 safely escapes JSON. Use minimum event fields. The inbound handler discards uncorrelated text and never stores transcripts. STOP only suppresses this website service.

Inbound customer text

```json
{"kind":"website_whatsapp_inbound_v1","integratedNumber":"{{integratedNumber}}","customerNumber":"{{customerNumber}}","text":"{{text}}","replyMsgId":"{{replyMsgId}}"}
```

Use a separate status rule restricted to the website template for each of sent, delivered, read and failed. Set kind to the corresponding fixed value.

```json
{"kind":"delivered","integratedNumber":"{{integratedNumber}}","customerNumber":"{{customerNumber}}","requestId":"{{requestId}}","templateName":"{{templateName}}"}
```

Confirm the real provider message IDs and request IDs before enabling sends. Missing correlations are never guessed. The pilot must include an out-of-order receipt, duplicate event, a generic reply, a referenced reply and a STOP.

## Insurance pilot handoff (off unless the database owner authorises one job)

Guard: handoff.sql (migration 0014, website_hello_pilot_handoff). Worker step: supabase/functions/_shared/website-handoff.ts. It adds no environment variable and no send code. Without an authorisation row the worker behaves exactly as before.

Authorise, as the database owner, while dispatch, WhatsApp mode and inbox mode are all off and nothing is queued:

    SELECT private.authorize_website_hello_handoff('<sha-256 of the 10-digit pilot number>', 30);

It allows one job for that number for at most 30 minutes. private.withdraw_website_hello_handoff() removes an unused one. Then enable the delivery-only pilot as usual and submit the one consented insurance Contact enquiry. Read the result (states and reasons only) with:

    SELECT private.website_hello_handoff_status('<lead id>');

What the worker does with a live authorisation:

1. Before the send it asks the database to arm this exact leased job. If any pilot condition is missing, or the runtime has no EdgeRuntime.waitUntil, the job is held (handoff_not_ready, handoff_runtime_missing) and nothing is sent.
2. After the existing single deliveryTrial is accepted and saved, it polls in the background for at most about 105 seconds, re-reading every gate, the consent and STOP after each wait. It reads report/logs/wa for the exact request ID on its IST day (limit 2, fixed fields) and the open ticket for the exact number on cc_inboxes 65514.
3. Reply proof is one of two distinct types. meta_quote: the Hi button explicitly quotes our delivered Meta ID (replyMsgId or context.id). template_quote_time: no quoted ID, but replied_msg_type template, the exact rendered template and single Hi quick-reply button, and replied_msg_timestamp in the same second as the report's sentTime. sentTime is read as a strict instant, or as the provider's exact {value:'YYYY-MM-DDTHH:mm:ss[.sss]'} wrapper (or that same typed date-time unwrapped). With no zone it is tried only as a UTC and as an IST wall clock and used only when exactly one is a real moment between 5 seconds before the acceptance and the earlier of now plus 5 seconds and the acceptance plus 110 seconds. A space-separated report time is not read. The ticket's bare created_at ('YYYY-MM-DD HH:MM:SS') is read the same way and is required on both proof types. is_echo_message, replied_msg_deleted and quote details that contradict an explicit ID are refused. The second type is never stored as a quoted Meta ID. Neither writes to website_hello_v5_proof or calls website_hello_v5_event.
4. One PUT to hello/ticket-assign for a strictly unassigned ticket, recorded in the database first, then read back. Already owned by Nanci is recorded separately. Any other owner, team, draft or change is held.
5. Only after Nanci is confirmed on that ticket, a private note request is opened for 10 minutes. The worker cannot post the note: a V5 authkey has no note permission and the site holds no agent session.

Agent-side companion (not built, not active): an automatic job on the Hello official agent connection with its own database-owner connection. It must call private.claim_website_hello_note('<lead id>', <ticket id>), post the returned payload exactly once as type note to that chat, never send a WhatsApp message or assign, read the note back from the same ticket and call private.confirm_website_hello_note('<lead id>', <ticket id>, 'verified', '<text read back>'), or 'failed' when the post was refused. Anything else is recorded as uncertain and is never retried. Until that companion exists, note status stays pending and then expired.

Not yet confirmed against the provider: the report row list (data or data.data, uuid as the Meta ID), the button reply's message_type (button or quick_reply is required), and where the last message carries its fields. Any other shape is held, never assigned. supabase/tests/sql/website-handoff.pending.sql is run by the owner on a disposable copy; it is not run by the offline test command.

### Report lookup permission check (no send)

Header x-website-pilot-report-check on website-hello, with a nonce from the existing private.mint_website_hello_access_check() (60 seconds, one use, gates off and idle). It cannot be combined with x-website-access-check or x-website-dispatch. In the delivery-only pilot setup it makes exactly one GET to report/logs/wa for a fixed synthetic 32-hex request ID on today's IST day (limit 1, fields requestId) and returns only ok, the HTTP status and shape flags. A non-empty list, an error, a denial or an unexpected shape is not ok. It reads no request body and reaches no job code.

### Note companion helper (note-companion.mjs, for the one scheduled test)

runNoteCompanion({ leadId, channelId, phone }, { db, hello }) returns { status } only. It has no import, credential, environment access, network call or log of its own. The scheduled test worker supplies:

- db.claim(leadId, channelId): runs private.claim_website_hello_note over the private SQL connection and returns its payload or null.
- db.confirm(leadId, channelId, result, readback): runs private.confirm_website_hello_note and returns its text result.
- hello.ticket(channelId): the one chat as the Hello Official integration reports it now (id, origin, state, is_deleted, is_blocked, draft_exist, inbox_ids, customer_number, assignee_type, assignee_id, team_id).
- hello.history(channelId): every message of that chat as [{ type, text, by }], with staff notes as type 'note' and customer messages as by 'client'.
- hello.postNote(payload): posts the payload unchanged and returns { result: 'created' } or { result: 'refused' }. Anything else, or an error, counts as uncertain.

Order: inspect, claim once, validate the strict payload, inspect again, post once, read back, confirm once. Statuses: note_verified; before any claim: invalid_input, ticket_mismatch, wrong_owner, stop_received, note_exists, history_invalid, inspect_failed, not_claimable; claimed but nothing posted (recorded failed): payload_rejected, stopped_before_post, or one of the inspect statuses; after the post: post_refused (failed), post_uncertain, readback_mismatch, readback_<inspect status> (uncertain), confirm_unverified. No write is ever repeated. The adapter for the one approved run is note-bridge.mjs.

### Note bridge (note-bridge.mjs, the single approved scheduled companion only)

runPilotBrief(target, io) returns { status } only. It is not used by the browser or the website worker and imports only note-companion.mjs.

- target: explicitApproval (must be exactly true), leadId (lowercase UUID), channelId (positive whole number), phone (10 digits), reference (SK- and 12 uppercase hex), expectedText (must equal the fixed approved note for that phone and reference). Nothing else in target is read.
- io.sql(queryText) -> { rows: [{ result }] } on the private SQL connection. Only four fixed statements are sent: handoff status, note_ok, claim and confirm. A verified read-back is passed as lowercase hex and decoded by the database.
- io.helloGet({ url, headers }) and io.helloPost({ url, headers, method: 'POST', body }) -> { ok, status, data }. body is a plain object for the connector to encode. The connector adds the Hello session; the bridge sends only Content-Type on POSTs.
- Requests, all on https://api.phone91.com: GET /v2/pubnub-channels/{id}, POST /v3/get-history/ (read-only, first 50), and at most one POST /v2/send/ carrying exactly the claimed note.

Still unproven against the real service: the field names of the ticket and history responses, how a staff note appears in history, the success shape of /v2/send/ (success true with the same chat_id is required), and whether the connector passes bodies and envelopes as assumed. Any other shape stops the run before the post, or records the note as uncertain after it.

## Offline checks

Run npm test, node --test supabase/tests/*.test.mjs and npm run build. All provider fixtures in these tests are synthetic. Confirm the frontend contains no credentials. Before enabling a live mode, verify in both the Ops screen and the actual Hello inbox.
