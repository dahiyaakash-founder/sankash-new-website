# Ops My work — isolated draft, sources OFF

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
