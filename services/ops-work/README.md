# Operations overview: three groups and WhatsApp 8102, from 1 December 2026 (28 Dec 2026)

This section supersedes everything below where they differ.

- **Sources.** WhatsApp inbox 8102 on 919289306006, and mail addressed, copied or stamped (List-Id, Delivered-To) to insurance@, support@ or insuranceclaims@sankash.in. Nothing before 1 Dec 2026 00:00 IST. The Gmail search itself names the groups and the start; each message is checked again; the engine and a database constraint refuse direct mail. No conversation is ever opened. Direct cases taken out of scope stay stored and hidden.
- **Email position v3.** `through` is new mail; `old` is one pass from 1 December to now, oldest first, 20 messages a run, only after new mail is saved; `done` ends it. An older position format starts again by itself and filed messages are recognised. An empty answer (204) is no mail, not a failure.
- **WhatsApp position.** `history.from` moves in windows of at most three Indian days up to yesterday, 12 people a run, after everything current. People without one clear ticket are noted in `gaps`, read again after six hours, four times, then kept in `lost`; `blocked` names a failed read. The report is asked for customer messages only (`direction=0`), so campaign days fit the 1,000-row limit. MSG91's page promises three days; on 28 Dec 2026 it answered from 4 December and returned nothing for 1–3 December. Never call this coverage complete.
- **Quiet filing.** Anything found more than an hour after it was sent has no deadline, alert or promise.
- **Privacy.** Ordinary requests to any of the three groups are team work. Sensitive or unclear ones stay with the owner. A long policy number is no longer taken for a card number; real card numbers (card check) still are. Staff replies to outsiders are never counted as requests. Mail from one automated partner sender is not a possible duplicate of itself.
- **Screen.** `/ops/work` opens the overview; older links that name a list still open it. Counts: `work_operations_overview()` (caller's own rights). Reading progress: `work_coverage()` (dates and yes/no only).

Switch group email on (keeps `activation_at`; the pass from 1 December starts by itself):
```sql
UPDATE public.work_sources SET enabled = true WHERE key = 'gmail_stream';
```
Pause: the same with `false`. Rehearsal, counts only: `bun services/ops-work/rehearsal.ts 8`. Access test on a throwaway local database: load `tests/overview-stub.sql`, migrations 0020 to 0033, then `tests/overview.sql`.

---

# Ops My work — release candidate (28 Dec 2026)

This section supersedes everything below where they differ. Nothing is live: sources, worker, AI, claims access and schedule are all off.

## What changed

- **Claims team.** Approved Ops users see every clear claim as safe facts only: summary, next action, reference, status, owner, age, due time. They can escalate it, or take it while unassigned (one winner). Only the handler and the verified owner see the contact, history and promises, and progress it. Only the owner reassigns, closes as lost, or moves it out. Private and quarantined work stays with the owner alone.
- Enforced in the database: `work_cases` rows for claims are readable directly by the owner only; staff get an allow-listed copy (`work_claims_safe`) through `work_queue`. Thread links are readable by no signed-in user. Notes typed on a claim are not kept. Every check needs the list entry **and** a still-active Ops account.
- **Sorting.** Cancellation, endorsement and name/date-of-birth/passport corrections are Support. Subscription bills and employee expense claims are left out; medical expense claims stay claims. A copied claims team, a confidentiality footer or an unclear follow-up no longer hides team work. A direct claim that may be about someone's own health, motor, life or home cover waits for the owner.
- **Late replies.** All mail in a run is sorted by time. When older mail turns up a business request, only that conversation is read once more, in memory, so replies read earlier are matched. If it cannot be read the older position does not move.
- **One pass is enough.** A reply that stands before the message that opened its case, or goes to an address that became known later in the batch, used to be added only by a second sync. It is now offered again from memory in the same sync. A message written before the request arrived is kept as history but does not count as an answer to it.
- **Sync now** (Source status, verified owner only, checked on the server too): one empty request, one at a time, disabled until a source and the worker are switched on. It reports each feed in plain words.
- **Partly refused batches** are asked for again (the first live rehearsal showed 115 refused parts of about 412; after the fix, none).
- **WhatsApp reader** (`_shared/work/hello.ts`): list by `cc_inboxes=65514`, rows from any other or shared inbox are dropped unopened and unrecorded; the conversation record must then show exactly one inbox, 8102, channel WhatsApp and number 919289306006 before history is read. Each history row must match that channel and company 596212 and carry its own id and time. Text and attachments count (an attachment is only flagged, never fetched); no sender means the customer, a numeric sender means an agent. Notes, activity, deleted, automated, template, echo and receipt rows are never messages; an unknown type marks coverage partial. A full history page newer than the last check is marked as a gap.

- **WhatsApp report fallback** (`_shared/work/report.ts`): while Hello history is refused, customer messages are read from MSG91's documented report `GET /api/v5/report/logs/wa` with the existing `MSG91_AUTHKEY`, for number 919289306006 only, at most three Indian days, with yesterday always read again. Each person must match exactly one ticket whose single inbox is 8102; otherwise nothing is filed, it is shown as a gap and tried again. Only a one-way hash of the message id is stored, because the original contains the phone number. Attachments are only flagged. Delivery rows never count as replies, so reply coverage is unknown and inbound coverage always partial. The first reader used is remembered; history and report are never mixed. To change over, an operator sets a new `activation_at` and clears `sync_cursor` for `whatsapp_8102`. Go-live day is read from its own midnight in India, never earlier: messages before go-live are **historic** (Older messages view, no deadlines, alerts or promises), join a live case only as history, and the first new message makes the case current. At most 12 people are looked up per run, newest first, the rest in turn and shown as incomplete until read.

## Evidence

- Offline: `bun run test -- --maxWorkers=2` 34 files / 309 tests; `deno check supabase/functions/ops-work-sync/index.ts`; `bun run build`.
- This draft's own database, invented accounts: `tests/claims-access.py`, `tests/mail-privacy.py`. Phone and desktop (360, 390, 1280): `tests/claims-browser.py`.
- **Live Gmail, in memory, counts only** (`rehearsal.ts`, 7 days plus one older page): account verified; 540 messages read, 0 failed; 154 requests found, 286 not business; 20 with a verified reply; filing everything a second time changed nothing (no new case, message or reply). Clear claims 12, claims for the owner 6. No address or message text in what would be stored. Correctness of each individual sorting decision was **not** reviewed, because contents were not displayed.
- **Live WhatsApp:** the account key can list the inbox (five of five sampled rows showed inbox 8102, channel WhatsApp). The number is not in that list. The record and history service answered **401** to that key, so number, history and replies are **not verified**. The history reader stops with `hello_permission_missing`.
- **Live WhatsApp report, in memory, counts only (28 Dec 2026):** status 200; 81 rows in three days, all for our number, 32 inbound. 24 were filed in 8 cases, each matched to one inbox 8102 ticket; 3 of an unsupported type and 1 reaction were left out. Indian time confirmed against Hello message times. A second sync added nothing. **Hello showed 2 newer customer messages that the report did not contain**, so the report is not complete and must not be treated as such.

## After accepting — operator steps, in order

Accepting applies migrations 0020–0032 and brings no example data, logins or grants.

1. Check the owner and that no example owner exists. Expect `true`, `0`, `0`:
   ```sql
   SELECT public.work_private_owner() IS NOT NULL, (SELECT count(*) FROM public.work_demo_owner), (SELECT count(*) FROM public.work_claims_staff);
   ```
2. Confirm by name who the nine are, then activate once, as the database operator, with their exact `profiles.user_id` values. Never commit the ids. Expect `9`.
   ```sql
   SELECT public.work_activate_claims(ARRAY['<id 1>', '<id 2>', '<id 3>', '<id 4>', '<id 5>', '<id 6>', '<id 7>', '<id 8>', '<id 9>']::uuid[]);
   ```
   It stops with nothing changed if the list is not nine different people, misses the verified owner, includes anyone inactive or outside Ops, or differs from the active Ops users at that moment. It works once. To remove one person: `DELETE FROM public.work_claims_staff WHERE user_id = '<id>';`
3. Accepting deploys the draft's server functions according to Lovable's documentation (https://docs.lovable.dev/features/drafts); confirm `ops-work-sync` is listed. Publish the app for the screens.
4. Set go-live and switch on email only:
   ```sql
   UPDATE public.work_sources SET connected = true, enabled = true, activation_at = now() WHERE key = 'gmail_stream';
   UPDATE public.work_settings SET workers_enabled = true WHERE id;
   ```
5. As the owner: My work → Source status → **Sync now**. Press again until it stops saying "still catching up".
6. Proof. Expect a good email run, nothing unexplained, AI off, nine claims staff:
   ```sql
   SELECT source, ok, seen, new_events, duplicates, unexplained_missing, note FROM public.work_sync_runs ORDER BY started_at DESC LIMIT 5;
   SELECT public.work_safety_status();
   ```
   Then: one approved user sees a claim without contact, takes it, sees the contact; a second user cannot; a real new email appears after one more check.
7. **Every 5 minutes (288 runs a day): not built or scheduled.** Native Jobs exist for React + Vite apps like this one (https://docs.lovable.dev/features/jobs). They are created by asking in the project chat; the Jobs screen only reviews, enables and disables them. The documentation does not say whether a draft can create one, so do it in the main project after accepting. Ask for one job named `ops-work-sync` every 5 minutes, starting disabled, with Lovable's own job credential check (`authenticateCronRequest`, stored by Lovable as `LOVABLE_CRON_SECRET`) added to the function beside the owner check. Enable it only after step 6 passes, then confirm two runs five minutes apart. Until then email is read only when the owner presses Sync now.
8. WhatsApp through the report, after email works:
   ```sql
   UPDATE public.work_sources SET connected = true, enabled = true, activation_at = now() WHERE key = 'whatsapp_8102';
   ```
   Press **Sync now**. "Some messages are missing" is expected at times: check those chats in Hello. Staff replies in Hello are not seen, so record outcomes in My work. For full history, MSG91 must issue a read identity for Hello records and history, limited to inbox 8102; save it as `MSG91_OPS_READ_SESSION` and change over as described above. Do **not** use `MSG91_WEBSITE_SERVICE_AGENT` (filling it changes the live website desk), a staff login or browser session.

Switch off at any time: `UPDATE public.work_settings SET workers_enabled = false WHERE id;`

---

# Ops My work — private mailbox triage (28 Dec 2026)

This section supersedes **all** source, Gmail, claims and launch instructions below. The earlier group-only and four-source descriptions are historical.

## Current draft behaviour

- Two independent readers: unchanged WhatsApp inbox 8102 on the SanKash number, and **one fixed company Gmail connection**, pinned to `GOOGLE_MAIL_API_KEY`. Every run checks the exact approved account first. No second mailbox, dynamic selector or fallback.
- Gmail: one fixed bounded query excludes drafts/chats, with provider-default spam/trash exclusion and label revalidation. Reads delivered, sent, archived and group mail. No general search endpoint, history feed, thread reads, attachment API, Gmail writes or AI for email.
- Groups are provenance/cues only. Local content rules decide **Claims / Support / Issuance**. A claim arriving directly or via Support goes through. A policy request copied to claims stays issuance. Relevant unknowns go to owner review. The current words take precedence over an older subject/quoted request; context-derived decisions are marked uncertain.
- Only sanitized fixed case facts are kept. No raw email text or subject is stored. Message/thread references are opaque hashes; contacts and linkage evidence remain service-only. Unrelated personal, HR, accounting, investor, promotional, credential and automated mail leaves no individual record, even an excluded-message ID.
- Privacy is independent of queue. Direct, uncertain and sensitive work starts **owner only**. Safe group business is visible only under existing assigned-work permissions. Group claims may be seen by explicitly authorised claims staff; **none added**. Medical claims start owner-only. The one confirmed active owner account is resolved on the server; if absent, private work is hidden and the mailbox reader refuses to start.
- Owner can correct the queue and explicitly **Share safe facts and reassign** a private Support/Issuance case. Merely moving a case between queues never widens privacy. No staff assignment, group membership or role was changed.
- Replies need thread linkage and the correct requester recipient, plus trusted company authentication or a genuine sent copy from the connected account. Internal notes and automatic replies do not count. Replies that never reach this mailbox remain unknown, not a confirmed missed response. A reply is not resolution.
- **Scheduled answer.** The job is answered with 202 as soon as its credential is accepted, and the run continues in the background and takes the lease itself. 202 means accepted only; results are in `work_sync_runs` and the source status. Sync now waits for the real result.
- **Bounded runs (28 Dec 2026).** Order in every run: WhatsApp, new mail, reminders, then one small page of older mail if time is left. New mail lists ids only and opens at most 40 messages, oldest first; during a backlog 12 of those places go to the newest. Late mail is looked for one hour back each run and six hours back once an hour. Older mail opens 12 messages a run and at most 40 later messages of confirmed requests (one longer conversation is still read whole); a longer page continues where it stopped (`part`). Positions are saved separately, only after everything read for them is filed, and new mail is saved before older mail starts. After 60 seconds filing stops between two messages without moving the position; older mail does not start after 25 seconds and stops at 45. Each provider request ends after 20 seconds. Already filed messages are recognised in one read per batch, and unchanged cases are not re-summarised.
- Only post-go-live work has automatic response deadlines. Older email has a quiet **Older messages** view; it creates no overdue alert, historical chase or customer outreach. Fresh words on an old request create current next actions from now. Existing promises and outcome evidence guards remain.
- One-tap **Escalations** includes claims, urgent requests, explicit escalation and repeated unresolved chases. Reminders/escalations remain idempotent and privacy-scoped. Source failures create a persistent sanitized owner alert; feed health is unknown/partial on failure, not zero.

## Actual evidence for this change

- `bun run test -- --maxWorkers=2`: **32 files / 286 tests passed**, exit 0. Includes 44 mocked Gmail tests, content positives/negatives, privacy, safe replies, duplicates, late privacy tightening, commitments, bounded retries/backfill and new-mail priority. Worker tests exercise durable opaque-ID reconciliation and the disabled/owner guard.
- `deno check supabase/functions/ops-work-sync/index.ts`: exit 0. Latest platform frontend type check: build OK. `bun run build`: exit 0.
- `services/ops-work/tests/mail-privacy.py`: passed against this draft only. Assigned member/supervisor/other member denied private case/history/contact/actions/counts; owner allowed; safe Support case visible only to the assigned member; moving a queue preserves privacy; explicit safe handover works. No new users or grants.
- Browser checks: **360 × 820, 390 × 844, 1280 × 1800** passed for Claims, private outcome sheet, Escalations, Owner review, Older messages, two off source statuses, Team, Leads and Hello; no horizontal overflow.
- Draft-only migrations `0029_ops_work_mail_triage`, `0030_ops_work_queue_privacy` and `0031_ops_work_missing_case_guard` applied and verified. Example rows were added to this draft; original rows preserved. All sources/worker/AI off, claims grants 0, schedules 0. Main remains `a79b402a3ea7a7322af15dc1ee19036c44099ecf`.
- **No live mailbox reads for this change.** The earlier account/profile + group-header check is historical evidence only, not a live test of full-mailbox content triage. No deployment, sends, Gmail writes, publication or merge.

## Release checklist — do not run during this draft

1. Review this draft's privacy and triage fixtures, then separately approve release. Acceptance carries recorded data-structure changes only; this draft's example data and example owner mapping do **not** carry over.
2. In the published app, an operator must verify `SELECT public.work_private_owner() IS NOT NULL;` returns true and `SELECT count(*) FROM public.work_demo_owner;` is zero. No owner identity needs to be displayed. Do not add users or grants to make the check pass.
3. Confirm the already-linked private read-only Gmail connection and fixed server variable remain available. Approve a separate live read that checks the full-text field shape, sent-reply evidence, privacy and classification. The present change used synthetic mail only.
4. **Scheduling blocker:** the platform refused HTTP cron authoring in this draft. Its suggested native `create_http_schedule` replacement is not available in this session. No recurring job, HTTP wake code or reusable scheduler credential was installed. A supported native private recurring sync with verified caller authentication must be available and prepared before unattended launch. Do not bypass this with an ad-hoc HTTP cron or embed keys/session tokens in scheduler text.
5. After scheduling and deployment are separately approved, deploy `ops-work-sync` with its existing active-super-admin authentication; the eventual native scheduler authentication must also be implemented and tested. Choose the exact go-live instant. Through a privileged operator operation, set **only** `work_sources.key='gmail_stream'` connected/enabled with that activation time, then enable `work_settings.workers_enabled`. Keep `ai_enabled=false`. Old group-reader rows remain disabled.
6. Prepare the separately approved 5-minute schedule (288 runs/day); it trades up-to-about-5-minute fresh-mail delay against recurring Cloud and Gmail request costs. Verify successful run, watermark, partial/backfill status and private owner failure alerts. Confirm no old-mail overdue alerts. This step is currently blocked, not completed.
7. Disable by setting `work_settings.workers_enabled=false` and `work_sources.enabled=false` for `gmail_stream`, then pause/remove only the native Ops work schedule. No website, WhatsApp or other project job is touched. The worker checks the off switch before credentials or provider calls.
8. WhatsApp remains independent and disabled until its existing live number/full-conversation contract is separately verified. No claims staff are required for owner-only operation; adding any later requires a separate explicit authorisation.

## Known limitations / actual gaps

- Deterministic local triage is not a guarantee that every possible request or language is recognised. Ambiguous business cues go to owner review; unrelated-looking mail with no recognisable business cue can still be excluded. Attachment-only requests cannot be understood without a readable message; attachments are deliberately not downloaded.
- The reader uses fixed time-window scans, not Gmail history. New mail before the six-hour overlap is recovered only in catch-up/backfill. High volume or long outages can take multiple bounded runs; source status must stay partial until current pages complete.
- Backfill goes to April 2004 in bounded 30-day windows; it is deliberately slower than new mail and requires multiple runs. A reply outside this account is still invisible.
- Unattended recurring operation and pre-handler failure monitoring are **not ready**: native scheduler availability/authentication is the explicit blocker above. In-handler sanitized failure alerts and off switches are implemented and tested.
- Published-owner identity, real whole-mailbox classification and full-message provider field behaviour are unverified here. No live read was authorised for this change.

---

# Historical setup notes (superseded)

# Ops My work — isolated draft, sources OFF

## Email transport (28 Dec 2026) — overrides every mention below of a group-only feed, "Email intake" account, history cursor or Gmail health count

The owner approved one company Gmail account as the **only** read-only transport for copies delivered through the three groups, and reports having seen a delivered example for each. It is not a fifth source. The address lives only in `supabase/functions/_shared/work/gmail.ts` and is never put in a result, error, log, stored row or screen.

Each sync of each group, in order:
1. `GET /users/me/profile?fields=emailAddress` must equal that account, or the sync stops as `connection_unverified` before any search.
2. `messages.list` with the fixed query `list:<group> after:… before:…`. Never before activation; windows of at most 7 days; 6 hours re-read for late mail; page position saved with its fixed window. No history feed, thread read, unfiltered search or caller-supplied query is possible (`allowed()`).
3. Only `id` and the `List-Id` header are read. Exactly one stamp naming exactly that group is required. Anything else is dropped here, id included. Two stamps on one copy add one to a review count and make coverage partial.
4. Text is requested only for proven ids, then id and proof are checked again. Photos, files and attached emails are never requested or used.

A failed page or message leaves the position where it was. An unfinished catch-up shows as partial (`more_pages_pending`) and never as a good sync. A team reply counts only when the company domain is authenticated for the visible sender, it links to an earlier message **and** it is addressed to the person who asked. Notes to colleagues or partners, automatic replies and copies with a group-rewritten sender do not count. Reply coverage stays unknown.

Known limits, to check on the first authorised read:
- Gmail may keep one copy when a message reaches several groups, so the other group's list may not show it. Claims restriction still applies when the claims group is in To/CC.
- Gmail search leaves out Spam and Trash. Mail the account owner sends may exist only as a sent copy with no group stamp. Neither is captured.
- `List-Id` is the agreed proof, but it is a header a sender could forge; it is not a sender identity check and grants nothing.
- The code only makes read calls, but it cannot see the connection's granted permissions; confirm `gmail.readonly` alone when connecting.

### First authorised live check (28 Dec 2026, counts only, last 14 days)

The private connection is linked and the reader is pinned to `GOOGLE_MAIL_API_KEY`; no setting or fallback can pick another. The real reader code ran in the draft's server environment, not as a deployed function. Nothing was stored. Granted permission: `gmail.readonly` only. Account match: pass. Search and batch header reads through the gateway: pass, no failed parts.

| Group | Found by search | Sample | Exact stamp for this group | Stamped by another approved group | Proven copies linked to an earlier message |
| --- | --- | --- | --- | --- | --- |
| insurance | 211 | 10 | 9 | 1 | 1 of 9 |
| support | 42 | 10 | 10 | 0 | 3 of 10 |
| insuranceclaims | 35 | 10 | 8 | 2 | 7 of 8 |

- 12 messages appear in more than one group's search. Gmail keeps one copy with one stamp. Each sampled mismatch was also found by the stamping group's own search, so it is read there, once, and dropped here.
- **Close before enabling:** a message the claims search finds but another group stamped is restricted only by To/CC or its wording. Matching the claims search itself does not yet restrict it.
- Reply links show a message belongs to a conversation. They do not show that a team member replied. Reply coverage stays unknown.
- Not live-checked: reading message text, full capture, resumed pages, Spam/sent copies, and the deployed function.

Remaining before email can be switched on, in order:
1. Close the claims gap above and test it offline.
2. Named claims staff and an activation time per group.
3. Approved deployment and invocation. Then enable each source, and only then the worker. AI is separate.

Offline checks: `bun run test -- --maxWorkers=2` (**32 files / 262 tests passed**) and `deno check supabase/functions/ops-work-sync/index.ts` (exit 0), with an invented mailbox and a fake gateway. Database access scripts were not re-run because no data rule changed.

## Source scope (27 Dec 2026) — replaces the earlier scope

My work and Team read and show **exactly four sources**. This section overrides anything below that mentions website enquiries, website handoffs, inbox 65514 or a shared mailbox.

| Source | Accepted only when | Left out (id and reason only, no content kept) |
| --- | --- | --- |
| MSG91 Hello WhatsApp inbox 8102, +91 92893 06006 (919289306006) | The conversation record itself shows channel WhatsApp, inbox 8102 and that number, matching the constants in `_shared/work/scope.ts` and the database row. Genuine customer messages including "Hi". | Other numbers, inboxes or channels; a missing or contradictory binding (`binding_unidentified`, `binding_conflict`, coverage becomes partial); campaigns, internal notes, delivery/read statuses. |
| insurance@sankash.in (issuance) | The copy carries that group's own list identity (`List-Id`). | Anything merely addressed or copied to the group, or found in any mailbox, without that proof (`no_group_proof`). |
| support@sankash.in (support) | Same. | Same. |
| insuranceclaims@sankash.in (restricted claims) | Same. Claims restriction also applies when the claims group is only in To/CC, on wording, on linked cases and on late copies, in either order. | Same. |

- No website leads, employee, shared staff, CEO or personal mailbox, other channel or older multi-mailbox import. There is no setting, field or fallback for one. Existing records are **not deleted**: they stay stored with `in_scope = false` and are excluded from lists, search, direct lookup, counts, history, promises, alerts, reminders, escalations, matching and every checked action. Website features (`/ops/hello`, Leads, the live website desk) are untouched.
- Enforcement: `gate()` in the engine (nothing stored for an out-of-scope event); readers set `scope` only after verification; `work_sources` constraint (only the four fixed rows, with their exact number/address, can be connected or enabled, even by the server role); generated `work_cases.in_scope`; restrictive row policies on cases, alerts, sources and sync runs; staff actions read through `work_scoped_cases`; the worker's reminder and matching queries filter `in_scope`.
- Email replies: a captured reply counts as a human response only when it came through a group, the receiving server authenticated the company domain (`dmarc=pass`, `header.from=sankash.in`) and it links to an earlier message. It is recorded as a team reply, never attributed to a person from the sender address, and is not a resolution. A group address in From is never staff. A reply sent outside the group is invisible: the case and its escalation say **coverage unknown**, never "missed".
- Source status (`/ops/work?view=sources`) is admin-only: the four fixed sources, each with its own last successful sync, gaps, inbound coverage and reply coverage. No input fields. Not connected shows as not connected with unknown counts.
- WhatsApp and each group sync independently; one failing does not stop the others.

### Checks actually executed for this change (invented data, this draft's local backend, no network)
- `bun run test -- --maxWorkers=2` — **32 files / 251 tests passed**. Scope-specific: `work-scope.test.ts` (6), plus updated `work-engine`, `work-gmail`, `work-worker`, `work-store` (54 in those five files).
- `python3 services/ops-work/tests/scope.py`, `access.py`, `rules.py` — passed: out-of-scope records preserved but hidden from admin, supervisor and member on every read path; six checked actions refuse them; counts and recovery exclude them; scoped alerts; four fixed sources for admins only; the database refuses enabling the website source, another number, a staff or CEO mailbox, an extra source, or forcing a record into scope; everything still off.
- `services/ops-work/tests/browser.py` at 360, 390 and 1280 — passed: source, priority, owner, waiting-on, next action and last human reply on each row; website records not findable; group email shows coverage unknown; exactly four sources, no inputs; no horizontal overflow; Leads and Hello still reachable.
- `deno check supabase/functions/ops-work-sync/index.ts` — exit 0. Function not deployed or invoked.
- `outcomes.py` was **not** re-run to completion: it is single-use (its example case was already resolved by the earlier run). The no-answer save was re-checked through the browser instead.

### Pending before anything can be switched on
- Email: see "Email transport" at the top.
- MSG91: on a first authorised read, confirm the record fields that carry inbox 8102 and the number, and that full conversations are returned. The earlier build queried internal list id 65514; the reader now asks for 8102 and rejects any record that does not prove 8102 **and** the number, so a mismatch fails closed rather than widening.
- Explicitly authorised claims staff; per-source activation times; approved deployment and invocation. No schedule is installed.

---

## Earlier build notes (historical; superseded where they conflict with the scope above)

## Status

This is additive draft code and example data, not a production release. The draft's base is `a79b402a3ea7a7322af15dc1ee19036c44099ecf`. No main worker, MSG91 routing, provider, secret, role, published site or existing schedule was changed. The new data structure was applied **only to this draft's isolated backend** as migrations 0020–0027. There are no new cron jobs. All `work_sources.enabled`, `work_sources.connected`, `work_settings.workers_enabled` and `work_settings.ai_enabled` are false. The new `ops-work-sync` function is source only: **not deployed or invoked**.

The protected `/ops/work` screen is linked from Dashboard, Leads, Hello and Team. The existing features remain. Now/Today/Later, search, owner/overdue filters, a bottom-sheet outcome, logged contact views, checked evidence, safe merge, team aggregates, in-app alerts, working hours, source health and morning recovery are implemented. Claims have no authorised staff yet and are visible only as an aggregate to authorised managers.

## Source evidence and boundaries

| Source | Executed evidence | Not live-verified / missing authorisation |
| --- | --- | --- |
| Website | 10 exact existing source/page pairs allowed by the service-only predicate; wrong pages, upload-only, staff and import combinations excluded. Email-only works. Prospective first-contact receipts cover an UPDATE on anonymous trip capture without backfill. Pure fixtures distinguish saved enquiry, verified private brief, opted-in acknowledgement acceptance, delivery and genuine reply. | No public form submitted. No existing lead sender invoked. Reader is disabled. First-contact receipt table remains empty. |
| Full WhatsApp inbox | Mocked GET-only Hello ticket list in the project's existing WhatsApp integration 8102 / CC inbox 65514, with open/snooze/close reconciliation. Hi → EMI callback, separate commission need, deduped late reply, verified binding lookup and owner retention tested. Website handoff and full inbox are distinct in UI. | No MSG91 call. Current endpoint's full message history field must be verified: a `last_message`-only response fails closed as `hello_full_history_unavailable`. No inferred owner or fallback assignment. |
| Issuance Gmail | Invented `insurance@sankash.in` metadata/text fixtures; exact To/CC/original delivery/list identity, activation cutoff, pages, history, thread replies and partner cancellation tested. | No approved `SanKash Ops – Email intake` read-only connection available. Actual receiving account/group delivery unknown. |
| Support Gmail | Invented `support@sankash.in` fixtures, email-only, unrelated personal-mail exclusion, group-copy dedup and full-text claims screening tested. | Same missing dedicated read-only connection. No personal or CEO Gmail inferred or bound. |
| Claims Gmail | Invented `insuranceclaims@sankash.in` fixtures; claims copy first and second, late replies/checked-link merges, uncertain wording, no AI/text/alerts leak, and direct API denials tested. | No claims staff authorised. No live mailbox read. Uncertain content quarantines; managers without claims access receive only counts. |

Gmail reader uses only GET lists/history/profile and read-only multipart message reads through the Lovable connector gateway. Text is transiently read for restrictive classification **before** routing/matching/summaries/storage; attachments are never fetched. It has no send/draft/label/forwarding/settings path. Managed connector credentials stay server-side. Read-only aggregate health is implemented and fixture-tested but **not called live**. Cursors are durable per source; partial pages retain their position; expired history performs a bounded rescan and flags the gap instead of claiming complete recovery. STOP, bounces, auto-replies and list administration are excluded from sales; legitimate system-generated requests are retained.

## Six improvements

1. **One case / accountable owner:** verified lead receipt, channel or independently checked policy/booking/request evidence permits linkage. Same contact alone flags ambiguity, never authorises merge. Different references or different needs stay separate. Stable case ID repairs a partial save without a second case. Handovers are audited and later sync does not overwrite them. Origin hints are labels only.
2. **Deadlines first:** critical paid-but-unissued; medical/stranded work protected if claims-related; urgent departure/correction; explicit callback/hot quote; regular; support/onboarding; greeting. Working-minute targets are 5/15/30, 10/20/30, 10/30/60, 15/30/60, 30/60/120 and 60/120/end-of-day. Configurable IST working hours. Out-of-hours critical is visible immediately with coverage gap; no unstaffed promise.
3. **Precise commitments:** exact IST times, reminders 15 minutes before or immediately, due-time verification, miss +10 minutes, supervisor +30; deduped alerts and correction/cancellation audit. A later acknowledgement is not proof a promised call happened. Fulfilled/cancelled promises stop their reminders without closing the case.
4. **Human response vs resolution:** contact click, automated acknowledgement, staff brief, acceptance and delivery/read receipts prove neither. No answer is an attempt; Pending is not proven response. Quote sharing is not purchase. Resolution needs explicit permitted kind plus checked reference; loss needs a reason. Actual local RPC and browser actions verified these guards.
5. **Morning recovery:** accessible in-app work only: travel within 48 hours, missed follow-ups, quiet promises, unsold quotes and repeated support issues; respects STOP and claims restrictions. **Inactive one-time purchasers cannot be supported yet**: no verified policy/payment/purchase evidence feed. UI says unknown, not zero. No historical customer reactivation or autonomous outreach.
6. **Independent reconciliation:** source IDs/times checked against durable events, duplicates/exclusions/misses/delay/last-good/stale/gaps; one bounded replay and read-back verification, unknown not zero. Failed feed keeps last good sync and cursor; UI never reports healthy without evidence. Mocked source checks executed; no live ingestion.

## Checks actually executed

- Vitest fixtures: `bunx vitest run src/test/work-engine.test.ts src/test/work-gmail.test.ts src/test/work-worker.test.ts src/test/work-store.test.ts --maxWorkers=2` — **46 passed** before final full run.
- Existing worker fixtures: `node --test supabase/tests/website-staff-first.test.mjs supabase/tests/website-thread.test.mjs` — **370 passed**, all mocked, no network or real keys.
- Server typecheck: `DENO_DIR=/tmp/work-deno-cache deno check supabase/functions/ops-work-sync/index.ts` — exit 0. No edge function invocation.
- Draft-local access and action scripts under `tests/`: admin 11 standard cases, member 2, other member 1, supervisor 2; claims hidden on direct case/event/commitment reads; contact/STOP/link/claims-access tables denied; restricted contact/outcome/reassign RPCs denied; anonymous work access denied; manager action denied to members. Checked only invented accounts and data.
- Actual local outcomes: No answer, Pending, Quote shared, resolution proof, audit, same-owner no-op and outside-team denial. No call or message was made.
- Browser: 360×820, 390×844, 1280×1800; ordered work/counts, visible bottom sheet, no horizontal overflow, no-answer save/audit, email-only authorised contact, five not-connected sources, restricted aggregate, clickable team count, recovery and existing Leads/Hello. Provider destinations blocked by test route. Screenshots under `/tmp/browser/work-final/screenshots`, no screenshot is a live-delivery claim.
- `bun run build` — exit 0. Latest platform `build-errors.log` entry checked after edits.
- Final full suite: `bun run test -- --maxWorkers=2` — **31 test files / 243 tests passed**, exit 0. This is executed offline evidence, not inferred from a preview URL.

## Remaining authorisation / readiness

No live ingestion is ready yet. Before enabling anything, the operator must separately authorise and verify:

- The dedicated read-only Gmail connection, its actual receiving mailbox(es), per-address group delivery and exact trusted list identity; unrelated personal/executive mail must be excluded. Supply the approved connector's returned variable name through the server-only operator boundary, never guess a personal account. No grants or credential changes were made here.
- MSG91 Hello full-history response contract and existing staff bindings/access, independently of website staff-ticket delivery. No write path is added.
- Explicit authorised claims staff; until then the queue remains protected and unowned. No default admin bypass.
- Source activation times and bounded initial window, deployment of the disabled reader, and a separately approved invocation/scheduling method. This change installs no schedule and never turns workers or AI on.
- Live AI permission for minimum redacted standard input only; fixture/model-contract checks are not live inference evidence.
- Verified purchase/policy/payment evidence if inactive purchasers are needed. Current recovery deliberately does not invent it.

Private draft preview: `https://id-preview-17--f3637cff-ff4a-4ee4-be18-4feb3d95829c.lovable.app/ops/work`.
Example login if needed: `work-demo@example.com` / `DraftWorkOnly!26` (invented throwaway, not a real credential). Example contact numbers are non-callable zeroes. This draft has no real customer/mailbox data. No merge, publish, deploy, campaign, external alert, send, OTP or live worker was performed.
