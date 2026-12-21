# SanKash website enquiries in MSG91 Hello

This is a release candidate. Keep production off until the private test has passed. There is no Node host, ChatGPT runtime, local browser or team laptop in the proposed execution path.

## What the team sees

Use **Hello → Website Enquiries** for staff tickets. A form submission is identified as a website handoff from a distinct server-managed widget contact. Staff replies on this channel stay internal. Use the customer’s actual WhatsApp thread for messages to them. No email integration is used.

| Form | Intended relationship manager |
| --- | --- |
| Holiday EMI / Travel Now Pay Later | Jaya |
| Agent quote, demo, general enquiry, support, traveller request or developer enquiry | Shibani |
| Insurance or insurance-flagged contact | Ayushi |

A fresh contactable website record or the first unlock of an anonymous itinerary creates one internal job even if there is no phone or WhatsApp consent. Imports, anonymous uploads, repeated edits, held jobs and historical records are excluded. The integration only covers new website records. The existing app, campaigns, OTP messages and CRM lead owner are outside this service.

**Website Enquiries** is integration 56619, contact centre inbox 65737. Each live submission uses a separate random identity. A pilot uses a stable pseudonym derived from its synthetic lead ID so an existing conversation blocks a repeat send. Neither sends phone numbers or email addresses for contact matching. Keep this integration private and disable any bot, forwarding or email notification on it before a test. Do not publish its widget script or client credentials. Verify client authentication, creation response, channel origin and ownership with one admin-only test. Stop if MSG91 does not support the server-mediated widget client. Do not use agent sessions or credentials of another product.

### Private pilot

In MSG91 Hello, the **Website pilot admin only** workflow on this chat inbox checks whether the message contains `INTERNAL TEST · Dummy form · No follow-up`. Its only action is to assign that conversation to Akash Dahiya. Verify this rule and the admin-only participant list before running the test. Disable the test rule after verification. No staff or customer routing rules are installed by this test.

Use only the dedicated widget token. The pilot does not load the account Authkey, make assignment requests or process WhatsApp jobs. It checks the widget ID, name, teams and bot state, rejects linked contacts and existing chats, submits one synthetic message and separately checks the same client's chat list. Only one open chat with the matching ID and Akash as agent counts as `pilot_admin`. A timeout, delayed routing or conflicting owner requires manual review in Hello. Match the unique reference before taking action and never resubmit an uncertain test. An observed pilot assignment never releases a WhatsApp job.

The private brief includes the request type, reference, constrained travel fields and at most four phone digits. Customer contact details belong behind the signed-in callback link. The optional callback feature only works for a verified current owner of a newly assigned, still open ticket with a matching, individually approved staff binding and active Ops membership. It expires after seven days, checks the number has not changed and withholds stopped leads. An email-only record still requires normal Ops visibility. No notes, uploads or account histories are exposed. No binding is shipped. A staff account needs its own existing Ops account and a separately verified Hello ID.

**Ops → MSG91** lists only accessible website records. It separates confirmed handoff, customer acknowledgement, provider delivery and matched replies. It refreshes while visible every 30 seconds. Recheck in Hello before following up. When Hello is unavailable, use Leads for follow-up.

## Rollout and rollback

1. Review the [isolated Lovable database draft](https://lovable.dev/projects/f3637cff-ff4a-4ee4-be18-4feb3d95829c?thread=thr_yg4cits1uvx7) and its rollback tests. The tracked migrations 0006–0008 and metadata belong to the draft. Apply once through its change process. Review ops-extension.sql separately after 0008. This optional deployment extension defines the callback helper, initially empty staff bindings and an unscheduled recovery function. It grants no browser access. Review the SQL on a test DB before installing. Keep all three gates off.
2. Deploy website-hello, website-hello-events, website-hello-callback, the receipt-checked capture-traveler-contact and the website build. Check protected login and lead capture with all automation disabled. Verify the Supabase host in private.kick_website_hello matches the deployed project. Never point draft test data at the production runner. Install pg_net and pg_cron through the approved database change. A deployment admin can then run SELECT private.install_website_hello_cron() once. Check the named schedule. No cron or extension is installed by default.
3. Use Lovable server Secrets only. Never put keys in frontend code, SQL, URLs, logs or messages. Before any live rollout, separately verify the dedicated Authkey with the production IP restrictions and confirm that MSG91 permits narrowly scoped ticket lookup and assignment from this runtime. Do not disable IP security or reuse Shubham’s key. Do not log phone numbers in outgoing GET URLs, webhook bodies, bearer tokens or authentication headers.
4. Test one newly submitted synthetic record first. Use an authorized staff test phone hash, fresh cutoff and limit 1. Set the internal ticket mode to pilot in the database and Edge, dispatch_enabled true and WhatsApp mode off. Check that admin Akash alone receives the assignment in Website Enquiries and there is no customer or email traffic. The pilot is marked as a test and cannot send a WhatsApp message. Verify a single provider ticket, timestamp, UTF-8 rendering and owner via a separate read. A successful API call alone does not prove this. Stop on mismatch or duplicate. Target one verified ticket within 60 seconds. The scanner, access checks and paid plan must also be clear before live launch.
5. After the private test and approval for staff rollout, restrict access to the new inbox to admins and individually assigned agents. Verify per-agent visibility with one fresh example per route. Create only verified staff bindings with a new cutoff. Confirm other agents cannot fetch the contact card. Switch the database and Edge inbox modes together for new traffic only. No replay. Use an appropriate reviewed daily cap. The draft defaults to one internal ticket per India day and supports a maximum of 500.
6. Customer WhatsApp requires separate approval. Verify the Utility template and sender, anti-abuse controls, STOP and reliable delivery callbacks before a controlled WhatsApp pilot. Staff ticket ownership is checked before the customer acknowledgement. Any mismatch, missing permission, unconfirmed assignment or uncertain write needs human review. The existing WhatsApp inbox remains 8102 / 65514. Previously owned conversations keep their owner. A reply without a verified enquiry reference or a matching provider ID stays in Hello for manual triage. Do not infer identity from a phone number alone.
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
| WEBSITE_HELLO_APPROVED_TEMPLATE | Leave blank until sk_website_enquiry_v1 is approved in English en and release is authorized. |
| WEBSITE_HELLO_PILOT_HASH | Lowercase SHA-256 of the authorized ten-digit internal mobile number for a WhatsApp pilot |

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

## Offline checks

Run npm test, node --test supabase/tests/*.test.mjs and npm run build. All provider fixtures in these tests are synthetic. Confirm the frontend contains no credentials. Before enabling a live mode, verify in both the Ops screen and the actual Hello inbox.
