# Website leads and later WhatsApp replies

This draft is disabled. It makes one internal record for the team and uses the customer's actual WhatsApp conversation for replies. MSG91's outbound template API does not guarantee an immediate Hello WhatsApp ticket. The internal record is a separate private channel. It never represents an inbound WhatsApp message.

| Event | Expected evidence |
| --- | --- |
| Form saved | New job and independently verified staff binding. No jobs for old leads. |
| Before contacting customer | One server-only Website Enquiries chat, correct owner read back, then the full staff brief read back in that chat. |
| No opt-in or unavailable template | Staff ticket retained. No WhatsApp. |
| Provider fails or times out | Staff ticket retained. Hold for review. No resend. |
| No reply | The salesperson already has the details. No follow-up is sent by the website. |
| Late reply | Check the individual V5 receipt and unique fresh inbound ticket. Assign only an unowned conversation. Verify the same id and owner. |
| Conflicting owner or ambiguous evidence | No takeover, no further outbound. Review the case. |

## Deployment review

1. Check the draft against main and deploy migration 0015 and both Edge functions together with all gates off. The migration installs no extensions and starts no timer. Check the fixed Edge origin matches this project. Keep the existing public UI flag off.
2. Confirm the Website Enquiries widget is private, server-only, isolated and has no forwarding, public embed, unexpected viewers, bots, email or automatic responses. The placeholder has no customer identifiers. The approved brief is sent only after checking a fresh synthetic identity and the exact agent twice. A human must never respond to the internal ticket as if it were a customer chat.
3. Verify the correct CRM and Hello memberships individually. Allow the assigned agent to see only their own internal tickets. Check all assignment rules for conflicts. Verify both the staff and WhatsApp queues. Existing chats and owner conflicts go to review. Do not silently move them.
4. Confirm the approved dedicated key can read and assign in both scopes, read the WhatsApp report and use the approved template. Keep all secrets on the server. Require successful read-only access checks before arming. Verify STOP handling on the configured signed inbound endpoint, including after the lookup period. A test receipt does not establish the STOP path.
5. The restricted run requires the pre-existing website pilot environment and its matching approved phone digest, fresh consent, plus WEBSITE_DESK_MODE set to pilot. Keep WEBSITE_INBOX_MODE off. The older handoff and extra send grant must be idle. No service agent or browser credential is needed. Confirm pg_net and pg_cron separately before use. Their installation is outside this change.
6. With authorization for one fresh test, the database owner calls private.start_website_desk_pilot with the approved digest. Capture the returned activation timestamp for cancellation. The database has a 15-minute intake limit and a two-hour maximum observation period for this pilot. Only the normal signed-out insurance form should be used, once. Never replay a job.
7. The send gate closes when the provider accepts. A separate timed task can only check for replies on that accepted job. Use private.website_desk_expire with the exact returned timestamp to cancel the pilot, including the reply task. Verify the timer is gone, both modes off, dispatch disabled, and the temporary key revoked after the test. Disabling all work requires also clearing the private pilot policy via the cancellation routine.
8. Before any separate public rollout, confirm an immediate verified brief, customer delivery, delayed real reply and automatic ownership, the staff view on mobile, the opt-out path and all enabled route bindings. The only built-in activation helper is for a single insurance pilot. No automatic promotion or public enrolment is provided.

The live branch supports reviewed staff bindings, separate daily caps and a 24-hour reply check horizon. The repeat-send lock applies to attempts, including failed ones. For a sustained launch replace repeated receipt polling with validated provider event wakes plus periodic reconciliation. Cost and latency should be measured before increasing throughput. Monitor unassigned records and review states.

## Live (migrations 0017–0019)

Every new signed-out public enquiry with a usable contact is saved in Ops and receives exactly one deduplicated private Website Enquiries brief for its verified Hello owner. Staff, import, manual and stale submissions are excluded; there is no backfill. An anonymous upload or saved plan without contact details creates no desk work until its first contact is captured.

| Public source | Hello owner | Customer WhatsApp |
| --- | --- | --- |
| Contact: Travel insurance or Agent onboarding | Nanci 630633 | Approved general acknowledgement after explicit opt-in and a verified brief |
| Contact `insurance_query` | Nanci 630633 | Staff only |
| `/for-travelers` holiday EMI (`traveler_emi_enquiry`) | Jaya 630635 | `sk_website_tnpl_v2` after explicit opt-in and a verified brief |
| Contact general, demo or support; agent quote review | Shibani 630640 | Staff only |
| Traveller quote unlock, including first contact on an anonymous itinerary, Build My Trip pricing callback or fallback save | Shibani 630640 | Staff only |
| Developer integration question; sandbox or production access request | Shibani 630640 | Staff only |

Shibani's routes accept a valid email-only enquiry. Every newly covered route is private-only even if a consent flag is supplied. No other source can reserve or send a customer acknowledgement, and the old sender path remains closed.

Each route requires its exact active Ops-to-Hello binding and owner checks at queue, assignment and verification. Nanci and Jaya routes use their CRM bindings; Shibani-covered enquiries retain their installed CRM ownership. Existing deduplication is preserved. A lead reassigned after intake loses its desk work at the next check rather than being reassigned automatically. STOP, conflicting ownership or ineligible work follows the existing suppression/review path without a customer send.

The verified full private brief always precedes any acknowledgement. Existing-chat checks, any prior website WhatsApp attempt, opt-in and the 24-hour reply window remain unchanged. Caps remain 100 private tickets and 25 customer acknowledgements per IST day across the desk, including earlier usage. A ticket cap suppresses only further tickets; an acknowledgement cap or hold suppresses only new acknowledgements, never reply observation or assignment. Failed private briefs, uncertain/failed sends and failed reply assignments hold new outbound for review; expected existing chats, no opt-in, STOP and customer silence do not.

Migration 0019 did not change the running activation, start timestamp, gates, schedule or history. `private.start_website_desk_live()` still checks only Nanci and Jaya. Before any future restart, separately verify Shibani's active binding to 630640 and her access to Website Enquiries; do not treat a successful start as proof of either, or as proof of provider delivery.

`private.stop_website_desk_live('<exact timestamp>')` remains the matching-activation-only stop. It restores the safe defaults and closes that activation's open work without changing finished or reviewed history.

## Verification

Run `node --test supabase/tests/*.test.mjs` on Node 24. Run `supabase/tests/sql/website-staff-first.sql`, `supabase/tests/sql/website-desk-live.sql` and `supabase/tests/sql/website-desk-tnpl.sql` only in an empty disposable PostgreSQL database with the application schema through migration 0018 (sources: `live-desk.sql`, `tnpl-desk.sql`) and without the real pg_net or pg_cron. It uses a local fake network queue, validates role restrictions, a duplicate, a simulated hour-late reply, correct routing, and suppression. It rolls back all test data. These checks cannot verify the provider's real payloads, agent visibility, scheduler or delivery.
