// Ops work engine: turns incoming events into cases, and time into reminders and escalations.
// Pure over a Store, so the same code runs in the worker and in fixture tests. It never sends anything to a customer.
import { deadlines, parseDueTime, tierRank, type Hours, type Tier } from "./sla.ts";
import { caseInScope, gate } from "./scope.ts";
import { mailSummary, type Triage } from "./triage.ts";
import { classifyNeed, claimsSignal, contactKey, findRefs, isMedicalEmergency, isStop, isTest, mailNoise, redact, stripQuoted, type Queue } from "./classify.ts";

// Who may see a case, kept apart from its queue. private: the owner alone. claims: approved claims staff see fixed safe facts, the handler and the owner work it. quarantine: the owner alone.
export type Classification = "standard" | "private" | "claims" | "quarantine";
export type CaseState = "new" | "in_progress" | "waiting_customer" | "resolved" | "lost" | "suppressed";
export const CLOSED: CaseState[] = ["resolved", "lost", "suppressed"];
export interface WorkCase {
  id: string; reference: string; queue: Queue; classification: Classification; origin: "website" | "whatsapp" | "email";
  channels: string[]; website_handoff: boolean; origin_hint: string | null; lead_id: string | null; owner_id: string | null;
  display_name: string; reason: string; intent: string; tier: Tier; state: CaseState; sales_suppressed: boolean;
  ambiguous: boolean; ambiguity_note: string | null; received_at: string; last_inbound_at: string | null;
  first_response_due_at: string | null; supervisor_due_at: string | null; management_due_at: string | null;
  first_human_response_at: string | null; next_action: "call" | "open_chat" | "reply_email" | "review";
  next_action_due_at: string | null; promised_at: string | null; escalation_level: number; out_of_hours: boolean; coverage_gap: boolean;
  departure_at: string | null; milestones: string[]; evidence_refs: string[]; summary: string | null;
  summary_source: "ai" | "rules" | "staff" | null; summary_event_count: number; hello_channel_id: number | null; thread_keys: string[];
  phone_tail: string | null; has_phone: boolean; has_email: boolean; source_key?: string | null;
  historic?: boolean; escalation_reason?: "asked" | "chased" | null; // older than go-live: shown quietly, never timed or alerted
}
export interface WorkEvent {
  case_id: string | null; source: string; source_event_id: string; kind: string;
  actor: "customer" | "staff" | "automation" | "partner_system" | "system"; occurred_at: string;
  staff_id?: string | null; snippet: string | null; excluded_reason?: string | null; meta: Record<string, unknown>;
}
export interface Commitment {
  id: string; case_id: string; text: string; due_at: string; state: "open" | "fulfilled" | "missed" | "cancelled"; source: "staff" | "ai" | "rules";
  created_at: string; reminded_at: string | null; verified_at: string | null; missed_at: string | null; escalated_at: string | null;
}
export interface Alert { case_id: string | null; recipient_id: string; audience: "owner" | "supervisor" | "management"; kind: string; body: string; dedupe_key: string }
export interface Incoming {
  source: "website" | "whatsapp" | "gmail"; id: string; at: string;
  scope?: string; // set only by a reader that verified one of the four fixed sources
  kind: "enquiry" | "message" | "brief_verified" | "ack_accepted" | "ack_failed" | "delivered" | "read" | "staff_message" | "auto_message";
  name?: string; phone?: string; email?: string; text?: string; subject?: string; thread?: string;
  verified_refs?: string[]; lead_id?: string; source_type?: string; owner_id?: string | null; origin_hint?: string; staff_id?: string;
  mailbox?: string; to?: string[]; cc?: string[]; list_id?: string; from?: string; auto_submitted?: string; precedence?: string;
  triage?: Triage; historic?: boolean; unverified?: boolean; sent?: boolean; // set only by the mailbox reader
}
export interface Store {
  findEvent(source: string, id: string): Promise<{ case_id: string | null } | null>;
  verifyRefs(refs: string[]): Promise<string[]>;
  getCase(id: string): Promise<WorkCase | null>;
  addEvent(e: WorkEvent): Promise<boolean>; // false when the event already exists
  findCases(q: { thread?: string; ref?: string; lead?: string; contact?: string }): Promise<WorkCase[]>;
  createCase(c: Omit<WorkCase, "id" | "reference">, contact: { key: string | null; phone?: string; email?: string; refs?: string[]; event_key?: string }): Promise<WorkCase>;
  bindContact(id: string, contact: { key: string | null; phone?: string; email?: string; refs?: string[] }): Promise<void>;
  restrictLinked(id: string, level: "claims" | "quarantine"): Promise<void>;
  patchCase(id: string, patch: Partial<WorkCase>): Promise<void>;
  scrubCase(id: string): Promise<void>; // removes stored text, summaries and alerts for a case that became restricted
  openCases(): Promise<WorkCase[]>;
  caseEvents(id: string): Promise<WorkEvent[]>;
  pendingCommitments(): Promise<Commitment[]>; // open, or missed and not yet escalated
  addCommitment(c: Pick<Commitment, "case_id" | "text" | "due_at" | "source"> & { created_at: string }): Promise<void>;
  patchCommitment(id: string, patch: Partial<Commitment>): Promise<void>;
  addAlert(a: Alert): Promise<boolean>; // false when that alert already exists for that person
  supervisorOf(uid: string): Promise<string | null>;
  managers(): Promise<string[]>;
  claimsStaff(): Promise<string[]>;
  privatiseLinked(id: string): Promise<void>; // owner-only, queue unchanged, earlier text scrubbed
  privateOwner(): Promise<string | null>; // the one verified owner account, or null: then private work is shown to nobody
  isStopped(key: string): Promise<boolean>;
  addStop(key: string, source: string): Promise<void>;
  // Look a whole batch up in a few reads instead of several per message. Answers only what is already stored; every write still checks again.
  prepare?(source: string, ids: string[], links: { threads: string[]; contacts: string[] }): Promise<Map<string, { case_id: string | null; classification: Classification | null; in_scope?: boolean }>>;
}
export type IngestResult = { result: "created" | "appended" | "updated" | "duplicate" | "excluded" | "suppressed"; case_id?: string; reason?: string };

const iso = (d: Date) => d.toISOString();
const union = (a: string[], b: (string | undefined | null)[]) => [...new Set([...a, ...b.filter(Boolean) as string[]])];
const minIso = (a: string | null, b: string) => (!a || b < a ? b : a);
const isOpen = (c: WorkCase) => !CLOSED.includes(c.state);
const VAGUE = ["unknown", "greeting", "general"];
const RESTRICTED_NAME = "Restricted case", RESTRICTED_REASON = "Restricted — owner review", CLAIM_NAME = "Claim", CLAIM_REASON = "Claim — needs review";
// A claim keeps its handler when that person is on the claims team. Otherwise it is left unassigned for the team to take.
const claimsHandler = async (store: Store, owner: string | null | undefined) => owner && (await store.claimsStaff()).includes(owner) ? owner : null;
const HUMAN_OUTCOMES = ["connected", "call_later", "quote_shared", "resolved"];
// Proof of human contact: a staff message or a recorded outcome where staff reached the customer. Briefs, receipts, automated messages and opening a contact are not.
export const isHumanResponse = (e: WorkEvent) => e.actor === "staff" && (e.kind === "staff_message" || (e.kind === "outcome" && HUMAN_OUTCOMES.includes(String(e.meta?.outcome))));
export const ruleSummary = (reason: string, channel: string, text: string) => { const t = redact(text, 160); return `${reason} (${channel}).${t ? ` Latest: “${t}”` : ""}`; };

async function locate(store: Store, ev: Incoming, refs: string[], queue?: Queue): Promise<WorkCase | null> {
  const hits = new Map<string, WorkCase>();
  const add = (list: WorkCase[]) => list.forEach((c) => hits.set(c.id, c));
  if (ev.lead_id) add(await store.findCases({ lead: ev.lead_id }));
  if (ev.thread) add(await store.findCases({ thread: ev.thread }));
  for (const ref of refs) add(await store.findCases({ ref }));
  const all = [...hits.values()].sort((a, b) => b.received_at.localeCompare(a.received_at));
  // A restricted match always wins, so a copy can never land in a less restricted case.
  return all.find((c) => c.classification !== "standard") ?? all.find((c) => isOpen(c) && c.queue === queue) ?? all.find(isOpen) ?? all[0] ?? null;
}
async function restrict(store: Store, c: Pick<WorkCase, "id" | "classification" | "owner_id">, level: Classification) {
  if (c.classification === "claims" || (c.classification === level)) return;
  const claim = level === "claims";
  await store.patchCase(c.id, { classification: level, queue: "claims", summary: null, summary_source: null, intent: claim ? "claim" : "restricted",
    display_name: claim ? CLAIM_NAME : RESTRICTED_NAME, reason: claim ? CLAIM_REASON : RESTRICTED_REASON, ambiguity_note: null, evidence_refs: [],
    owner_id: claim ? await claimsHandler(store, c.owner_id) : await store.privateOwner() });
  await store.scrubCase(c.id);
  await store.restrictLinked(c.id, level as "claims" | "quarantine");
}

const hash = async (v: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)))].map(n => n.toString(16).padStart(2,"0")).join("");
export const mailEventId = async (id: string) => "mail:" + await hash(id);
const mailThread = async (thread: string) => "mail-thread:" + await hash(thread);
export async function ingest(store: Store, hours: Hours, ev: Incoming, _now: Date): Promise<IngestResult> {
  // Provider IDs and thread references stay opaque, including on the staff history/read API. Only business events ever reach storage.
  if (ev.source === "gmail" && ev.triage) {
    ev = { ...ev, id: await mailEventId(ev.id), thread: ev.thread ? await mailThread(ev.thread) : undefined };
  }
  const blocked = gate(ev);
  if (blocked) return { result: "excluded", reason: blocked }; // out of scope: nothing about it is stored, matched, summarised or alerted
  const at = new Date(ev.at), signal = claimsSignal(ev);
  const level: Classification = signal === "claims" ? "claims" : signal === "uncertain" ? "quarantine" : "standard";
  let seen = await store.findEvent(ev.source, ev.id);
  if (ev.source === "gmail" && ev.triage) {
    // Filed earlier under a case that no longer belongs here, such as direct mail. That record stays as it is and hidden; the group message is filed once
    // on its own, under a second fixed id.
    const before = seen?.case_id ? await store.getCase(seen.case_id) : null;
    if (before && !caseInScope(before)) { ev.id = await mailEventId("group:" + ev.id); seen = await store.findEvent(ev.source, ev.id); }
    if (seen) {
      if (seen.case_id && ev.triage.keep && ev.triage.guard && (await store.getCase(seen.case_id))?.classification === "standard") await store.privatiseLinked(seen.case_id);
      return { result: "duplicate", case_id: seen.case_id ?? undefined };
    }
    return await ingestMail(store, hours, ev, ev.triage);
  }
  if (seen) {
    // A late copy (for example the same email reaching the claims list afterwards) still tightens the existing case.
    if (seen.case_id && level !== "standard") {
      const c = await store.getCase(seen.case_id);
      if (c) await restrict(store, c, level);
    }
    return { result: "duplicate", case_id: seen.case_id ?? undefined };
  }
  const event = (case_id: string | null, x: Partial<WorkEvent>): WorkEvent => ({ case_id, source: ev.source, source_event_id: ev.id, kind: ev.kind,
    actor: "system", occurred_at: ev.at, snippet: null, meta: ev.mailbox ? { mailbox: ev.mailbox } : {}, ...x });
  const exclude = async (reason: string): Promise<IngestResult> =>
    (await store.addEvent(event(null, { excluded_reason: reason }))) ? { result: "excluded", reason } : { result: "duplicate" };

  const text = stripQuoted(`${ev.subject ? ev.subject + "\n" : ""}${ev.text ?? ""}`);
  if (ev.source === "gmail") { const noise = mailNoise(ev); if (noise) return exclude(noise); }
  if (isTest(text) || isTest(ev.name ?? "")) return exclude("test");
  const key = contactKey(ev.phone, ev.email), candidates = findRefs(text);
  // Message text and source hints are never self-verifying. Only established references or an internal website receipt can link a case.
  const refs = union(await store.verifyRefs(candidates), ev.verified_refs ?? []);

  if (ev.kind !== "enquiry" && ev.kind !== "message") {
    const c = await locate(store, ev, []);
    if (!c) return exclude("no_case");
    // An email from the team is a reply to this customer only if it was addressed to them. A note to colleagues or a partner is not.
    if (ev.source === "gmail" && ev.kind === "staff_message") {
      let addressed = false;
      for (const a of new Set([...(ev.to ?? []), ...(ev.cc ?? [])])) if (!addressed && !a.endsWith("@sankash.in")) addressed = (await store.findCases({ contact: "e:" + a.toLowerCase() })).some((x) => x.id === c.id);
      if (!addressed) return exclude("internal_note");
    }
    const restricted = c.classification !== "standard";
    const patch: Partial<WorkCase> = { milestones: union(c.milestones, [ev.kind === "staff_message" || ev.kind === "auto_message" ? null : ev.kind]) };
    if (ev.kind === "brief_verified") patch.website_handoff = true;
    if (ev.kind === "ack_accepted" && ev.thread) {
      patch.thread_keys = union(c.thread_keys, [ev.thread]); patch.channels = union(c.channels, ["whatsapp"]);
      const n = Number(ev.thread.replace(/^wa:/, "")); if (Number.isInteger(n) && n > 0) patch.hello_channel_id = n;
    }
    if (ev.kind === "staff_message") {
      patch.first_human_response_at = minIso(c.first_human_response_at, ev.at);
      if (c.state === "new") patch.state = "in_progress";
      const due = parseDueTime(text, at);
      if (due && isOpen(c)) {
        await store.addCommitment({ case_id: c.id, text: restricted ? "Restricted commitment" : redact(text, 120), due_at: iso(due), source: "rules", created_at: ev.at });
        patch.promised_at = iso(due); patch.next_action_due_at = iso(due);
      }
    }
    if (!(await store.addEvent(event(c.id, { actor: ev.kind === "staff_message" ? "staff" : "automation", staff_id: ev.staff_id ?? null,
      snippet: !restricted && ev.kind === "staff_message" ? redact(text) : null })))) return { result: "duplicate", case_id: c.id };
    await store.patchCase(c.id, patch);
    return { result: "updated", case_id: c.id };
  }

  const need = classifyNeed(text, at, ev.source_type, ev.mailbox);
  const channel = ev.source === "gmail" ? "email" : ev.source;
  const linked = await locate(store, ev, refs, need.queue);

  const old = !!ev.historic;
  if (isStop(text)) {
    if (key) {
      await store.addStop(key, ev.source);
      // An opt-out from before go-live is remembered, but it never closes work that is already open.
      if (!old)
      for (const c of await store.findCases({ contact: key }))
        if (isOpen(c) && c.classification === "standard" && c.queue === "sales") await store.patchCase(c.id, { sales_suppressed: true, state: "suppressed", next_action_due_at: null });
    }
    await store.addEvent(event(linked?.id ?? null, { actor: "customer", snippet: linked && linked.classification !== "standard" ? null : "STOP", excluded_reason: linked ? null : "stop" }));
    return { result: "suppressed", case_id: linked?.id };
  }

  const actor = ev.source === "gmail" && /no-?reply|donotreply|system@|notifications?@/i.test(ev.from ?? ev.email ?? "") ? "partner_system" : "customer";
  // From before go-live, on work that is already live or closed: it joins the history and changes nothing else. Only privacy can still tighten.
  if (old && linked && (!linked.historic || !isOpen(linked))) {
    const plain = level === "standard" && linked.classification === "standard";
    if (!(await store.addEvent(event(linked.id, { actor, snippet: plain ? redact(text) : null })))) return { result: "duplicate", case_id: linked.id };
    if (level !== "standard") await restrict(store, linked, level);
    return { result: "appended", case_id: linked.id };
  }
  if (linked) {
    await store.bindContact(linked.id, { key, phone: ev.phone, email: ev.email, refs });
    const worst: Classification = linked.classification === "claims" || level === "claims" ? "claims" : linked.classification === "quarantine" || level === "quarantine" ? "quarantine" : "standard";
    const newReference = candidates.length > 0 && linked.evidence_refs.length > 0 && !candidates.some((r) => linked.evidence_refs.includes(r));
    const distinct = worst === "standard" && !VAGUE.includes(need.intent) && !VAGUE.includes(linked.intent) && ((need.queue !== linked.queue && need.intent !== "callback") || newReference);
    if (isOpen(linked) && !distinct) {
      // Minutes from provider acceptance of our acknowledgement to this genuine reply, when both are known.
      const accepted = linked.milestones.includes("ack_accepted") && !linked.milestones.includes("customer_replied")
        ? (await store.caseEvents(linked.id)).find((e) => e.kind === "ack_accepted")?.occurred_at : undefined;
      const meta = { ...(ev.mailbox ? { mailbox: ev.mailbox } : {}), ...(accepted ? { reply_after_minutes: Math.round((at.getTime() - new Date(accepted).getTime()) / 60000) } : {}) };
      if (!(await store.addEvent(event(linked.id, { actor, meta, snippet: worst === "standard" ? redact(text) : null })))) return { result: "duplicate", case_id: linked.id };
      const patch: Partial<WorkCase> = { last_inbound_at: ev.at > (linked.last_inbound_at ?? "") ? ev.at : linked.last_inbound_at,
        channels: union(linked.channels, [channel]), thread_keys: union(linked.thread_keys, [ev.thread]) };
      if (old) patch.received_at = minIso(linked.received_at, ev.at);
      // The first message after go-live turns quiet history into current work, timed from now.
      const wakes = !old && !!linked.historic;
      if (wakes) {
        const d = deadlines(hours, linked.tier, at); patch.historic = false;
        if (!linked.first_human_response_at) Object.assign(patch, { first_response_due_at: iso(d.first), supervisor_due_at: iso(d.supervisor), management_due_at: iso(d.management) });
      }
      if (worst !== "standard") { await store.patchCase(linked.id, patch); await restrict(store, linked, worst); return { result: "appended", case_id: linked.id }; }
      patch.evidence_refs = union(linked.evidence_refs, refs);
      patch.milestones = union(linked.milestones, ["customer_replied"]);
      // "Ok" or a photo after a clear request says nothing new about what is needed.
      const sharper = tierRank(need.tier) < tierRank(linked.tier) && !(VAGUE.includes(need.intent) && !VAGUE.includes(linked.intent));
      const tier = sharper ? need.tier : linked.tier;
      if (sharper || (VAGUE.includes(linked.intent) && !VAGUE.includes(need.intent))) {
        Object.assign(patch, { tier, intent: need.intent, reason: need.reason, queue: VAGUE.includes(linked.intent) ? need.queue : linked.queue });
      }
      if (!old && !linked.first_human_response_at && patch.tier) {
        const d = deadlines(hours, tier, at);
        Object.assign(patch, { first_response_due_at: minIso(linked.first_response_due_at, iso(d.first)), supervisor_due_at: minIso(linked.supervisor_due_at, iso(d.supervisor)), management_due_at: minIso(linked.management_due_at, iso(d.management)) });
      }
      if (need.departureAt) patch.departure_at = iso(need.departureAt);
      if (old) { /* no timers for history */ }
      else if (need.callbackAt) patch.next_action_due_at = iso(need.callbackAt);
      else if (linked.first_human_response_at) patch.next_action_due_at = minIso(linked.next_action_due_at, iso(deadlines(hours, tier, at).first));
      if (linked.state === "waiting_customer") patch.state = "in_progress";
      await store.patchCase(linked.id, patch);
      return { result: "appended", case_id: linked.id };
    }
  }

  // New case. Same contact alone is never proof of the same enquiry: flag it instead of merging.
  const inherited: Classification = linked && linked.classification !== "standard" ? (linked.classification === "claims" || level === "claims" ? "claims" : "quarantine") : level;
  const others = key && inherited === "standard" && !linked ? (await store.findCases({ contact: key })).filter((c) => isOpen(c) && c.classification === "standard") : [];
  const similar = others.find((o) => o.queue === need.queue || VAGUE.includes(need.intent) || VAGUE.includes(o.intent));
  const restricted = inherited !== "standard";
  const tier: Tier = restricted ? (isMedicalEmergency(text) ? "critical" : "regular") : need.tier;
  const d = deadlines(hours, tier, at);
  const phone = (ev.phone ?? "").replace(/\D/g, "");
  const wa = ev.thread?.startsWith("wa:") ? Number(ev.thread.slice(3)) : NaN;
  const c = await store.createCase({
    queue: restricted ? "claims" : need.queue, classification: inherited, origin: channel, channels: [channel], website_handoff: false,
    origin_hint: restricted ? null : ev.origin_hint ?? null, lead_id: ev.lead_id ?? null,
    owner_id: inherited === "claims" ? await claimsHandler(store, ev.owner_id ?? linked?.owner_id) : restricted ? await store.privateOwner() : ev.owner_id ?? (linked && need.queue === linked.queue ? linked.owner_id : similar?.owner_id) ?? null,
    display_name: inherited === "claims" ? CLAIM_NAME : restricted ? RESTRICTED_NAME : redact(ev.name || "Unknown", 60) || "Unknown", reason: inherited === "claims" ? CLAIM_REASON : restricted ? RESTRICTED_REASON : need.reason,
    intent: inherited === "claims" ? "claim" : restricted ? "restricted" : need.intent, tier, state: "new", sales_suppressed: key ? await store.isStopped(key) : false,
    ambiguous: !restricted && !!similar, ambiguity_note: !restricted && similar ? `Possible duplicate of ${similar.reference} — same contact, not verified` : null,
    received_at: ev.at, last_inbound_at: ev.at, first_response_due_at: old ? null : iso(d.first), supervisor_due_at: old ? null : iso(d.supervisor), management_due_at: old ? null : iso(d.management),
    first_human_response_at: null, next_action: restricted ? "review" : channel === "whatsapp" ? "open_chat" : phone ? "call" : "reply_email",
    next_action_due_at: !old && !restricted && need.callbackAt ? iso(need.callbackAt) : null, promised_at: null, escalation_level: 0,
    out_of_hours: !old && d.outOfHours, coverage_gap: !old && tier === "critical" && d.outOfHours, departure_at: !restricted && need.departureAt ? iso(need.departureAt) : null,
    milestones: [], evidence_refs: restricted ? [] : refs, summary: restricted ? null : ruleSummary(need.reason, channel, text), summary_source: restricted ? null : "rules",
    summary_event_count: 1, hello_channel_id: Number.isInteger(wa) && wa > 0 ? wa : null, thread_keys: ev.thread ? [ev.thread] : [],
    phone_tail: phone.length >= 4 ? phone.slice(-4) : null, has_phone: phone.length >= 10, has_email: !!ev.email, source_key: ev.scope ?? null, historic: old,
  }, { key, phone: ev.phone, email: ev.email, refs, event_key: ev.source+":"+ev.id });
  if (restricted) await store.restrictLinked(c.id, inherited as "claims" | "quarantine");
  await store.addEvent(event(c.id, { actor, snippet: restricted ? null : redact(text), meta: { ...(ev.mailbox ? { mailbox: ev.mailbox } : {}), first: true } }));
  await coverageAlert(store, c);
  return { result: "created", case_id: c.id };
}

// Out-of-hours critical work is shown and flagged at once; nobody is promised a response by staff who are not on duty.
async function coverageAlert(store: Store, c: WorkCase) {
  if (!c.coverage_gap) return;
  const restricted = c.classification !== "standard", to = restricted ? await restrictedReaders(store, c, "owner") : await store.managers();
  for (const r of new Set(to)) await store.addAlert({ case_id: c.id, recipient_id: r, audience: "management", kind: "coverage_gap",
    body: restricted ? "Restricted queue: critical item arrived outside staffed hours" : `${c.reference} · Critical item arrived outside staffed hours — no cover on duty`, dedupe_key: `gap:${c.id}` });
}
// Private and quarantined work: the owner. A claim: its handler first, or the whole claims team while nobody has taken it; the owner is told when it escalates.
async function restrictedReaders(store: Store, c: Pick<WorkCase, "classification" | "owner_id">, audience: Alert["audience"]): Promise<string[]> {
  const owner = await store.privateOwner();
  if (c.classification !== "claims") return owner ? [owner] : [];
  const handler = await claimsHandler(store, c.owner_id);
  return [...(handler ? (audience === "owner" ? [handler] : [handler, owner]) : [...await store.claimsStaff(), owner])].filter((x): x is string => !!x);
}

// One email from the connected mailbox, already sorted in memory. Continues a case, opens one, or leaves no trace at all.
// The words themselves are kept (short and redacted) only for a clear request that reached the team's groups; for everyone else's eyes a case
// holds fixed facts such as "asks for status". Older mail is filed without timers, alerts or changes to newer work.
async function ingestMail(store: Store, hours: Hours, ev: Incoming, t: Triage): Promise<IngestResult> {
  if (t.hard) return { result: "excluded", reason: "not_business" };
  const at = new Date(ev.at), text = stripQuoted(ev.text ?? ""), key = contactKey(null, ev.email), refs = await store.verifyRefs(findRefs(`${ev.subject ?? ""}\n${text}`));
  const hits = new Map<string, WorkCase>();
  for (const q of [ev.thread ? { thread: ev.thread } : null, ...refs.map((ref) => ({ ref }))]) if (q) (await store.findCases(q)).forEach((c) => hits.set(c.id, c));
  const all = [...hits.values()].sort((a, b) => b.received_at.localeCompare(a.received_at));
  const linked = all.find((c) => isOpen(c) && c.queue === t.queue) ?? all.find(isOpen) ?? all[0] ?? null;
  const event = (case_id: string, x: Partial<WorkEvent>): WorkEvent => ({ case_id, source: "gmail", source_event_id: ev.id, kind: ev.kind, actor: "customer", occurred_at: ev.at, snippet: null,
    meta: ev.mailbox ? { mailbox: ev.mailbox } : {}, ...x });
  const visible = (_c: WorkCase) => null; // fixed case facts only: no actual email text is stored

  if (linked && (ev.kind === "staff_message" || ev.kind === "auto_message")) {
    if (ev.unverified) return { result: "excluded", reason: "reply_unverified" };
    // A reply counts only when it was addressed to the person who asked. A note to colleagues, a partner or somebody else is not one.
    let to: WorkCase | null = null;
    for (const a of new Set([...(ev.to ?? []), ...(ev.cc ?? [])])) if (!to && !a.endsWith("@sankash.in")) {
      const theirs = (await store.findCases({ contact: "e:" + a.toLowerCase() })).map((c) => c.id); to = [linked, ...all].find((c) => theirs.includes(c.id)) ?? null;
    }
    if (!to) return { result: "excluded", reason: "internal_note" };
    const human = ev.kind === "staff_message";
    if (!(await store.addEvent(event(to.id, { kind: ev.kind, actor: human ? "staff" : "automation", snippet: human ? visible(to) : null })))) return { result: "duplicate", case_id: to.id };
    if (!human) return { result: "updated", case_id: to.id };
    // Written before this request arrived, so it is part of the history but not an answer to it.
    if (ev.at < to.received_at) return { result: "updated", case_id: to.id };
    const patch: Partial<WorkCase> = { first_human_response_at: minIso(to.first_human_response_at, ev.at), escalation_reason: ev.historic || ev.at < (to.last_inbound_at ?? "") ? to.escalation_reason : null };
    // A reply found late, from before the customer's newest message, is credited but does not answer that newer message: its deadline stays.
    if (ev.at < (to.last_inbound_at ?? "") && isOpen(to) && !to.next_action_due_at && !to.first_human_response_at && to.first_response_due_at) patch.next_action_due_at = to.first_response_due_at;
    if (to.state === "new") patch.state = "in_progress";
    const due = ev.historic ? null : parseDueTime(text, at);
    if (due && isOpen(to)) {
      await store.addCommitment({ case_id: to.id, text: /call|phone|ring/i.test(text) ? "Promised call" : /quote/i.test(text) ? "Promised quote" : "Promised follow-up", due_at: iso(due), source: "rules", created_at: ev.at });
      Object.assign(patch, { promised_at: iso(due), next_action_due_at: iso(due) });
    }
    await store.patchCase(to.id, patch);
    return { result: "updated", case_id: to.id };
  }
  if (ev.kind === "auto_message") return { result: "excluded", reason: "auto_message" };
  // A colleague's answer to somebody outside, copied to a group, whose request is not here: it is no request itself. It is matched if the request turns up.
  if (ev.kind === "staff_message" && [...(ev.to ?? []), ...(ev.cc ?? [])].some((a) => !a.endsWith("@sankash.in"))) return { result: "excluded", reason: "no_case" };
  // The owner's own outgoing mail starts a case only when it hands a request to one of the groups.
  if (ev.sent && !ev.mailbox) return { result: "excluded", reason: "no_case" };
  if (isStop(ev.text ?? "")) {
    if (key && (linked || (await store.findCases({ contact: key })).length)) await store.addStop(key, "gmail");
    if (linked) await store.addEvent(event(linked.id, { kind: "message", snippet: linked.classification === "standard" ? "STOP" : null }));
    return { result: linked ? "suppressed" : "excluded", reason: "stop", case_id: linked?.id };
  }
  if (!t.keep && !t.ack) return { result: "excluded", reason: "not_business" };
  const actor = /no-?reply|donotreply|system@|notifications?@/i.test(ev.from ?? "") ? "partner_system" as const : "customer" as const;
  const newReference = !!linked && refs.length > 0 && linked.evidence_refs.length > 0 && !refs.some((x) => linked.evidence_refs.includes(x));
  const distinct = !!linked && !!t.queue && !t.unclear && !VAGUE.includes(linked.intent) && (t.queue !== linked.queue || newReference);
  // A thank-you, older mail and anything on the same need stay on the case. A thank-you never reopens or closes it.
  if (linked && !distinct && (isOpen(linked) || t.ack || ev.historic)) {
    await store.bindContact(linked.id, { key, email: ev.email, refs });
    const claim = t.queue === "claims" && !t.unclear && linked.classification !== "claims";
    if (t.guard && linked.classification === "standard" && !t.ack) {
      await store.privatiseLinked(linked.id); linked.classification = "private"; linked.owner_id = await store.privateOwner();
    }
    if (!(await store.addEvent(event(linked.id, { kind: "message", actor, snippet: claim ? null : visible(linked) })))) return { result: "duplicate", case_id: linked.id };
    const patch: Partial<WorkCase> = { channels: union(linked.channels, ["email"]), thread_keys: union(linked.thread_keys, [ev.thread]), last_inbound_at: ev.at > (linked.last_inbound_at ?? "") ? ev.at : linked.last_inbound_at };
    if (claim) {
      // The words turned out to be a claim: the whole case moves to Claims and earlier text is wiped, so nothing stays with the team.
      Object.assign(patch, { classification: linked.classification === "private" || t.privacy === "private" ? "private" : "claims", queue: "claims", intent: "claim", reason: t.reason, summary: mailSummary(t), summary_source: "rules", ambiguity_note: null, evidence_refs: [],
        owner_id: linked.classification === "private" || t.privacy === "private" ? await store.privateOwner() : await claimsHandler(store, linked.owner_id) });
      await store.patchCase(linked.id, patch); await store.scrubCase(linked.id);
    } else if (t.ack || (ev.historic && !linked.historic)) { await store.patchCase(linked.id, patch); return { result: "appended", case_id: linked.id }; }
    const known = !!t.queue && !t.unclear, sharper = t.keep && tierRank(t.tier) < tierRank(linked.tier), tier = sharper ? t.tier : linked.tier;
    if (known && VAGUE.includes(linked.intent)) Object.assign(patch, { intent: t.intent, reason: t.reason, queue: t.queue!, ambiguous: false });
    if (sharper) patch.tier = tier;
    if (t.keep && !claim) Object.assign(patch, { summary: mailSummary({ reason: patch.reason ?? linked.reason, facts: t.facts }), summary_source: "rules" });
    if (!ev.historic) {
      // Three messages with no reply seen since is repeated chasing, whatever the words are.
      const events = await store.caseEvents(linked.id), answered = events.filter(isHumanResponse).map((e) => e.occurred_at).sort().pop() ?? "";
      const waiting = events.filter((e) => e.actor === "customer" && e.occurred_at > answered && e.occurred_at >= linked.received_at).length;
      patch.escalation_reason = t.escalate ?? linked.escalation_reason ?? (waiting >= 3 && !linked.historic ? "chased" : null);
      if (linked.state === "waiting_customer") patch.state = "in_progress";
      const d = deadlines(hours, tier, at);
      if (linked.historic) patch.historic = false; // new words on an old request make it current work from now, not from then
      if (!linked.first_human_response_at && (linked.historic || sharper)) Object.assign(patch, { first_response_due_at: minIso(linked.first_response_due_at, iso(d.first)), supervisor_due_at: minIso(linked.supervisor_due_at, iso(d.supervisor)), management_due_at: minIso(linked.management_due_at, iso(d.management)) });
      if (t.callbackAt) patch.next_action_due_at = iso(t.callbackAt);
      else if (linked.first_human_response_at) patch.next_action_due_at = minIso(linked.next_action_due_at, iso(d.first));
      if (t.departureAt) patch.departure_at = iso(t.departureAt);
    } else patch.received_at = minIso(linked.received_at, ev.at);
    await store.patchCase(linked.id, patch);
    return { result: "appended", case_id: linked.id };
  }
  if (t.ack || (!t.keep && !linked)) return { result: "excluded", reason: "not_business" };

  const queue: Queue = t.queue ?? linked?.queue ?? "general";
  // Doubt about the sender, or a thread that already holds private work, keeps the new case with the owner.
  const level: Classification = t.privacy === "private" ? "private" : queue === "claims" ? "claims" : t.privacy === "standard" && !ev.unverified && !(linked && linked.classification !== "standard") ? "standard" : "private", standard = level === "standard";
  // One partner system writes for many customers, so the same automated sender says nothing about a duplicate.
  const others = key && !linked && actor === "customer" ? (await store.findCases({ contact: key })).filter((c) => isOpen(c) && (!standard || c.classification === "standard")) : [];
  const similar = others.find((o) => o.queue === queue), d = deadlines(hours, t.tier, at), old = !!ev.historic, reason = t.reason || "Possible business request — please sort";
  const c = await store.createCase({
    queue, classification: level, origin: "email", channels: ["email"], website_handoff: false, origin_hint: null, lead_id: null,
    owner_id: standard ? (linked && linked.queue === queue ? linked.owner_id : similar?.owner_id) ?? null : level === "claims" ? await claimsHandler(store, linked?.owner_id) : await store.privateOwner(),
    display_name: level === "claims" ? CLAIM_NAME : "Email request", reason, intent: t.intent, tier: t.tier, state: "new", sales_suppressed: key ? await store.isStopped(key) : false,
    ambiguous: t.unclear || !!similar, ambiguity_note: similar ? `Possible duplicate of ${similar.reference} — same contact, not verified` : t.unclear ? "Sorting is uncertain — please check the queue" : null,
    received_at: ev.at, last_inbound_at: ev.at, first_response_due_at: old ? null : iso(d.first), supervisor_due_at: old ? null : iso(d.supervisor), management_due_at: old ? null : iso(d.management),
    first_human_response_at: null, next_action: standard ? "reply_email" : "review", next_action_due_at: !old && t.callbackAt ? iso(t.callbackAt) : null, promised_at: null, escalation_level: 0,
    out_of_hours: !old && d.outOfHours, coverage_gap: !old && t.tier === "critical" && d.outOfHours, departure_at: t.departureAt ? iso(t.departureAt) : null,
    milestones: [], evidence_refs: standard ? refs : [], summary: mailSummary({ reason, facts: t.facts }), summary_source: "rules",
    summary_event_count: 1, hello_channel_id: null, thread_keys: ev.thread ? [ev.thread] : [], phone_tail: null, has_phone: false, has_email: !!ev.email, source_key: ev.scope ?? null,
    historic: old, escalation_reason: t.escalate,
  }, { key, email: ev.email, refs, event_key: "gmail:" + ev.id });
  await store.addEvent(event(c.id, { kind: "message", actor, snippet: null, meta: { ...(ev.mailbox ? { mailbox: ev.mailbox } : {}), first: true } }));
  if (level === "private" && t.guard) await store.privatiseLinked(c.id);
  await coverageAlert(store, c);
  return { result: "created", case_id: c.id };
}

// Reminders and escalations. Safe to run repeatedly: every alert has a stable key, so each fires once per person.
export async function tick(store: Store, _hours: Hours, now: Date): Promise<{ alerts: number }> {
  const managers = await store.managers(), t = now.getTime();
  let alerts = 0;
  const send = async (c: WorkCase, audience: Alert["audience"], kind: string, label: string, key: string) => {
    let to: string[];
    if (c.classification !== "standard") to = await restrictedReaders(store, c, audience); // never anyone else
    else if (audience === "owner") to = c.owner_id ? [c.owner_id] : managers;
    else if (audience === "supervisor") { const s = c.owner_id ? await store.supervisorOf(c.owner_id) : null; to = s ? [s] : managers; }
    else to = managers;
    for (const r of new Set(to)) if (await store.addAlert({ case_id: c.id, recipient_id: r, audience, kind, dedupe_key: key,
      body: c.classification === "standard" ? `${c.reference} · ${label}` : c.classification === "claims" ? `Claim ${c.reference} needs attention` : "Restricted case needs attention" })) alerts++;
  };
  const cases = await store.openCases(), byId = new Map(cases.map((c) => [c.id, c]));
  const past = (s: string | null, plusMin = 0) => !!s && t >= new Date(s).getTime() + plusMin * 60000;
  for (const c of cases) {
    if (c.historic && !c.next_action_due_at) continue;
    if (c.escalation_reason && !c.historic) await send(c, "supervisor", "request_escalation", "Request needs escalation review", `req:${c.id}:${c.escalation_reason}`);
    let level = c.escalation_level;
    if (!c.first_human_response_at && !c.promised_at) {
      const steps: [string | null, Alert["audience"], number, string][] = [[c.first_response_due_at, "owner", 1, "First response is due"],
        // Email: a colleague's reply that never reached the connected mailbox is invisible here. That is unknown coverage, never a confirmed missed response.
        [c.supervisor_due_at, "supervisor", 2, c.origin === "email" ? "No reply seen in email — coverage unknown, please check" : "No first response yet"],
        [c.management_due_at, "management", 3, c.origin === "email" ? "Still no reply seen in email — coverage unknown" : "Still no first response"]];
      for (const [due, audience, lvl, label] of steps) if (past(due)) { await send(c, audience, "first_response", label, `fr:${c.id}:${lvl}`); level = Math.max(level, lvl); }
    } else if (c.next_action_due_at && !c.promised_at) {
      if (past(c.next_action_due_at)) await send(c, "owner", "next_action", "Next action is overdue", `na:${c.id}:${c.next_action_due_at}:1`);
      if (past(c.next_action_due_at, 30)) { await send(c, "supervisor", "next_action", "Next action overdue by 30 minutes", `na:${c.id}:${c.next_action_due_at}:2`); level = Math.max(level, 2); }
    }
    if (level > c.escalation_level) { await store.patchCase(c.id, { escalation_level: level }); c.escalation_level = level; }
  }
  for (const m of await store.pendingCommitments()) {
    const c = byId.get(m.case_id);
    if (c?.historic) continue;
    if (!c) { await store.patchCommitment(m.id, { state: "cancelled" }); continue; }
    const due = new Date(m.due_at).getTime(), k = `c:${m.id}:${m.due_at}`;
    // Fifteen minutes before, or straight away when the promise was made later than that.
    if (!m.reminded_at && t >= Math.max(new Date(m.created_at).getTime(), due - 15 * 60000)) {
      await send(c, "owner", "commitment_reminder", "Promised follow-up is coming up", `${k}:remind`);
      await store.patchCommitment(m.id, { reminded_at: iso(now) }); m.reminded_at = iso(now);
    }
    if (t < due) continue;
    const kept = (await store.caseEvents(c.id)).some((e) => {
      if(!isHumanResponse(e) || e.occurred_at <= m.created_at || e.occurred_at > iso(now))return false;
      // A later "thanks" or acknowledgement is not proof that a promised call or quote happened.
      const promise=m.text.toLowerCase(), outcome=String(e.meta?.outcome ?? "");
      if(/call|phone|ring/.test(promise))return e.kind==="outcome" && outcome==="connected";
      if(/quote/.test(promise))return e.kind==="outcome" && outcome==="quote_shared";
      return e.kind==="outcome" && ["connected","resolved"].includes(outcome);
    });
    if (kept) {
      await store.patchCommitment(m.id, { state: "fulfilled", verified_at: iso(now) });
      if(c.promised_at===m.due_at || c.next_action_due_at===m.due_at)
        await store.patchCase(c.id,{promised_at:c.promised_at===m.due_at?null:c.promised_at,next_action_due_at:c.next_action_due_at===m.due_at?null:c.next_action_due_at});
      continue;
    }
    if (!m.verified_at) await store.patchCommitment(m.id, { verified_at: iso(now) });
    if (!m.missed_at && t >= due + 10 * 60000) {
      await store.patchCommitment(m.id, { state: "missed", missed_at: iso(now) }); m.missed_at = iso(now);
      await send(c, "owner", "commitment_missed", "Promised follow-up was missed", `${k}:miss`);
    }
    if (!m.escalated_at && t >= due + 30 * 60000) {
      await store.patchCommitment(m.id, { state: "missed", escalated_at: iso(now) });
      await send(c, "supervisor", "commitment_escalated", "Promise missed by 30 minutes", `${k}:esc`);
      if (c.escalation_level < 2) await store.patchCase(c.id, { escalation_level: 2 });
    }
  }
  return { alerts };
}

// One batch in time order. A reply can also stand before the first message that opened its case, or go to an address that only became known later in the
// batch. Those few are offered once more after the rest, from memory, so nothing depends on a second sync. What still belongs to nobody leaves no trace.
// When time runs out it stops between two messages: the caller sees fewer results than events and must not move its position.
export async function ingestBatch(store: Store, hours: Hours, events: Incoming[], now: Date, late: () => boolean = () => false): Promise<IngestResult[]> {
  const out: IngestResult[] = [], ids = await Promise.all(events.map((ev) => ev.source === "gmail" && ev.triage ? mailEventId(ev.id) : ev.id)), source = events[0]?.source;
  const useful = events.filter((ev) => !ev.triage?.hard), known = source && events.every((ev) => ev.source === source) ? await store.prepare?.(source, ids, {
    threads: (await Promise.all(useful.map(async (ev) => ev.thread && (ev.source === "gmail" && ev.triage ? mailThread(ev.thread) : ev.thread)))).filter((t): t is string => !!t),
    contacts: useful.flatMap((ev) => [contactKey(ev.phone, ev.email), ...(ev.kind === "message" ? [] : [...(ev.to ?? []), ...(ev.cc ?? [])].map((a) => "e:" + a.toLowerCase()))]).filter((k): k is string => !!k),
  }) : undefined;
  for (const [i, ev] of events.entries()) {
    if (late()) return out;
    // Already filed. Only a copy that must tighten privacy still goes through the full path.
    const have = known?.get(ids[i]), tighten = ev.triage ? ev.triage.keep && ev.triage.guard && have?.classification === "standard" : !!claimsSignal(ev) && have?.classification !== "claims";
    out.push(have && have.in_scope !== false && !(have.case_id && tighten) ? { result: "duplicate", case_id: have.case_id ?? undefined } : await ingest(store, hours, ev, now));
  }
  for (let turn = 0, moved = true; moved && turn < 3; turn++) {
    moved = false;
    for (let i = 0; i < events.length; i++) {
      if (late()) return out.slice(0, -1); // the rest is offered again next time
      const ev = events[i]; if (ev.source !== "gmail" || out[i].result !== "excluded" || !(ev.kind === "staff_message" || ev.triage?.ack)) continue;
      const again = await ingest(store, hours, ev, now); if (again.result !== "excluded") { out[i] = again; moved = true; }
    }
  }
  return out;
}
// Delays are measured only for messages after `since` (go-live); history is late by nature.
// Compares what the source says it has with what was captured. Unknown stays unknown: a failed read is never reported as zero.
export function reconcile(provider: { id: string; at: string }[] | null, captured: Map<string, string>, excluded: Set<string>, since = "") {
  if (!provider) return { known: false as const, seen: null, captured: null, duplicates: null, excluded: null, missing: [] as string[], max_delay_seconds: null };
  const ids = provider.map((p) => p.id), unique = new Set(ids);
  const missing = [...unique].filter((id) => !captured.has(id) && !excluded.has(id));
  const delays = provider.filter((p) => captured.has(p.id) && p.at >= since).map((p) => (new Date(captured.get(p.id)!).getTime() - new Date(p.at).getTime()) / 1000);
  return { known: true as const, seen: unique.size, captured: [...unique].filter((id) => captured.has(id)).length, duplicates: ids.length - unique.size,
    excluded: [...unique].filter((id) => excluded.has(id)).length, missing, max_delay_seconds: delays.length ? Math.max(0, Math.round(Math.max(...delays))) : null };
}
// Replays missed events once through the normal path. Only events confirmed present afterwards count as recovered.
export async function replayMissing(store: Store, hours: Hours, events: Incoming[], now: Date) {
  let recovered = 0;
  for (const ev of events) {
    const r = await ingest(store, hours, ev, now);
    if (r.result !== "duplicate" && (await store.findEvent(ev.source, ev.id))) recovered++;
  }
  return { attempted: events.length, recovered };
}
export type SourceRow = { enabled: boolean; connected: boolean; last_good_sync_at: string | null; gap_from: string | null; last_error: string | null };
export function feedHealth(s: SourceRow, now: Date, staleSeconds = 900): "not_connected" | "off" | "never_synced" | "gap" | "stale" | "ok" {
  if (!s.connected) return "not_connected";
  if (!s.enabled) return "off";
  if (!s.last_good_sync_at) return "never_synced";
  if (s.gap_from || s.last_error) return "gap";
  return now.getTime() - new Date(s.last_good_sync_at).getTime() > staleSeconds * 1000 ? "stale" : "ok";
}
