// The four-source rule. Invented data only; no network, database or provider.
import { describe, it, expect } from "vitest";
import { MemoryStore } from "./work/memory-store";
import { ingest, tick, type Incoming } from "../../supabase/functions/_shared/work/engine";
import { DEFAULT_HOURS as H } from "../../supabase/functions/_shared/work/sla";
import { SOURCES, WHATSAPP, caseInScope, fixedSource, gate, groupKey, whatsappBinding } from "../../supabase/functions/_shared/work/scope";
import { helloAllowed, helloSession, helloTime, readHello } from "../../supabase/functions/_shared/work/hello";
import { provider, row, said } from "./work/hello-fixture";

const now = new Date("2026-12-23T04:30:00Z"), iso = (min: number) => new Date(now.getTime() + min * 60000).toISOString();
const ticket = (x: Record<string, unknown> = {}) => ({ id: 601, origin: "whatsapp", whatsapp_number: "919289306006", inbox_ids: [{ inbox_id: 8102, origin: "whatsapp" }], ...x });

describe("two fixed readers", () => {
  it("lists only WhatsApp inbox 8102 on the SanKash number and the three groups", () => {
    expect(SOURCES.map((s) => [s.key, s.identity])).toEqual([["whatsapp_8102", "919289306006"], ["gmail_stream", null]]);
    expect(WHATSAPP).toMatchObject({ inbox: 8102, number: "919289306006" });
    for (const a of ["priya.staff@sankash.in", "ceo@sankash.in", "team@sankash.in", "someone@gmail.com", "insurance@sankash.in.evil.example", ""]) expect(groupKey(a)).toBeNull();
  });
  it("refuses a source row that is not one of the four, or whose number or address was changed", () => {
    expect(fixedSource("whatsapp_8102", "whatsapp", "919289306006")).toBeTruthy();
    expect(fixedSource("gmail_stream", "gmail", null)).toBeTruthy();
    for (const [k, kind, id] of [["website", "website", null], ["whatsapp_8102", "whatsapp", "919999999999"], ["whatsapp_8102", "whatsapp", null], ["gmail_support", "gmail", "priya.staff@sankash.in"],
      ["gmail_ceo", "gmail", "ceo@sankash.in"], ["whatsapp_other", "whatsapp", "919289306006"], ["gmail_insurance", "whatsapp", "insurance@sankash.in"]] as const)
      expect(fixedSource(k, kind, id)).toBeNull();
  });
  it("accepts only events a reader verified, whatever else an event claims about itself", () => {
    const ev = (x: Partial<Incoming>) => gate({ source: "whatsapp", kind: "message", ...x } as Incoming);
    expect(ev({ scope: "whatsapp_8102" })).toBeNull();
    expect(ev({})).toBe("binding_unverified");
    expect(ev({ scope: "whatsapp_other" })).toBe("binding_unverified");
    expect(ev({ source: "gmail", mailbox: "support@sankash.in", scope: "gmail_support" })).toBeNull();
    expect(ev({ source: "gmail", mailbox: "priya.staff@sankash.in", scope: "gmail_support" })).toBe("origin_unverified");
    expect(ev({ source: "gmail", mailbox: "support@sankash.in" })).toBe("origin_unverified");
    expect(ev({ source: "gmail", mailbox: "support@sankash.in", scope: "gmail_claims" })).toBe("origin_unverified");
    expect(ev({ source: "website", scope: "whatsapp_8102" })).toBe("out_of_scope_source");
    expect(gate({ source: "sms", kind: "message", scope: "whatsapp_8102" })).toBe("out_of_scope_source");
  });
});

describe("WhatsApp number binding", () => {
  it("accepts only inbox 8102 on 919289306006 and rejects other, missing or contradictory bindings", () => {
    const inbox = (inbox_id: unknown, origin = "whatsapp") => ({ inbox_id, origin });
    expect(whatsappBinding(ticket())).toBe("ok");
    expect(whatsappBinding(ticket({ whatsapp_number: "+91 92893 06006" }))).toBe("ok");
    expect(whatsappBinding(ticket({ whatsapp_number: "919999999999" }))).toBe("other_number");
    expect(whatsappBinding(ticket({ inbox_ids: [inbox(65737)] }))).toBe("binding_conflict"); // our number claimed by another inbox
    expect(whatsappBinding(ticket({ inbox_ids: [inbox(65737)], whatsapp_number: "919999999999" }))).toBe("other_inbox");
    expect(whatsappBinding(ticket({ origin: "chat" }))).toBe("other_channel");
    expect(whatsappBinding(ticket({ inbox_ids: [inbox(8102, "email")] }))).toBe("other_channel");
    expect(whatsappBinding(ticket({ whatsapp_number: undefined }))).toBe("binding_unidentified");
    expect(whatsappBinding(ticket({ inbox_ids: [], inbox_id: 8102 }))).toBe("binding_unidentified");
    expect(whatsappBinding(ticket({ inbox_ids: [inbox(8102), inbox(9000)] }))).toBe("binding_conflict");
    expect(whatsappBinding(ticket({ integrated_number: "919999999999" }))).toBe("binding_conflict");
    expect(whatsappBinding({})).toBe("other_channel");
  });
  it("can only make the three fixed read requests, with no saved filter, inbox, date, send or assignment", () => {
    const list = "https://api.phone91.com/v3/pubnub-channels/?type=open&cc_inboxes=65514&page_size=50&start_from=0", history = "https://api.phone91.com/v3/get-history/";
    expect(helloAllowed("GET", list)).toBe(true); expect(helloAllowed("GET", "https://api.phone91.com/v3/pubnub-channels/601")).toBe(true);
    expect(helloAllowed("POST", history, JSON.stringify({ channel: "ch", origin: "whatsapp", start_from: 1, page_size: 30 }))).toBe(true);
    for (const x of ["&filter_id=1", "&inbox_id=8102", "&from=2026-01-01", "&queue=919000000001"]) expect(helloAllowed("GET", list + x)).toBe(false);
    expect(helloAllowed("GET", list.replace("65514", "65737"))).toBe(false); expect(helloAllowed("PUT", "https://api.phone91.com/v3/pubnub-channels/601", "{}")).toBe(false);
    expect(helloAllowed("POST", "https://api.phone91.com/v2/send/", "{}")).toBe(false); expect(helloAllowed("POST", history, JSON.stringify({ channel: "ch", origin: "chat", start_from: 1, page_size: 30 }))).toBe(false);
  });
  it("reads 13- and 17-digit times and refuses anything else", () => {
    expect(helloTime(1766464200000)).toBe(1766464200000); expect(helloTime("17664642000001234")).toBe(1766464200000);
    for (const v of [1766464200, "2026-12-23 04:30", null, "", "abc"]) expect(helloTime(v)).toBeNull();
  });
  it("reads genuine direct replies including Hi once, and leaves out other numbers, templates, notes, echoes and receipts", async () => {
    const t = now.getTime() + 60000, hi = said(t, "Hi");
    const p = provider([
      { id: 601, rows: [hi, { ...hi }, said(iso(2), "My portal login is not working"), row(iso(3), { type: "note", sender_id: 7, content: { text: "Internal: checked with tech" } }),
        row(iso(4), { message_type: "activity", content: {} }), row(iso(4), { message_type: "status", content: {} }), row(iso(4), { message_type: "attachment", content: { text: "Photo", attachment: [{ path: "https://files.example/SECRET.pdf" }] } }), row(iso(4), { is_deleted: true, content: { text: "gone" } }), row(iso(5), { message_type: "template", sender_id: 7, status: "read", content: [{ type: "BODY", text: "Festive offer" }] }),
        row(iso(6), { sender_id: null, is_echo_message: true, content: { text: "echo" } }), said(iso(-90), "Before the last check")] },
      { id: 602, detail: { whatsapp_number: "919999999999" } }, { id: 603, list: { inbox_ids: [{ inbox_id: 65737, origin: "whatsapp" }] } }, { id: 607, list: { inbox_ids: [{ inbox_id: 8102, origin: "whatsapp" }, { inbox_id: 65737, origin: "whatsapp" }] } },
      { id: 604, detail: { whatsapp_number: null } }, { id: 605, list: { origin: "chat" } }, { id: 606, list: { last_message: { timetoken: now.getTime() - 9e6 } } }]);
    const out = await readHello(p.http, "fixture-not-a-key", now);
    expect(out.events.map((e) => [e.text, e.kind])).toEqual([["Hi", "message"], ["My portal login is not working", "message"], ["Photo [attachment]", "message"]]);
    expect(out.events.every((e) => e.scope === "whatsapp_8102")).toBe(true);
    expect(out.excluded.map((x) => x.reason)).toEqual(["internal_note", "system_activity", "delivery_status", "deleted", "campaign_not_reply", "echo"]);
    expect(p.calls.filter((c) => c.startsWith("POST"))).toHaveLength(1); // history only after the conversation proved inbox and number
    for (const id of [603, 605, 606, 607]) expect(p.calls.some((c) => c.endsWith("/" + id))).toBe(false); // another inbox, or nothing new: never opened
    expect(JSON.stringify(out)).not.toMatch(/SECRET|files\.example|60[2-7]/);
    expect(out.review).toBe(2); // ours in the list but not proven on the record: partial coverage, never silently complete
    expect(JSON.stringify(out)).not.toMatch(/PREVIEW ONLY/); expect(JSON.stringify(out.excluded)).not.toMatch(/9000000001|Skyline|Festive|Internal/);
    const s = new MemoryStore();
    for (const e of [...out.events, ...out.events]) await ingest(s, H, e, now);
    expect(s.cases).toHaveLength(1);
    expect(s.cases[0]).toMatchObject({ source_key: "whatsapp_8102", intent: "support", first_human_response_at: null });
    expect(s.events.filter((e) => e.actor === "customer")).toHaveLength(3);
  });
  it("fails closed on a missing permission, and marks a gap when a full history page may hide earlier messages", async () => {
    for (const status of [401, 403]) { const p = provider([{ id: 601 }], { status }); await expect(readHello(p.http, "fixture-not-a-key", now)).rejects.toThrow("hello_permission_missing"); expect(p.calls).toHaveLength(1); }
    expect(helloSession((n) => ({ MSG91_AUTHKEY: "a", MSG91_WEBSITE_SERVICE_AGENT: "b", MSG91_WEBSITE_WIDGET_TOKEN: "c" } as Record<string, string>)[n])).toBeNull(); // no other credential is ever used instead
    const out = await readHello(provider([{ id: 601, rows: Array.from({ length: 30 }, (_, i) => said(iso(i + 1), "Line " + i)) }]).http, "fixture-not-a-key", now);
    expect(out.events).toHaveLength(30); expect(out.review).toBe(1);
  });
  it("stops when a history row belongs to another company or channel", async () => {
    for (const x of [{ company_id: 1 }, { channel: "ch-9" }, { id: null }]) await expect(readHello(provider([{ id: 601, rows: [{ ...said(iso(1), "Hi"), ...x }] }]).http, "fixture-not-a-key", now)).rejects.toThrow("hello_format_unverified");
  });
});

describe("older records outside the four sources", () => {
  it("are kept untouched but never matched, reminded or escalated", async () => {
    const s = new MemoryStore();
    await ingest(s, H, { source: "whatsapp", scope: "whatsapp_8102", kind: "message", id: "wa:n1", at: iso(0), thread: "wa:700", phone: "919812300044", name: "Meera", text: "Need insurance", owner_id: "owner-1" }, now);
    const old = { ...s.cases[0], id: "old-1", reference: "WK-OLD0000001", origin: "website" as const, source_key: null, lead_id: "lead-9", thread_keys: ["wa:800"], owner_id: "owner-2" };
    const copy = { ...s.cases[0], id: "old-2", reference: "WK-OLD0000002", source_key: null, thread_keys: ["wa:801"] }; // WhatsApp-looking, but never verified
    s.cases.push(old, copy);
    s.commitments.push({ id: "c-old", case_id: "old-1", text: "Call back", due_at: iso(5), state: "open", source: "staff", created_at: iso(0), reminded_at: null, verified_at: null, missed_at: null, escalated_at: null });
    expect([caseInScope(s.cases[0]), caseInScope(old), caseInScope(copy)]).toEqual([true, false, false]);
    const before = JSON.stringify([old, copy, s.commitments[0]]);
    await tick(s, H, new Date(now.getTime() + 300 * 60000));
    expect(s.alerts.length).toBeGreaterThan(0);
    expect(s.alerts.every((a) => a.case_id === s.cases[0].id)).toBe(true);
    expect(JSON.stringify([old, copy, s.commitments[0]])).toBe(before); // not escalated, not cancelled, not deleted
    // A new verified message on the old record's thread opens its own case instead of reviving the old one.
    const r = await ingest(s, H, { source: "whatsapp", scope: "whatsapp_8102", kind: "message", id: "wa:n2", at: iso(310), thread: "wa:800", phone: "919812300055", text: "Payment failed" }, now);
    expect(r.result).toBe("created"); expect(r.case_id).not.toBe("old-1"); expect(s.cases).toHaveLength(4);
  });
});
