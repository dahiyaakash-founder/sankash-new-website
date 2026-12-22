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

## Live (migration 0017)

Live handles only new anonymous Contact form enquiries whose topic is Travel insurance or Agent onboarding, for Nanci (630633) with her verified active binding. Every other source gets no job, ticket or message and keeps its installed CRM owner. A live gate without its matching policy queues nothing.

1. With every gate off, set `WEBSITE_HELLO_MODE` and `WEBSITE_DESK_MODE` to `live`, keep `WEBSITE_INBOX_MODE` `off`, and clear `WEBSITE_HELLO_PILOT_HASH` and `WEBSITE_HELLO_PILOT_CHAT`. Publish the site and confirm `website-lead` and `website-reply` are deployed from main.
2. The database owner runs `SELECT private.start_website_desk_live();` and records the returned timestamp exactly. It refuses unless both extensions exist, everything is off and idle with default limits, no policy, pilot pin, open desk work, pending check, grant or handoff exists, Nanci's binding is active, and no desk or legacy timer exists. It then creates one unnamed once-a-minute `private.website_desk_tick()` timer and sets the caps: 5 acknowledgements and 25 private tickets per IST day, counting that day's earlier use.
3. Each eligible enquiry gets the private ticket with the verified full brief first. The acknowledgement goes only to an explicit opt-in, never to a number with any earlier attempt (`prior_attempt`), past the cap (`daily_cap`) or during a hold (`outbound_hold`); those end as `staff_only` with the ticket kept. Reaching a cap never stops replies being assigned.
4. A failed private ticket, an uncertain or failed acknowledgement, a failed reply assignment or a lost write sets `hold_at` and `hold_reason` on the policy. New acknowledgements stop; tickets and replies to accepted messages continue. An existing chat, no opt-in, STOP, a closed lead or silence never holds. After review, the only way to release a hold is to stop and start again, which also ends reply watching for messages already sent.
5. `SELECT private.stop_website_desk_live('<exact timestamp>');` returns true only for the matching activation. It restores mode off, dispatch off, limits 1 and 1, closes open desk work as `live_closed`, deletes the policy and removes only its own timer. Then set both mode variables back to `off`.

## Verification

Run `node --test supabase/tests/*.test.mjs` on Node 24. Run `supabase/tests/sql/website-staff-first.sql` and `supabase/tests/sql/website-desk-live.sql` only in an empty disposable PostgreSQL database with the application schema through migration 0017 (source: `live-desk.sql`). It uses a local fake network queue, validates role restrictions, a duplicate, a simulated hour-late reply, correct routing, and suppression. It rolls back all test data. These checks cannot verify the provider's real payloads, agent visibility, scheduler or delivery.
