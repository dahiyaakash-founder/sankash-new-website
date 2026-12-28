# Ops My work — current draft tasks

- [x] Replace the group-only Gmail readers with one account-verified, fixed read-only mailbox stream.
- [x] Local content triage into Claims/Support/Issuance, owner review, sanitized case facts and opaque references; no email AI.
- [x] Separate privacy from queue, protect direct/medical/uncertain requests, test staff/backend denials and explicit owner handover.
- [x] Bounded new-mail priority, separate older backfill, duplicate/reply handling, quiet older view and idempotent reminders/escalations.
- [x] Mobile queue filters and private sheet; preserve WhatsApp, Team, Leads and website Hello.
- [x] Apply draft-only structure changes, add example rows, run 286 tests, type checks, build and 360/390/desktop checks.
- [x] Record actual evidence and release steps; keep every source, worker, AI and schedule off.

## Blocked / separately authorised
- [ ] Native secure recurring sync: platform refuses HTTP cron authoring in drafts and its replacement schedule tool is unavailable. No job installed; scheduler authentication and pre-handler failure monitoring await supported native scheduling.
- [ ] Live release: approval to deploy and activate, exact go-live time, live owner verification and separately authorised whole-mailbox validation. No live reads in this change. WhatsApp full-history/number contract needs its existing separate live verification.
- [ ] Inactive-purchaser recovery still requires a verified purchase/policy/payment evidence feed.

## Release candidate (28 Dec 2026)
- [x] Claims access for the approved nine, one-time activation, sorting corrections, late replies, WhatsApp reader, live Gmail rehearsal.
- [ ] Waiting: MSG91 read permission for Hello records and history (401 today). The message report covers customer messages meanwhile, with known gaps.
- [ ] Waiting: the 5-minute scheduled job and its private caller check, to be created in the main project chat after accepting.
- [ ] Waiting: approval to accept, then the operator steps in services/ops-work/README.md.
