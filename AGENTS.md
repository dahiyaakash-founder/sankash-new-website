# Frontend architecture

- Keep the general public voice and WhatsApp identity in one shared constant and reuse the public support-link component for repeated placements and structured data; this prevents contact and accessibility drift without touching protected contacts.

# Ops work architecture
- Keep the pure case, classification, SLA, summary and reconciliation rules in `supabase/functions/_shared/work`; both the server worker and fixture tests use these exact modules to avoid drift.
- The Ops work UI consumes the protected queue and checked RPCs, never calls a provider or infers permissions from a connector, QR hint or local state.
- All new source readers and AI are off by default; never install or activate a work schedule as a side effect of a migration, page view or test.
- The allowed work sources are fixed in `supabase/functions/_shared/work/scope.ts` and mirrored by database constraints and the generated `work_cases.in_scope`; readers set the scope only after verifying the source, and staff-facing database functions read cases through `work_scoped_cases`, so no setting or new code path can widen what My work shows.
- Read email as one fixed, account-verified, read-only bounded stream; groups are provenance only. Triage locally, store sanitized case facts and opaque references, never raw email or email AI inputs. Keep direct/sensitive/uncertain requests owner-only, separately from their business queue, to prevent private-mail exposure.
- Private contacts, evidence hashes and claims access stay service-only; claims restriction happens before matching, summaries and alerts, and must propagate to late copies.
- Staff read claims only through the allow-listed safe claims function behind the work queue, never from the case table; add new case columns there only when they are safe, so private details cannot leak by default.
- One WhatsApp reader per inbox, remembered in its sync position; history and the message report use different message ids, so mixing them would file messages twice. The report never proves replies or full coverage.
