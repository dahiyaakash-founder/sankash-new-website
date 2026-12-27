// The four-source rule. Invented data only; no network, database or provider.
import { describe, it, expect, vi } from "vitest";
import { MemoryStore } from "./work/memory-store";
import { ingest, tick, type Incoming } from "../../supabase/functions/_shared/work/engine";
import { DEFAULT_HOURS as H } from "../../supabase/functions/_shared/work/sla";
import { SOURCES, WHATSAPP, caseInScope, fixedSource, gate, groupKey, whatsappBinding } from "../../supabase/functions/_shared/work/scope";
import { readHello } from "../../supabase/functions/_shared/work/worker";

const now = new Date("2026-12-23T04:30:00Z"), iso = (min: number) => new Date(now.getTime() + min * 60000).toISOString();
const ticket = (x: Record<string, unknown> = {}) => ({ id: 601, inbox_id: 8102, integrated_number: "919289306006", origin: "whatsapp", customer_number: "9000000001", customer_name: "Skyline Travels",
  messages: [{ id: "k1", created_at: iso(1), by: "client", text: "Hi" }], ...x });

describe("exactly four sources", () => {
  it("lists only WhatsApp inbox 8102 on the SanKash number and the three groups", () => {
    expect(SOURCES.map((s) => [s.key, s.identity])).toEqual([["whatsapp_8102", "919289306006"], ["gmail_insurance", "insurance@sankash.in"],
      ["gmail_support", "support@sankash.in"], ["gmail_claims", "insuranceclaims@sankash.in"]]);
    expect(WHATSAPP).toMatchObject({ inbox: 8102, number: "919289306006" });
    for (const a of ["priya.staff@sankash.in", "ceo@sankash.in", "team@sankash.in", "someone@gmail.com", "insurance@sankash.in.evil.example", ""]) expect(groupKey(a)).toBeNull();
  });
  it("refuses a source row that is not one of the four, or whose number or address was changed", () => {
    expect(fixedSource("whatsapp_8102", "whatsapp", "919289306006")).toBeTruthy();
    expect(fixedSource("gmail_support", "gmail", "support@sankash.in")).toBeTruthy();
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
    expect(ev({ source: "gmail", mailbox: "priya.staff@sankash.in", scope: "gmail_support" })).toBe("no_group_proof");
    expect(ev({ source: "gmail", mailbox: "support@sankash.in" })).toBe("no_group_proof");
    expect(ev({ source: "gmail", mailbox: "support@sankash.in", scope: "gmail_claims" })).toBe("no_group_proof");
    expect(ev({ source: "website", scope: "whatsapp_8102" })).toBe("out_of_scope_source");
    expect(gate({ source: "sms", kind: "message", scope: "whatsapp_8102" })).toBe("out_of_scope_source");
  });
});

describe("WhatsApp number binding", () => {
  it("accepts only inbox 8102 on 919289306006 and rejects other, missing or contradictory bindings", () => {
    expect(whatsappBinding(ticket())).toBe("ok");
    expect(whatsappBinding(ticket({ integrated_number: "+91 92893 06006" }))).toBe("ok");
    expect(whatsappBinding(ticket({ integrated_number: "919999999999" }))).toBe("other_number");
    expect(whatsappBinding(ticket({ inbox_id: 65737 }))).toBe("binding_conflict"); // our number claimed by another inbox
    expect(whatsappBinding(ticket({ inbox_id: 65737, integrated_number: "919999999999" }))).toBe("other_inbox");
    expect(whatsappBinding(ticket({ origin: "chat" }))).toBe("other_channel");
    expect(whatsappBinding(ticket({ origin: "email" }))).toBe("other_channel");
    expect(whatsappBinding(ticket({ integrated_number: undefined }))).toBe("binding_unidentified");
    expect(whatsappBinding(ticket({ inbox_id: undefined }))).toBe("binding_unidentified");
    expect(whatsappBinding(ticket({ inbox_ids: [{ inbox_id: 8102, origin: "whatsapp", integrated_number: "919999999999" }] }))).toBe("binding_conflict");
    expect(whatsappBinding(ticket({ inbox_ids: [{ inbox_id: 9000, origin: "whatsapp" }] }))).toBe("binding_conflict");
    expect(whatsappBinding({})).toBe("other_channel");
  });
  it("reads genuine direct replies including Hi, and leaves out other numbers, campaigns, notes and delivery statuses", async () => {
    const channels = [
      ticket({ messages: [{ id: "k1", created_at: iso(1), by: "client", text: "Hi" }, { id: "k2", created_at: iso(2), by: "client", text: "My portal login is not working" },
        { id: "k3", created_at: iso(3), by: "agent", is_note: true, text: "Internal: checked with tech" }, { id: "k4", created_at: iso(4), by: "system", type: "delivery_status", text: "" },
        { id: "k5", created_at: iso(5), by: "agent", campaign_id: 77, text: "Festive offer for agents" }, { id: "k6", created_at: iso(6), by: "client", type: "campaign", text: "Offer sent" }] }),
      ticket({ id: 602, integrated_number: "919999999999" }), ticket({ id: 603, inbox_id: 65737, integrated_number: "918888888888" }),
      ticket({ id: 604, integrated_number: undefined }), ticket({ id: 605, origin: "chat" })];
    const http = vi.fn(async (url: string, init: any) => { expect(init.method).toBe("GET"); expect(url).toContain("cc_inboxes=8102");
      return Response.json(url.includes("type=open") ? { chat_channels: channels } : { chat_channels: [] }); });
    const out = await readHello(http, "fixture-not-a-key", now);
    expect(out.events.map((e) => [e.id, e.kind])).toEqual([["wa:k1", "message"], ["wa:k2", "message"], ["wa:k5", "auto_message"]]);
    expect(out.events.every((e) => e.scope === "whatsapp_8102")).toBe(true);
    expect(out.excluded).toEqual([{ id: "wa:k3", reason: "internal_note" }, { id: "wa:k4", reason: "delivery_status" }, { id: "wa:k6", reason: "campaign_not_reply" },
      { id: "wa-ticket:602", reason: "other_number" }, { id: "wa-ticket:603", reason: "other_inbox" }, { id: "wa-ticket:604", reason: "binding_unidentified" }, { id: "wa-ticket:605", reason: "other_channel" }]);
    expect(out.review).toBe(1); // the unidentified binding makes coverage partial, never silently complete
    expect(JSON.stringify(out.excluded)).not.toMatch(/9000000001|Skyline|Festive/); // left-out records keep an id and a reason only
    const s = new MemoryStore();
    for (const e of out.events) await ingest(s, H, e, now);
    expect(s.cases).toHaveLength(1);
    expect(s.cases[0]).toMatchObject({ source_key: "whatsapp_8102", intent: "support", first_human_response_at: null }); // a campaign is not a human response
    expect(s.events.filter((e) => e.actor === "customer")).toHaveLength(2);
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
