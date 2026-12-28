// In-memory Store for fixture tests. Invented data only; nothing here talks to a database or a provider.
import type { Alert, Commitment, Store, WorkCase, WorkEvent } from "../../../supabase/functions/_shared/work/engine";
import { caseInScope } from "../../../supabase/functions/_shared/work/scope";

export class MemoryStore implements Store {
  cases: WorkCase[] = []; events: WorkEvent[] = []; commitments: Commitment[] = []; alerts: Alert[] = [];
  contacts = new Map<string, { key: string | null; phone?: string; email?: string; refs?: string[] }>(); stops = new Set<string>();
  supervisors = new Map<string, string>(); admins: string[] = ["admin-1"]; claims: string[] = [];
  private n = 0;
  private contactAliases = new Map<string, Set<string>>();
  async findEvent(source: string, id: string) { const e = this.events.find((x) => x.source === source && x.source_event_id === id); return e ? { case_id: e.case_id } : null; }
  async verifyRefs(refs: string[]) { return refs.filter(r => this.cases.some(c => c.evidence_refs.includes(r))); }
  async getCase(id: string) { return this.cases.find((c) => c.id === id) ?? null; }
  async addEvent(e: WorkEvent) { if (await this.findEvent(e.source, e.source_event_id)) return false; this.events.push({ ...e }); return true; }
  async findCases(q: { thread?: string; ref?: string; lead?: string; contact?: string }) {
    return this.cases.filter(caseInScope).filter((c) => (q.thread && c.thread_keys.includes(q.thread)) || (q.ref && (c.evidence_refs.includes(q.ref) || (this.contacts.get(c.id)?.refs ?? []).includes(q.ref))) || (q.lead && c.lead_id === q.lead)
      || (q.contact && (this.contacts.get(c.id)?.key === q.contact || this.contactAliases.get(c.id)?.has(q.contact))));
  }
  async createCase(c: Omit<WorkCase, "id" | "reference">, contact: { key: string | null; phone?: string; email?: string; refs?: string[] }) {
    const id = "case-" + ++this.n, row = { ...c, id, reference: "WK-" + String(this.n).padStart(10, "0") } as WorkCase;
    this.cases.push(row); this.contacts.set(id, contact); return row;
  }
  async bindContact(id: string, c: { key: string | null; phone?: string; email?: string; refs?: string[] }) { const prev = this.contacts.get(id); const keys = this.contactAliases.get(id) ?? new Set<string>(); if (prev?.key) keys.add(prev.key); if (c.key) keys.add(c.key); this.contactAliases.set(id, keys); this.contacts.set(id, { ...prev, ...c, refs: [...new Set([...(prev?.refs ?? []), ...(c.refs ?? [])])] }); }
  async restrictLinked(id: string, level: "claims" | "quarantine") {
    const c = this.cases.find((x) => x.id === id)!;
    const refs = this.contacts.get(id)?.refs ?? [];
    const all = this.cases.filter((x) => x.id === id || x.thread_keys.some((t) => c.thread_keys.includes(t)) || (this.contacts.get(x.id)?.refs ?? []).some((r) => refs.includes(r)));
    for (const x of all) {
      const classification = level === "claims" || x.classification === "claims" ? "claims" : "quarantine";
      const claim = classification === "claims";
      Object.assign(x, { classification, queue: "claims", display_name: claim ? "Claim" : "Restricted case", reason: claim ? "Claim — needs review" : "Restricted — owner review", intent: claim ? "claim" : "restricted", summary: null,
        summary_source: null, evidence_refs: [], ambiguity_note: null, owner_id: claim ? (x.owner_id && this.claims.includes(x.owner_id) ? x.owner_id : null) : this.owner });
      await this.scrubCase(x.id);
    }
  }
  async patchCase(id: string, patch: Partial<WorkCase>) { Object.assign(this.cases.find((c) => c.id === id)!, patch); }
  async scrubCase(id: string) {
    this.events.filter((e) => e.case_id === id).forEach((e) => { e.snippet = null; e.meta = {}; });
    this.alerts = this.alerts.filter((a) => a.case_id !== id);
    this.commitments.filter((m) => m.case_id === id).forEach((m) => { m.text = "Restricted commitment"; });
  }
  async openCases() { return this.cases.filter(caseInScope).filter((c) => !["resolved", "lost", "suppressed"].includes(c.state)); }
  async caseEvents(id: string) { return this.events.filter((e) => e.case_id === id).sort((a, b) => a.occurred_at.localeCompare(b.occurred_at)); }
  async pendingCommitments() { return this.commitments.filter((m) => this.cases.some((c) => c.id === m.case_id && caseInScope(c))).filter((m) => m.state === "open" || (m.state === "missed" && !m.escalated_at)); }
  async addCommitment(c: Pick<Commitment, "case_id" | "text" | "due_at" | "source"> & { created_at: string }) {
    this.commitments.push({ id: "commit-" + ++this.n, state: "open", reminded_at: null, verified_at: null, missed_at: null, escalated_at: null, ...c });
  }
  async patchCommitment(id: string, patch: Partial<Commitment>) { Object.assign(this.commitments.find((m) => m.id === id)!, patch); }
  async addAlert(a: Alert) { if (this.alerts.some((x) => x.dedupe_key === a.dedupe_key && x.recipient_id === a.recipient_id)) return false; this.alerts.push(a); return true; }
  async supervisorOf(uid: string) { return this.supervisors.get(uid) ?? null; }
  async managers() { return this.admins; }
  async claimsStaff() { return this.claims; }
  async privatiseLinked(id: string) {
    const c = this.cases.find(c => c.id === id)!;
    for (const x of this.cases.filter(x => x.id === id || x.thread_keys.some(t => c.thread_keys.includes(t)) || (this.contacts.get(x.id)?.refs ?? []).some(r => (this.contacts.get(id)?.refs ?? []).includes(r)))) {
      if (x.id !== id && x.classification === "claims") continue;
      x.classification = "private"; x.owner_id = this.owner; x.summary = null; await this.scrubCase(x.id);
    }
  }
  owner: string | null = null; async privateOwner() { return this.owner; }
  async isStopped(key: string) { return this.stops.has(key); }
  async addStop(key: string) { this.stops.add(key); }
  // Test helper: a staff outcome as the database action would record it.
  outcome(caseId: string, outcome: string, at: string) { this.events.push({ case_id: caseId, source: "staff", source_event_id: "o" + ++this.n, kind: "outcome", actor: "staff", occurred_at: at, snippet: null, meta: { outcome } }); }
}
