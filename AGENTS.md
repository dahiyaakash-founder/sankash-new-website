# Frontend architecture

- Keep the general public voice and WhatsApp identity in one shared constant and reuse the public support-link component for repeated placements and structured data; this prevents contact and accessibility drift without touching protected contacts.

# Ops work architecture
- Keep the pure case, classification, SLA, summary and reconciliation rules in `supabase/functions/_shared/work`; both the server worker and fixture tests use these exact modules to avoid drift.
- The Ops work UI consumes the protected queue and checked RPCs, never calls a provider or infers permissions from a connector, QR hint or local state.
- All new source readers and AI are off by default; never install or activate a work schedule as a side effect of a migration, page view or test.
- Private contacts, evidence hashes and claims access stay service-only; claims restriction happens before matching, summaries and alerts, and must propagate to late copies.
