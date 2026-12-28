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
