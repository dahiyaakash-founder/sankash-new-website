// Fixture tests with a test clock. Invented people and messages only; no network, database or provider.
import { describe, it, expect, beforeEach } from "vitest";
import { MemoryStore } from "./work/memory-store";
import { ingest, tick, reconcile, replayMissing, feedHealth, isHumanResponse, type Incoming } from "../../supabase/functions/_shared/work/engine";
import { DEFAULT_HOURS as H, addWorkingMinutes, deadlines, formatIST, isWorking, parseDueTime } from "../../supabase/functions/_shared/work/sla";
import { classifyNeed, claimsSignal, mailNoise, redact } from "../../supabase/functions/_shared/work/classify";
import { buildAiInput, refreshSummary } from "../../supabase/functions/_shared/work/ai";
import { websiteEvents, helloEvents } from "../../supabase/functions/_shared/work/feeds";

const T0 = Date.parse("2026-12-23T04:30:00Z"); // Wednesday 10:00 IST
const at = (min: number) => new Date(T0 + min * 60000);
const iso = (min: number) => at(min).toISOString();
let s: MemoryStore;
const put = (ev: Partial<Incoming> & { id: string }, min = 0) => ingest(s, H, { source: "whatsapp", kind: "message", at: iso(min), ...ev } as Incoming, at(min));
const wa = (id: string, text: string, min = 0, x: Partial<Incoming> = {}) => put({ id, text, thread: "wa:501", phone: "919812300011", name: "Meera Pillai", ...x }, min);
beforeEach(() => { s = new MemoryStore(); s.supervisors.set("owner-1", "sup-1"); });

describe("working hours and response times", () => {
  it("counts only working minutes, in India time", () => {
    expect(isWorking(H, at(0))).toBe(true);
    expect(formatIST(addWorkingMinutes(H, new Date("2026-12-23T12:55:00Z"), 15))).toBe("24 Dec, 9:40 am IST"); // 18:25 + 15 working minutes
    expect(formatIST(addWorkingMinutes(H, new Date("2026-12-26T12:55:00Z"), 15))).toBe("28 Dec, 9:40 am IST"); // Saturday evening skips Sunday
  });
  it("uses the proposed first response, supervisor and management minutes for each tier", () => {
    const m = (tier: Parameters<typeof deadlines>[1]) => { const d = deadlines(H, tier, at(0)); return [d.first, d.supervisor, d.management].map((x) => (x.getTime() - T0) / 60000); };
    expect(m("critical")).toEqual([5, 15, 30]); expect(m("urgent")).toEqual([10, 20, 30]); expect(m("callback")).toEqual([10, 30, 60]);
    expect(m("regular")).toEqual([15, 30, 60]); expect(m("support")).toEqual([30, 60, 120]);
    expect(m("info")).toEqual([60, 120, 510]); // management = end of the working day, 18:30 IST
  });
  it("reads exact promised times and ignores vague ones", () => {
    expect(formatIST(parseDueTime("I'll call you at 4 pm", at(0))!)).toBe("23 Dec, 4:00 pm IST");
    expect(formatIST(parseDueTime("by 5:30pm tomorrow", at(0))!)).toBe("24 Dec, 5:30 pm IST");
    expect(parseDueTime("will call in 30 minutes", at(0))!.getTime()).toBe(T0 + 30 * 60000);
    expect(parseDueTime("will call soon", at(0))).toBeNull();
  });
});

describe("priority and classification", () => {
  it("puts paid-but-unissued and near departures ahead of ordinary work, and greetings last", () => {
    expect(classifyNeed("Payment done yesterday but policy not received", at(0))).toMatchObject({ tier: "critical", intent: "paid_unissued" });
    expect(classifyNeed("We are flying tomorrow, need travel insurance", at(0))).toMatchObject({ tier: "urgent", reason: "Departure within 24 hours" });
    expect(classifyNeed("Name correction needed on policy, wrong spelling", at(0)).tier).toBe("urgent");
    expect(classifyNeed("please send quote for Dubai", at(0)).tier).toBe("callback");
    expect(classifyNeed("commission payout pending", at(0))).toMatchObject({ tier: "support", queue: "support" });
    expect(classifyNeed("Hi", at(0))).toMatchObject({ tier: "info", intent: "greeting" });
    expect(classifyNeed("", at(0), "traveler_emi_enquiry")).toMatchObject({ tier: "callback", queue: "sales" });
  });
  it("removes contact details, identifiers and credentials before anything is kept", () => {
    const out = redact("Call 98123 00011 or a.b@mail.com, OTP is 445566, passport K1234567 https://x.y/z?token=1");
    expect(out).not.toMatch(/98123|mail\.com|445566|K1234567|token=1/);
  });
  it("keeps real partner system requests and drops automatic noise", () => {
    expect(mailNoise({ from: "noreply@partner.example", subject: "Policy cancellation request BKG-778812" })).toBeNull();
    expect(mailNoise({ from: "a@b.example", subject: "Automatic reply: away" })).toBe("auto_response");
    expect(mailNoise({ from: "MAILER-DAEMON@mx.example", subject: "Undeliverable" })).toBe("bounce");
    expect(mailNoise({ from: "support+unsubscribe@googlegroups.com", subject: "x" })).toBe("list_admin");
  });
});

describe("one case per need", () => {
  it("turns a bare Hi into a call-back on the same case when the customer asks for one", async () => {
    expect((await wa("m1", "Hi")).result).toBe("created");
    expect(s.cases[0]).toMatchObject({ tier: "info", next_action: "open_chat", state: "new" });
    expect((await wa("m2", "Please call me at 5 pm", 3)).result).toBe("appended");
    expect(s.cases).toHaveLength(1);
    expect(s.cases[0]).toMatchObject({ tier: "callback", reason: "Asked for a call back" });
    expect(formatIST(s.cases[0].next_action_due_at!)).toBe("23 Dec, 5:00 pm IST");
    expect(s.cases[0].first_human_response_at).toBeNull();
  });
  it("traces a website enquiry through the brief, acknowledgement and a late genuine reply as one case", async () => {
    const rows = websiteEvents({ lead_id: "lead-1", created_at: iso(0), source_type: "contact_form", owner_id: "owner-1", name: "Rohan Bhatia", phone: "9812300022", email: null,
      origin_hint: "agent_qr", reference: "SK-0123456789AB", opted_in: true, accepted_at: iso(2), brief_at: iso(1), reply_at: null, wa_ticket: 900, phase: "waiting" });
    for (const ev of rows) await ingest(s, H, ev, at(2));
    const c = s.cases[0];
    expect(s.cases).toHaveLength(1);
    expect(c).toMatchObject({ owner_id: "owner-1", website_handoff: true, origin: "website", origin_hint: "agent_qr", hello_channel_id: 900 });
    expect(c.milestones).toEqual(["brief_verified", "ack_accepted"]);
    // A verified brief and provider acceptance are staff-only work and a receipt: not delivery, not a reply, not human contact.
    expect(c.first_human_response_at).toBeNull();
    expect(c.milestones).not.toContain("delivered");
    expect((await s.caseEvents(c.id)).some(isHumanResponse)).toBe(false);
    await put({ source: "website", id: "lead:lead-1:delivered", kind: "delivered", lead_id: "lead-1" }, 3);
    expect(s.cases[0].first_human_response_at).toBeNull();
    // Genuine inbound reply on the same verified WhatsApp ticket, 75 minutes after acceptance, delivered twice by the provider.
    const reply = helloEvents({ id: "r1", ticket: 900, at: iso(77), direction: "in", phone: "919812300022", text: "Yes please share options" });
    expect((await ingest(s, H, reply, at(77))).result).toBe("appended");
    expect((await ingest(s, H, reply, at(78))).result).toBe("duplicate");
    expect(s.cases).toHaveLength(1);
    expect(s.cases[0].channels).toEqual(["website", "whatsapp"]);
    expect(s.cases[0].owner_id).toBe("owner-1");
    const replies = s.events.filter((e) => e.actor === "customer" && e.source === "whatsapp");
    expect(replies).toHaveLength(1);
    expect(replies[0].meta.reply_after_minutes).toBe(75);
    expect(s.cases[0].milestones.filter((m) => m === "customer_replied")).toHaveLength(1);
    expect(s.cases[0].first_human_response_at).toBeNull();
  });
  it("needs no WhatsApp reply or opt-in for a website enquiry, including email-only", async () => {
    const rows = websiteEvents({ lead_id: "lead-2", created_at: iso(0), source_type: "support_request", owner_id: "owner-1", name: "Farah Khan", phone: null, email: "farah@example.com",
      origin_hint: null, reference: "SK-0123456789AC", opted_in: false, accepted_at: null, brief_at: iso(1), reply_at: null, wa_ticket: null, phase: "staff_only" });
    expect(rows.map((r) => r.kind)).toEqual(["enquiry", "brief_verified"]); // failed or absent consent: no acknowledgement step at all
    for (const ev of rows) await ingest(s, H, ev, at(1));
    expect(s.cases[0]).toMatchObject({ next_action: "reply_email", has_phone: false, has_email: true, channels: ["website"], tier: "support" });
  });
  it("links two channels only on verified evidence, flags same-contact guesses, and separates distinct needs", async () => {
    await put({ id: "w1", thread: "wa:777", phone: "919812300033", name: "Skyline Travels", text: "Please issue policy for two adults, REQ-445566", verified_refs: ["REQ-445566"] });
    expect((await put({ source: "gmail", id: "mid:a1", mailbox: "insurance@sankash.in", to: ["insurance@sankash.in"], email: "ops@agent.example", name: "Skyline Travels",
      subject: "Passports for REQ-445566", text: "Copies shared with your team" }, 5)).result).toBe("appended");
    expect(s.cases).toHaveLength(1);
    expect(s.cases[0].channels).toEqual(["whatsapp", "email"]);
    // Same phone, new thread, no reference: not proof. A separate, flagged case with the same owner.
    await s.patchCase(s.cases[0].id, { owner_id: "owner-1" });
    await put({ id: "w2", thread: "wa:778", phone: "919812300033", name: "Skyline", text: "Hi" }, 6);
    expect(s.cases).toHaveLength(2);
    expect(s.cases[1]).toMatchObject({ ambiguous: true, owner_id: "owner-1" });
    expect(s.cases[1].ambiguity_note).toContain(s.cases[0].reference);
    // Same agent, same thread, a different need: its own case, not flagged.
    await put({ id: "w3", thread: "wa:777", phone: "919812300033", text: "Also my commission payout for November is pending" }, 7);
    expect(s.cases).toHaveLength(3);
    expect(s.cases[2]).toMatchObject({ queue: "support", ambiguous: false, intent: "commission" });
  });
});

describe("STOP, tests and automatic messages", () => {
  it("honours STOP: closes sales work, opens nothing new, and stays silent afterwards", async () => {
    await wa("m1", "Need EMI for Bali package");
    expect(s.cases[0].queue).toBe("sales");
    expect((await wa("m2", "STOP", 2)).result).toBe("suppressed");
    expect(s.cases).toHaveLength(1);
    expect(s.cases[0]).toMatchObject({ state: "suppressed", sales_suppressed: true });
    expect((await tick(s, H, at(600))).alerts).toBe(0);
    await put({ id: "m3", thread: "wa:502", phone: "919812300011", text: "My portal login is not working" }, 10);
    expect(s.cases[1]).toMatchObject({ queue: "support", sales_suppressed: true });
  });
  it("leaves out internal tests and never treats an automatic message as a human response", async () => {
    expect((await wa("t1", "INTERNAL TEST ONLY please ignore")).result).toBe("excluded");
    await wa("m1", "Need insurance for Thailand");
    await ingest(s, H, helloEvents({ id: "a1", ticket: 501, at: iso(1), direction: "out", automated: true, text: "Thanks, we will get back" }), at(1));
    expect(s.cases[0].first_human_response_at).toBeNull();
    await ingest(s, H, helloEvents({ id: "a2", ticket: 501, at: iso(4), direction: "out", text: "Hello Meera, sharing two options now" }), at(4));
    expect(s.cases[0].first_human_response_at).toBe(iso(4));
    expect(s.cases[0].state).toBe("in_progress");
  });
});

describe("reminders and escalation with a test clock", () => {
  it("escalates a missing first response once per level, even when run repeatedly", async () => {
    await wa("m1", "Need insurance for Thailand", 0, { owner_id: "owner-1" });
    expect((await tick(s, H, at(14))).alerts).toBe(0);
    expect((await tick(s, H, at(15))).alerts).toBe(1);
    expect((await tick(s, H, at(16))).alerts).toBe(0);
    expect((await tick(s, H, at(31))).alerts).toBe(1);
    expect((await tick(s, H, at(61))).alerts).toBe(1);
    expect((await tick(s, H, at(300))).alerts).toBe(0);
    expect(s.alerts.map((a) => [a.audience, a.recipient_id])).toEqual([["owner", "owner-1"], ["supervisor", "sup-1"], ["management", "admin-1"]]);
    expect(s.cases[0].escalation_level).toBe(3);
    expect(s.cases[0].state).toBe("new"); // escalation never closes anything
  });
  it("reminds 15 minutes before a promise, checks at the due time, flags a miss at +10 and escalates at +30", async () => {
    await wa("m1", "Need insurance for Thailand", 0, { owner_id: "owner-1" });
    await ingest(s, H, helloEvents({ id: "s1", ticket: 501, at: iso(5), direction: "out", text: "Sure, I will call you at 12 pm\n> On Tue you wrote: call me at 11 am" }), at(5));
    expect(s.commitments).toHaveLength(1);
    expect(formatIST(s.commitments[0].due_at)).toBe("23 Dec, 12:00 pm IST"); // the quoted 11 am is not a new promise
    expect((await tick(s, H, at(100))).alerts).toBe(0);
    expect((await tick(s, H, at(105))).alerts).toBe(1); // 11:45
    expect((await tick(s, H, at(121))).alerts).toBe(0); // due passed, checked, not yet a miss
    expect(s.commitments[0].verified_at).not.toBeNull();
    expect((await tick(s, H, at(130))).alerts).toBe(1);
    expect(s.commitments[0].state).toBe("missed");
    expect((await tick(s, H, at(150))).alerts).toBe(1);
    expect((await tick(s, H, at(400))).alerts).toBe(0);
    expect(s.alerts.map((a) => a.kind)).toEqual(["commitment_reminder", "commitment_missed", "commitment_escalated"]);
    expect(s.alerts[2].recipient_id).toBe("sup-1");
  });
  it("reminds immediately when the promise is sooner than 15 minutes, and stops once it is kept", async () => {
    await wa("m1", "Need insurance for Thailand", 0, { owner_id: "owner-1" });
    await ingest(s, H, helloEvents({ id: "s1", ticket: 501, at: iso(5), direction: "out", text: "Calling you in 10 minutes" }), at(5));
    expect((await tick(s, H, at(5))).alerts).toBe(1);
    s.outcome(s.cases[0].id, "no_answer", iso(14)); // an attempt is not contact
    s.outcome(s.cases[0].id, "connected", iso(16));
    expect((await tick(s, H, at(40))).alerts).toBe(0);
    expect(s.commitments[0].state).toBe("fulfilled");
  });
  it("shows an out-of-hours critical item at once and flags that nobody is on duty", async () => {
    const night = "2026-12-23T16:30:00Z"; // 22:00 IST
    await ingest(s, H, { source: "whatsapp", id: "n1", kind: "message", at: night, thread: "wa:600", phone: "919812300044", text: "Amount debited but policy not issued, flight in morning" }, new Date(night));
    expect(s.cases[0]).toMatchObject({ tier: "critical", out_of_hours: true, coverage_gap: true });
    expect(formatIST(s.cases[0].first_response_due_at!)).toBe("24 Dec, 9:35 am IST"); // no promise on behalf of staff who are not there
    expect(s.alerts).toHaveLength(1);
    expect(s.alerts[0]).toMatchObject({ kind: "coverage_gap", recipient_id: "admin-1" });
  });
});

describe("claims protection", () => {
  const mail = (id: string, mailbox: string, x: Partial<Incoming> = {}) => put({ source: "gmail", id, mailbox, to: [mailbox], thread: "gm:root-1", email: "kavya@example.com", name: "Kavya Rao",
    subject: "Need help with my policy", text: "Please check my trip details", ...x });
  const hidden = () => { const c = s.cases[0];
    expect(c).toMatchObject({ classification: "claims", queue: "claims", owner_id: null, display_name: "Restricted case", summary: null, intent: "restricted" });
    expect(s.events.filter((e) => e.case_id === c.id).every((e) => e.snippet === null)).toBe(true);
    expect(buildAiInput(c, s.events)).toBeNull(); };
  it("restricts a case when the claims copy arrives second, wiping what was already stored", async () => {
    await mail("mid:c1", "support@sankash.in", { owner_id: "owner-1" });
    await tick(s, H, at(40));
    expect(s.cases[0].classification).toBe("standard");
    expect(s.alerts.length).toBeGreaterThan(0);
    expect((await mail("mid:c1", "insuranceclaims@sankash.in")).result).toBe("duplicate"); // same message, claims list copy
    hidden();
    expect(s.cases).toHaveLength(1);
    expect(s.alerts).toHaveLength(0);
  });
  it("restricts from the start when the claims copy arrives first, and the later copy cannot loosen it", async () => {
    await mail("mid:c2", "insuranceclaims@sankash.in");
    expect((await mail("mid:c2", "support@sankash.in", { owner_id: "owner-1" })).result).toBe("duplicate");
    hidden();
  });
  it("restricts an ordinary thread the moment a later reply mentions a claim, and quarantines loose wording", async () => {
    await mail("mid:c3", "support@sankash.in", { owner_id: "owner-1" });
    await mail("mid:c4", "support@sankash.in", { text: "Attaching the claim form and discharge summary" });
    hidden();
    s = new MemoryStore();
    await mail("mid:c5", "support@sankash.in", { text: "My father was unwell, is medical covered?" });
    expect(s.cases[0]).toMatchObject({ classification: "quarantine", display_name: "Restricted case" });
    expect(claimsSignal({ text: "Send me a quote for Bali" })).toBeNull();
  });
  it("alerts nobody outside authorised claims staff, and gives managers no content", async () => {
    await mail("mid:c6", "insuranceclaims@sankash.in", { text: "Hospitalised in Phuket, need medical assistance" });
    expect(s.cases[0].tier).toBe("critical");
    await tick(s, H, at(500));
    expect(s.alerts).toHaveLength(0);
    s.claims = ["claims-1"];
    await tick(s, H, at(501));
    expect(s.alerts.every((a) => a.recipient_id === "claims-1" && a.body === "Restricted case needs attention")).toBe(true);
    expect(JSON.stringify(s.alerts)).not.toMatch(/Kavya|Phuket|Hospital/);
  });
});

describe("summaries", () => {
  const good = { summary: "Wants cover for Thailand, two adults.", intent: "insurance_quote", urgency: "callback", complaint: false, recommended_action: "Call with two options", ambiguous: false, commitments: [] };
  it("uses the model result once, then skips unchanged cases and never overwrites a staff correction", async () => {
    await wa("m1", "Need insurance for Thailand, my number is 9812300011");
    let calls = 0; const model = async (input: unknown) => { calls++; expect(JSON.stringify(input)).not.toMatch(/9812300011|Meera/); return good; };
    await s.patchCase(s.cases[0].id, { summary_event_count: 0 });
    expect(await refreshSummary(s, s.cases[0], model, at(1))).toBe("ai");
    expect(s.cases[0]).toMatchObject({ summary_source: "ai", tier: "callback" });
    expect(await refreshSummary(s, s.cases[0], model, at(2))).toBe("skipped");
    expect(calls).toBe(1);
    await wa("m2", "Actually for three adults", 3);
    await s.patchCase(s.cases[0].id, { summary_source: "staff", summary: "Corrected by staff" });
    expect(await refreshSummary(s, s.cases[0], model, at(4))).toBe("skipped");
    expect(s.cases[0].summary).toBe("Corrected by staff");
  });
  it("falls back to rules when the model fails or returns something unusable", async () => {
    await wa("m1", "Need insurance for Thailand");
    await s.patchCase(s.cases[0].id, { summary_event_count: 0 });
    expect(await refreshSummary(s, s.cases[0], async () => { throw new Error("down"); }, at(1))).toBe("rules");
    await wa("m2", "For three adults", 2);
    expect(await refreshSummary(s, s.cases[0], async () => ({ summary: "", urgency: "now!!" }), at(3))).toBe("rules");
    expect(s.cases[0].summary).toContain("Travel insurance request");
    expect(s.cases[0].tier).toBe("regular");
  });
});

describe("source checks", () => {
  it("reports unknown, not zero, when a source cannot be read", () => {
    expect(reconcile(null, new Map(), new Set())).toMatchObject({ known: false, seen: null, captured: null });
  });
  it("finds duplicates, exclusions, unexplained misses and delay, then recovers a miss exactly once", async () => {
    await wa("m1", "Need insurance for Thailand");
    const provider = [{ id: "m1", at: iso(0) }, { id: "m1", at: iso(0) }, { id: "x9", at: iso(1) }, { id: "gap1", at: iso(2) }];
    const r = reconcile(provider, new Map([["m1", iso(1)]]), new Set(["x9"]));
    expect(r).toMatchObject({ known: true, seen: 3, captured: 1, duplicates: 1, excluded: 1, missing: ["gap1"], max_delay_seconds: 60 });
    const missed: Incoming = { source: "whatsapp", id: "gap1", kind: "message", at: iso(2), thread: "wa:650", phone: "919812300055", text: "Need quote for Dubai" };
    expect(await replayMissing(s, H, [missed], at(9))).toEqual({ attempted: 1, recovered: 1 });
    expect(await replayMissing(s, H, [missed], at(10))).toEqual({ attempted: 1, recovered: 0 });
    expect(s.cases).toHaveLength(2);
  });
  it("names a feed not connected, off, stale or in a gap instead of healthy", () => {
    const base = { enabled: true, connected: true, last_good_sync_at: iso(0), gap_from: null, last_error: null };
    expect(feedHealth({ ...base, connected: false }, at(1))).toBe("not_connected");
    expect(feedHealth({ ...base, enabled: false }, at(1))).toBe("off");
    expect(feedHealth(base, at(1))).toBe("ok");
    expect(feedHealth(base, at(10))).toBe("stale");
    expect(feedHealth({ ...base, gap_from: iso(-60) }, at(1))).toBe("gap");
  });
});

describe("untrusted hints and distinct requests", () => {
  it("does not give identity, consent, ownership or linkage authority to QR hints or a reference in message text", async () => {
    await put({ source:"gmail",id:"mid:u1",mailbox:"insurance@sankash.in",to:["insurance@sankash.in"],email:"person@example.com",text:"Need policy for REQ-112233",origin_hint:"agent_qr" });
    expect(s.cases[0].evidence_refs).toEqual([]);
    await wa("u2","Update on REQ-112233",1,{thread:"wa:999",origin_hint:"agent_quote"});
    expect(s.cases).toHaveLength(2); // no checked evidence: not a verified match
    expect(s.cases.every(c=>c.owner_id===null && c.first_human_response_at===null && !c.milestones.includes("ack_accepted"))).toBe(true);
  });
  it("keeps different request references separate, even for the same agent and channel",async()=>{
    await wa("a1","Issue policy REQ-112233 for two adults",0,{verified_refs:["REQ-112233"],owner_id:"owner-1"});
    await wa("a2","Issue policy REQ-998877 for another family",5,{verified_refs:["REQ-998877"]});
    expect(s.cases).toHaveLength(2);
    expect(s.cases.map(c=>c.evidence_refs)).toEqual([["REQ-112233"],["REQ-998877"]]);
    expect(s.cases[1].ambiguous).toBe(false);
  });
  it("restricts a late claims merge on a checked reference across different channels",async()=>{
    await wa("a1","Issue policy REQ-112233 for two adults",0,{verified_refs:["REQ-112233"],owner_id:"owner-1"});
    await put({source:"gmail",id:"mid:c-late",mailbox:"support@sankash.in",to:["support@sankash.in"],email:"person@example.com",thread:"gm:late",subject:"Claim form for REQ-112233",text:"Please register my claim"},10);
    expect(s.cases).toHaveLength(1);
    expect(s.cases[0]).toMatchObject({classification:"claims",owner_id:null,summary:null,display_name:"Restricted case"});
    expect(s.events.every(e=>e.snippet===null)).toBe(true);
  });
});

describe("commitment evidence",()=>{
 it("does not mark a promised call as kept just because staff later sent an acknowledgement",async()=>{
   await wa("m1","Need insurance",0,{owner_id:"owner-1"});
   await put({id:"s1",kind:"staff_message",thread:"wa:501",text:"I will call you in 20 minutes"},5);
   await put({id:"s2",kind:"staff_message",thread:"wa:501",text:"Thanks, checking this for you"},20);
   await tick(s,H,at(55));
   expect(s.commitments[0].state).toBe("missed");
   expect(s.alerts.some(a=>a.kind==="commitment_escalated")).toBe(true);
   expect(s.cases[0].state).toBe("in_progress");
 });
});
