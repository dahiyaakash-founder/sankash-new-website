// Persistent Store for the service-only work worker. Caller authentication is checked by the entrypoint before this is constructed.
// Throws only sanitised categories; never writes raw provider payloads, medical text or credentials to logs/results.
import type { Store, WorkCase, WorkEvent, Commitment, Alert } from "./engine.ts";
import { redact } from "./classify.ts";

export const hashKey = async (key: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))].map((n) => n.toString(16).padStart(2, "0")).join("");
export class DatabaseStore implements Store {
  constructor(private db: any) {}
  private async checked<T>(q: PromiseLike<{ data: T; error: unknown }>, category = "work_store_failed"): Promise<T> {
    const r = await q; if (r.error) throw new Error(category); return r.data;
  }
  async findEvent(source: string, id: string) { return await this.checked<{ case_id: string | null } | null>(this.db.from("work_events").select("case_id").eq("source", source).eq("source_event_id", id).maybeSingle()); }
  async verifyRefs(refs: string[]) {
    if (!refs.length) return [];
    const pairs = await Promise.all(refs.map(async ref => ({ ref, hash: await hashKey("reference:"+ref) })));
    const known = await this.checked<{key_hash:string}[]>(this.db.from("work_links").select("key_hash").eq("kind","reference").in("key_hash",pairs.map(p => p.hash)));
    return pairs.filter(p => known.some(k => k.key_hash === p.hash)).map(p => p.ref);
  }
  async getCase(id: string) { return await this.checked<WorkCase | null>(this.db.from("work_cases").select("*").eq("id", id).maybeSingle()); }
  async addEvent(e: WorkEvent) {
    const r = await this.db.from("work_events").insert(e);
    if (r.error?.code === "23505") return false;
    if (r.error) throw new Error("event_save_failed");
    return true;
  }
  async link(id: string, raw: string, kind: "thread" | "reference" | "lead" | "contact") {
    await this.checked(this.db.from("work_links").upsert({ case_id: id, key_hash: await hashKey(`${kind}:${raw}`), kind }, { onConflict: "case_id,key_hash" }));
  }
  async bindContact(id: string, contact: { key: string | null; phone?: string; email?: string; refs?: string[] }) {
    if (contact.key) await this.link(id, contact.key, "contact");
    for (const ref of contact.refs ?? []) await this.link(id, ref, "reference");
    if (!contact.phone && !contact.email) return;
    const current = await this.checked<{ phone?: string; email?: string } | null>(this.db.from("work_contacts").select("phone,email").eq("case_id", id).maybeSingle());
    await this.checked(this.db.from("work_contacts").upsert({ case_id: id, contact_key: contact.key ?? "unknown", phone: current?.phone ?? contact.phone ?? null, email: current?.email ?? contact.email ?? null }));
  }
  async findCases(q: { thread?: string; ref?: string; lead?: string; contact?: string }) {
    const pairs: [string | undefined, string][] = [[q.thread, "thread"], [q.ref, "reference"], [q.lead, "lead"], [q.contact, "contact"]];
    const hashes = await Promise.all(pairs.filter(([raw]) => raw != null).map(([raw, kind]) => hashKey(`${kind}:${raw}`)));
    if (!hashes.length) return [];
    const links = await this.checked<{ case_id: string }[]>(this.db.from("work_links").select("case_id").in("key_hash", hashes).limit(50));
    const ids = [...new Set(links.map((l) => l.case_id))];
    // Records outside the four sources are kept but can never be matched, merged into or reopened by new mail or chats.
    return ids.length ? await this.checked<WorkCase[]>(this.db.from("work_cases").select("*").in("id", ids).eq("in_scope", true)) : [];
  }
  async createCase(c: Omit<WorkCase, "id" | "reference">, contact: { key: string | null; phone?: string; email?: string; refs?: string[]; event_key?: string }) {
    // Stable case ID for the first incoming event: after a crash between the case and event writes,
    // replay repairs that case instead of opening a second one.
    const hash = await hashKey(contact.event_key ?? crypto.randomUUID());
    const id = `${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20,32)}`;
    const inserted = await this.db.from("work_cases").insert({ ...c, id }).select("*").single();
    if (inserted.error && inserted.error.code !== "23505") throw new Error("case_save_failed");
    const row: WorkCase = inserted.data ?? await this.getCase(id);
    if(!row)throw new Error("case_save_failed");
    await this.bindContact(row.id, contact);
    if (c.lead_id) await this.link(row.id, c.lead_id, "lead");
    for (const thread of c.thread_keys) await this.link(row.id, thread, "thread");
    for (const ref of c.evidence_refs) await this.link(row.id, ref, "reference");
    return row;
  }
  async patchCase(id: string, patch: Partial<WorkCase>) {
    await this.checked(this.db.from("work_cases").update(patch).eq("id", id));
    for (const thread of patch.thread_keys ?? []) await this.link(id, thread, "thread");
    for (const ref of patch.evidence_refs ?? []) await this.link(id, ref, "reference");
  }
  async scrubCase(id: string) { await this.checked(this.db.rpc("work_scrub_case", { _case: id })); }
  async restrictLinked(id: string, level: "claims" | "quarantine") { await this.checked(this.db.rpc("work_restrict_linked", { _case: id, _level: level })); }
  async openCases() {
    // Page through all open items rather than silently stopping at the API's row cap.
    const out: WorkCase[] = [];
    for (let offset = 0; ; offset += 500) {
      const page = await this.checked<WorkCase[]>(this.db.from("work_cases").select("*").eq("in_scope", true).not("state", "in", "(resolved,lost,suppressed)").order("id").range(offset, offset + 499));
      out.push(...page); if (page.length < 500) return out;
    }
  }
  async caseEvents(id: string) {
    const out: WorkEvent[] = [];
    for (let offset = 0; ; offset += 500) {
      const page = await this.checked<WorkEvent[]>(this.db.from("work_events").select("*").eq("case_id", id).order("occurred_at").order("id").range(offset, offset + 499));
      out.push(...page); if (page.length < 500) return out;
    }
  }
  async pendingCommitments() {
    const out: Commitment[]=[];
    for(let offset=0;;offset+=500){
      const page=(await this.checked<any[]>(this.db.from("work_commitments").select("*,work_cases!inner(in_scope)").eq("work_cases.in_scope",true).or("state.eq.open,and(state.eq.missed,escalated_at.is.null)").order("due_at").order("id").range(offset,offset+499))).map(({work_cases:_scope,...m})=>m as Commitment);
      out.push(...page);if(page.length<500)return out;
    }
  }
  async addCommitment(c: Pick<Commitment, "case_id" | "text" | "due_at" | "source"> & { created_at: string }) { await this.checked(this.db.from("work_commitments").insert(c)); }
  async patchCommitment(id: string, patch: Partial<Commitment>) { await this.checked(this.db.from("work_commitments").update(patch).eq("id", id)); }
  async addAlert(a: Alert) {
    const r = await this.db.from("work_alerts").insert(a);
    if (r.error?.code === "23505") return false;
    if (r.error) throw new Error("alert_save_failed"); return true;
  }
  async supervisorOf(uid: string) { const p = await this.checked<{ supervisor_id: string | null } | null>(this.db.from("profiles").select("supervisor_id").eq("user_id", uid).eq("status", "active").maybeSingle()); return p?.supervisor_id ?? null; }
  async managers() { return (await this.checked<{ user_id: string }[]>(this.db.from("user_roles").select("user_id").in("role", ["super_admin", "admin"]))).map((r) => r.user_id); }
  async claimsStaff() { return (await this.checked<{ user_id: string }[]>(this.db.from("work_claims_staff").select("user_id"))).map((r) => r.user_id); }
  async privatiseLinked(id: string) { await this.checked(this.db.rpc("work_privatise_linked", { _case: id })); }
  async privateOwner() { return await this.checked<string | null>(this.db.rpc("work_private_owner")); }
  async isStopped(key: string) { return !!await this.checked(this.db.from("work_stops").select("contact_key").eq("contact_key", await hashKey(key)).maybeSingle()); }
  async addStop(key: string, source: string) { await this.checked(this.db.from("work_stops").upsert({ contact_key: await hashKey(key), source }, { onConflict: "contact_key" })); }
}
