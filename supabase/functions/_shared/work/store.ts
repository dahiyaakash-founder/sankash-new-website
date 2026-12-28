// Persistent Store for the service-only work worker. Caller authentication is checked by the entrypoint before this is constructed.
// Throws only sanitised categories; never writes raw provider payloads, medical text or credentials to logs/results.
import type { Store, WorkCase, WorkEvent, Commitment, Alert, Classification } from "./engine.ts";
import { redact } from "./classify.ts";

export const hashKey = async (key: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))].map((n) => n.toString(16).padStart(2, "0")).join("");
export class DatabaseStore implements Store {
  constructor(private db: any) {}
  // One run holds the lease, so nothing else files messages meanwhile. What a batch lookup showed to be missing need not be asked for again until this run
  // writes it, and people lists are read once per run.
  private noEvent = new Set<string>(); private noLink = new Set<string>(); private linked = new Set<string>(); private once = new Map<string, Promise<any>>();
  private remember<T>(key: string, read: () => Promise<T>): Promise<T> { if (!this.once.has(key)) this.once.set(key, read()); return this.once.get(key)!; }
  private async inGroups<T>(all: string[], read: (some: string[]) => Promise<T[] | null>): Promise<T[]> { const out: T[] = [], ids = [...new Set(all)]; for (let i = 0; i < ids.length; i += 100) out.push(...(await read(ids.slice(i, i + 100)) ?? [])); return out; }
  async prepare(source: string, ids: string[], links: { threads: string[]; contacts: string[] }) {
    const events = await this.inGroups<{ source_event_id: string; case_id: string | null }>(ids, (some) => this.checked(this.db.from("work_events").select("source_event_id,case_id").eq("source", source).in("source_event_id", some)));
    const cases = await this.inGroups<{ id: string; classification: Classification; in_scope: boolean }>(events.flatMap((e) => e.case_id ? [e.case_id] : []), (some) => this.checked(this.db.from("work_cases").select("id,classification,in_scope").in("id", some)));
    const level = new Map(cases.map((c) => [c.id, c])), known = new Map(events.map((e) => [e.source_event_id, { case_id: e.case_id, classification: level.get(e.case_id ?? "")?.classification ?? null, in_scope: level.get(e.case_id ?? "")?.in_scope }]));
    ids.forEach((id) => { if (!known.has(id)) this.noEvent.add(source + ":" + id); });
    const hashes = await Promise.all([...new Set(links.threads)].map((t) => hashKey("thread:" + t)).concat([...new Set(links.contacts)].map((c) => hashKey("contact:" + c))));
    // At most 100 links per read, far below the row limit of the API unless a contact has very many cases; a full answer is then not trusted for absence.
    for (let i = 0; i < hashes.length; i += 100) {
      const some = hashes.slice(i, i + 100), found = await this.checked<{ case_id: string; key_hash: string }[] | null>(this.db.from("work_links").select("case_id,key_hash").in("key_hash", some).limit(1000)) ?? [];
      found.forEach((l) => this.linked.add(l.case_id + l.key_hash));
      if (found.length < 1000) { const there = new Set(found.map((l) => l.key_hash)); some.forEach((h) => { if (!there.has(h)) this.noLink.add(h); }); }
    }
    return known;
  }
  // How many customer and staff events each case has, so an unchanged case is not read at all.
  async eventCounts(ids: string[]) {
    const out = new Map<string, number>();
    for (let i = 0; i < ids.length; i += 100) for (let offset = 0; ; offset += 500) {
      const page = await this.checked<{ case_id: string }[]>(this.db.from("work_events").select("case_id").in("case_id", ids.slice(i, i + 100)).in("actor", ["customer", "staff"]).order("id").range(offset, offset + 499));
      page.forEach((e) => out.set(e.case_id, (out.get(e.case_id) ?? 0) + 1)); if (page.length < 500) break;
    }
    return out;
  }
  private async checked<T>(q: PromiseLike<{ data: T; error: unknown }>, category = "work_store_failed"): Promise<T> {
    const r = await q; if (r.error) throw new Error(category); return r.data;
  }
  async findEvent(source: string, id: string) { if (this.noEvent.has(source + ":" + id)) return null; return await this.checked<{ case_id: string | null } | null>(this.db.from("work_events").select("case_id").eq("source", source).eq("source_event_id", id).maybeSingle()); }
  async verifyRefs(refs: string[]) {
    if (!refs.length) return [];
    const pairs = await Promise.all(refs.map(async ref => ({ ref, hash: await hashKey("reference:"+ref) })));
    const known = await this.checked<{key_hash:string}[]>(this.db.from("work_links").select("key_hash").eq("kind","reference").in("key_hash",pairs.map(p => p.hash)));
    return pairs.filter(p => known.some(k => k.key_hash === p.hash)).map(p => p.ref);
  }
  async getCase(id: string) { return await this.checked<WorkCase | null>(this.db.from("work_cases").select("*").eq("id", id).maybeSingle()); }
  async addEvent(e: WorkEvent) {
    this.noEvent.delete(e.source + ":" + e.source_event_id);
    const r = await this.db.from("work_events").insert(e);
    if (r.error?.code === "23505") return false;
    if (r.error) throw new Error("event_save_failed");
    return true;
  }
  // All missing links of one case in one write; links this run has already seen are left alone.
  private async link(id: string, all: [raw: string, kind: "thread" | "reference" | "lead" | "contact"][]) {
    const rows = new Map((await Promise.all(all.map(async ([raw, kind]) => ({ case_id: id, key_hash: await hashKey(`${kind}:${raw}`), kind })))).filter((l) => !this.linked.has(id + l.key_hash)).map((l) => [l.key_hash, l]));
    if (!rows.size) return;
    rows.forEach((_l, h) => this.noLink.delete(h));
    await this.checked(this.db.from("work_links").upsert([...rows.values()], { onConflict: "case_id,key_hash" }));
    rows.forEach((_l, h) => this.linked.add(id + h));
  }
  async bindContact(id: string, contact: { key: string | null; phone?: string; email?: string; refs?: string[] }) {
    await this.link(id, [...(contact.key ? [[contact.key, "contact"] as [string, "contact"]] : []), ...(contact.refs ?? []).map((ref) => [ref, "reference"] as [string, "reference"])]);
    if (!contact.phone && !contact.email) return;
    const current = await this.checked<{ phone?: string; email?: string } | null>(this.db.from("work_contacts").select("phone,email").eq("case_id", id).maybeSingle());
    await this.checked(this.db.from("work_contacts").upsert({ case_id: id, contact_key: contact.key ?? "unknown", phone: current?.phone ?? contact.phone ?? null, email: current?.email ?? contact.email ?? null }));
  }
  async findCases(q: { thread?: string; ref?: string; lead?: string; contact?: string }) {
    const pairs: [string | undefined, string][] = [[q.thread, "thread"], [q.ref, "reference"], [q.lead, "lead"], [q.contact, "contact"]];
    const hashes = (await Promise.all(pairs.filter(([raw]) => raw != null).map(([raw, kind]) => hashKey(`${kind}:${raw}`)))).filter((h) => !this.noLink.has(h));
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
    await this.link(row.id, [...(c.lead_id ? [[c.lead_id, "lead"] as [string, "lead"]] : []), ...c.thread_keys.map((t) => [t, "thread"] as [string, "thread"]), ...c.evidence_refs.map((r) => [r, "reference"] as [string, "reference"])]);
    return row;
  }
  async patchCase(id: string, patch: Partial<WorkCase>) {
    await this.checked(this.db.from("work_cases").update(patch).eq("id", id));
    await this.link(id, [...(patch.thread_keys ?? []).map((t) => [t, "thread"] as [string, "thread"]), ...(patch.evidence_refs ?? []).map((r) => [r, "reference"] as [string, "reference"])]);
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
  async managers() { return await this.remember("managers", async () => (await this.checked<{ user_id: string }[]>(this.db.from("user_roles").select("user_id").in("role", ["super_admin", "admin"]))).map((r) => r.user_id)); }
  async claimsStaff() { return await this.remember("claims", async () => (await this.checked<string[] | null>(this.db.rpc("work_claims_members"))) ?? []); }
  async privatiseLinked(id: string) { await this.checked(this.db.rpc("work_privatise_linked", { _case: id })); }
  async privateOwner() { return await this.remember("owner", () => this.checked<string | null>(this.db.rpc("work_private_owner"))); }
  async isStopped(key: string) { return !!await this.checked(this.db.from("work_stops").select("contact_key").eq("contact_key", await hashKey(key)).maybeSingle()); }
  async addStop(key: string, source: string) { await this.checked(this.db.from("work_stops").upsert({ contact_key: await hashKey(key), source }, { onConflict: "contact_key" })); }
}
