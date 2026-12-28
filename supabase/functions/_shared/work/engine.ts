// Ops work engine: turns incoming events into cases, and time into reminders and escalations.
// Pure over a Store, so the same code runs in the worker and in fixture tests. It never sends anything to a customer.
import { deadlines, parseDueTime, tierRank, type Hours, type Tier } from "./sla.ts";
import { gate } from "./scope.ts";
import { classifyNeed, claimsSignal, contactKey, findRefs, isMedicalEmergency, isStop, isTest, mailNoise, redact, stripQuoted, type Queue } from "./classify.ts";

export type Classification = "standard" | "claims" | "quarantine";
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
  isStopped(key: string): Promise<boolean>;
  addStop(key: string, source: string): Promise<void>;
}
export type IngestResult = { result: "created" | "appended" | "updated" | "duplicate" | "excluded" | "suppressed"; case_id?: string; reason?: string };

const iso = (d: Date) => d.toISOString();
const union = (a: string[], b: (string | undefined | null)[]) => [...new Set([...a, ...b.filter(Boolean) as string[]])];
const minIso = (a: string | null, b: string) => (!a || b < a ? b : a);
const isOpen = (c: WorkCase) => !CLOSED.includes(c.state);
const VAGUE = ["unknown", "greeting", "general"];
const RESTRICTED_NAME = "Restricted case", RESTRICTED_REASON = "Restricted — authorised claims staff only";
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
  const staff = await store.claimsStaff();
  await store.patchCase(c.id, { classification: level, queue: "claims", summary: null, summary_source: null, intent: "restricted",
    display_name: RESTRICTED_NAME, reason: RESTRICTED_REASON, ambiguity_note: null, evidence_refs: [],
    owner_id: c.owner_id && staff.includes(c.owner_id) ? c.owner_id : null });
  await store.scrubCase(c.id);
  await store.restrictLinked(c.id, level as "claims" | "quarantine");
}

export async function ingest(store: Store, hours: Hours, ev: Incoming, _now: Date): Promise<IngestResult> {
  const blocked = gate(ev);
  if (blocked) return { result: "excluded", reason: blocked }; // out of scope: nothing about it is stored, matched, summarised or alerted
  const at = new Date(ev.at), signal = claimsSignal(ev);
  const level: Classification = signal === "claims" ? "claims" : signal === "uncertain" ? "quarantine" : "standard";
  const seen = await store.findEvent(ev.source, ev.id);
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

  if (isStop(text)) {
    if (key) {
      await store.addStop(key, ev.source);
      for (const c of await store.findCases({ contact: key }))
        if (isOpen(c) && c.classification === "standard" && c.queue === "sales") await store.patchCase(c.id, { sales_suppressed: true, state: "suppressed", next_action_due_at: null });
    }
    await store.addEvent(event(linked?.id ?? null, { actor: "customer", snippet: linked && linked.classification !== "standard" ? null : "STOP", excluded_reason: linked ? null : "stop" }));
    return { result: "suppressed", case_id: linked?.id };
  }

  const actor = ev.source === "gmail" && /no-?reply|donotreply|system@|notifications?@/i.test(ev.from ?? ev.email ?? "") ? "partner_system" : "customer";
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
      if (worst !== "standard") { await store.patchCase(linked.id, patch); await restrict(store, linked, worst); return { result: "appended", case_id: linked.id }; }
      patch.evidence_refs = union(linked.evidence_refs, refs);
      patch.milestones = union(linked.milestones, ["customer_replied"]);
      const sharper = tierRank(need.tier) < tierRank(linked.tier);
      const tier = sharper ? need.tier : linked.tier;
      if (sharper || (VAGUE.includes(linked.intent) && !VAGUE.includes(need.intent))) {
        Object.assign(patch, { tier, intent: need.intent, reason: need.reason, queue: VAGUE.includes(linked.intent) ? need.queue : linked.queue });
        if (!linked.first_human_response_at) {
          const d = deadlines(hours, tier, at);
          Object.assign(patch, { first_response_due_at: minIso(linked.first_response_due_at, iso(d.first)), supervisor_due_at: minIso(linked.supervisor_due_at, iso(d.supervisor)), management_due_at: minIso(linked.management_due_at, iso(d.management)) });
        }
      }
      if (need.departureAt) patch.departure_at = iso(need.departureAt);
      if (need.callbackAt) patch.next_action_due_at = iso(need.callbackAt);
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
    owner_id: restricted ? null : ev.owner_id ?? (linked && need.queue === linked.queue ? linked.owner_id : similar?.owner_id) ?? null,
    display_name: restricted ? RESTRICTED_NAME : redact(ev.name || "Unknown", 60) || "Unknown", reason: restricted ? RESTRICTED_REASON : need.reason,
    intent: restricted ? "restricted" : need.intent, tier, state: "new", sales_suppressed: key ? await store.isStopped(key) : false,
    ambiguous: !restricted && !!similar, ambiguity_note: !restricted && similar ? `Possible duplicate of ${similar.reference} — same contact, not verified` : null,
    received_at: ev.at, last_inbound_at: ev.at, first_response_due_at: iso(d.first), supervisor_due_at: iso(d.supervisor), management_due_at: iso(d.management),
    first_human_response_at: null, next_action: restricted ? "review" : channel === "whatsapp" ? "open_chat" : phone ? "call" : "reply_email",
    next_action_due_at: !restricted && need.callbackAt ? iso(need.callbackAt) : null, promised_at: null, escalation_level: 0,
    out_of_hours: d.outOfHours, coverage_gap: tier === "critical" && d.outOfHours, departure_at: !restricted && need.departureAt ? iso(need.departureAt) : null,
    milestones: [], evidence_refs: restricted ? [] : refs, summary: restricted ? null : ruleSummary(need.reason, channel, text), summary_source: restricted ? null : "rules",
    summary_event_count: 1, hello_channel_id: Number.isInteger(wa) && wa > 0 ? wa : null, thread_keys: ev.thread ? [ev.thread] : [],
    phone_tail: phone.length >= 4 ? phone.slice(-4) : null, has_phone: phone.length >= 10, has_email: !!ev.email, source_key: ev.scope ?? null,
  }, { key, phone: ev.phone, email: ev.email, refs, event_key: ev.source+":"+ev.id });
  if (restricted) await store.restrictLinked(c.id, inherited as "claims" | "quarantine");
  await store.addEvent(event(c.id, { actor, snippet: restricted ? null : redact(text), meta: { ...(ev.mailbox ? { mailbox: ev.mailbox } : {}), first: true } }));
  if (c.coverage_gap) {
    // Out-of-hours critical work is shown and flagged at once; nobody is promised a response by staff who are not on duty.
    const to = restricted ? await store.claimsStaff() : await store.managers();
    const fallback = restricted && !to.length ? await store.managers() : to;
    for (const r of new Set(fallback)) await store.addAlert({ case_id: restricted && !to.length ? null : c.id, recipient_id: r, audience: "management", kind: "coverage_gap",
      body: restricted ? "Restricted queue: critical item arrived outside staffed hours" : `${c.reference} · Critical item arrived outside staffed hours — no cover on duty`, dedupe_key: `gap:${c.id}` });
  }
  return { result: "created", case_id: c.id };
}

// Reminders and escalations. Safe to run repeatedly: every alert has a stable key, so each fires once per person.
export async function tick(store: Store, _hours: Hours, now: Date): Promise<{ alerts: number }> {
  const managers = await store.managers(), claims = await store.claimsStaff(), t = now.getTime();
  let alerts = 0;
  const send = async (c: WorkCase, audience: Alert["audience"], kind: string, label: string, key: string) => {
    let to: string[];
    if (c.classification !== "standard") to = claims; // never anyone else
    else if (audience === "owner") to = c.owner_id ? [c.owner_id] : managers;
    else if (audience === "supervisor") { const s = c.owner_id ? await store.supervisorOf(c.owner_id) : null; to = s ? [s] : managers; }
    else to = managers;
    for (const r of new Set(to)) if (await store.addAlert({ case_id: c.id, recipient_id: r, audience, kind, dedupe_key: key,
      body: c.classification === "standard" ? `${c.reference} · ${label}` : "Restricted case needs attention" })) alerts++;
  };
  const cases = await store.openCases(), byId = new Map(cases.map((c) => [c.id, c]));
  const past = (s: string | null, plusMin = 0) => !!s && t >= new Date(s).getTime() + plusMin * 60000;
  for (const c of cases) {
    let level = c.escalation_level;
    if (!c.first_human_response_at && !c.promised_at) {
      const steps: [string | null, Alert["audience"], number, string][] = [[c.first_response_due_at, "owner", 1, "First response is due"],
        // Email: a reply sent directly, outside the group, is invisible here. That is unknown coverage, never a confirmed missed response.
        [c.supervisor_due_at, "supervisor", 2, c.origin === "email" ? "No reply seen in the group feed — coverage unknown, please check" : "No first response yet"],
        [c.management_due_at, "management", 3, c.origin === "email" ? "Still no reply seen in the group feed — coverage unknown" : "Still no first response"]];
      for (const [due, audience, lvl, label] of steps) if (past(due)) { await send(c, audience, "first_response", label, `fr:${c.id}:${lvl}`); level = Math.max(level, lvl); }
    } else if (c.next_action_due_at && !c.promised_at) {
      if (past(c.next_action_due_at)) await send(c, "owner", "next_action", "Next action is overdue", `na:${c.id}:${c.next_action_due_at}:1`);
      if (past(c.next_action_due_at, 30)) { await send(c, "supervisor", "next_action", "Next action overdue by 30 minutes", `na:${c.id}:${c.next_action_due_at}:2`); level = Math.max(level, 2); }
    }
    if (level > c.escalation_level) { await store.patchCase(c.id, { escalation_level: level }); c.escalation_level = level; }
  }
  for (const m of await store.pendingCommitments()) {
    const c = byId.get(m.case_id);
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

// Compares what the source says it has with what was captured. Unknown stays unknown: a failed read is never reported as zero.
export function reconcile(provider: { id: string; at: string }[] | null, captured: Map<string, string>, excluded: Set<string>) {
  if (!provider) return { known: false as const, seen: null, captured: null, duplicates: null, excluded: null, missing: [] as string[], max_delay_seconds: null };
  const ids = provider.map((p) => p.id), unique = new Set(ids);
  const missing = [...unique].filter((id) => !captured.has(id) && !excluded.has(id));
  const delays = provider.filter((p) => captured.has(p.id)).map((p) => (new Date(captured.get(p.id)!).getTime() - new Date(p.at).getTime()) / 1000);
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
export function feedHealth(s: SourceRow, now: Date, staleSeconds = 180): "not_connected" | "off" | "never_synced" | "gap" | "stale" | "ok" {
  if (!s.connected) return "not_connected";
  if (!s.enabled) return "off";
  if (!s.last_good_sync_at) return "never_synced";
  if (s.gap_from) return "gap";
  return now.getTime() - new Date(s.last_good_sync_at).getTime() > staleSeconds * 1000 ? "stale" : "ok";
}
