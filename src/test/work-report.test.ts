// The WhatsApp message report fallback. Invented people behind a fake provider.
import { describe, it, expect } from "vitest";
import { readReport, reportAllowed, reportKey, reportTime } from "../../supabase/functions/_shared/work/report";
import { whatsappReader } from "../../supabase/functions/_shared/work/worker";
import { ingestBatch } from "../../supabase/functions/_shared/work/engine";
import { DEFAULT_HOURS as H } from "../../supabase/functions/_shared/work/sla";
import { MemoryStore } from "./work/memory-store";

const now = new Date("2026-12-27T19:00:00Z"); // 00:30 IST on the 28th
const A = "919000000001", B = "919000000002", ms = (ist: string) => Date.parse(ist.replace(" ", "T") + "+05:30");
const log = (uuid: string, requestedAt: string, person: string, content: unknown = { text: "Hi" }, x = {}) => ({ uuid, requestedAt, integratedNumber: "919289306006", customerNumber: person, messageType: "text", direction: 0, status: null, content: JSON.stringify(content), ...x });
const ticket = (id: number, person: string, last?: string, x = {}) => ({ id, origin: "whatsapp", inbox_ids: [{ inbox_id: 8102, origin: "whatsapp" }], customer_number: person, customer_name: "Invented", is_deleted: false, is_blocked: false,
  assignee_type: "agent", assignee_id: 630633, last_message_by: "client", last_message: { timetoken: last ? ms(last) : 1, message: { message_type: "text" } }, ...x });
function run(rows: unknown[], tickets: any[], o: { status?: number; total?: number; since?: string; known?: string[]; activation?: string } = {}) {
  const calls: string[] = [];
  const out = readReport(async (url, init) => {
    expect(reportAllowed(init.method, url, init.body)).toBe(true); expect(init.redirect).toBe("error"); calls.push(url);
    if (o.status) return Response.json({}, { status: o.status });
    if (url.includes("/report/")) return Response.json({ data: rows, metadata: { total: o.total ?? rows.length } });
    const p = new URL(url).searchParams, q = p.get("queue"); return Response.json({ chat_channels: p.get("type") === "open" ? tickets.filter((t) => !q || t.customer_number === q) : [] });
  }, "fixture-not-a-key", { activation: new Date(o.activation ?? "2026-12-25T00:00:00Z"), since: new Date(o.since ?? "2026-12-27T18:55:00Z"), now }, async (ids) => new Set(ids.filter((i) => o.known?.includes(i))), async (a) => a === 630633 ? "owner-1" : null);
  return { out, calls };
}
describe("WhatsApp message report", () => {
  it("allows only the fixed report and tickets of the fixed inbox", () => {
    const base = "https://control.msg91.com/api/v5/", f = "requestedAt,uuid,integratedNumber,customerNumber,messageType,direction,content,status", rep = (a: string, b: string, x = "") => `${base}report/logs/wa?` + new URLSearchParams({ startDate: a, endDate: b, limit: "1000", fields: f }) + x;
    const tick = `${base}hello/tickets/tickets/?type=open&cc_inboxes=65514&queue=${A}&page_size=5&start_from=0`;
    expect(reportAllowed("GET", rep("2026-12-26", "2026-12-28"))).toBe(true); expect(reportAllowed("GET", tick)).toBe(true);
    for (const u of [rep("2026-12-20", "2026-12-28"), rep("2026-12-28", "2026-12-28", "&requestId=1"), tick.replace("65514", "65737"), tick.replace(A, "Asha"), tick + "&filter_id=1", `${base}whatsapp/whatsapp-outbound-message/`]) expect(reportAllowed("GET", u)).toBe(false);
    expect(reportAllowed("PUT", `${base}hello/ticket-assign`, "{}")).toBe(false); expect(reportAllowed("POST", tick)).toBe(false);
    expect(reportKey((n) => ({ MSG91_DESK_CHECK_2B47: "a", MSG91_WEBSITE_WIDGET_TOKEN: "b" } as Record<string, string>)[n])).toBeNull();
    expect(reportTime("2026-12-28 00:10:00")).toBe(Date.parse("2026-12-27T18:40:00Z")); expect(reportTime("2026-12-28T00:10:00Z")).toBeNull();
  });
  it("files inbound messages across midnight once, with opaque ids, and never claims a human reply", async () => {
    const rows = [log("wamid.SECRET1", "2026-12-27 23:58:00", A), log("wamid.SECRET1", "2026-12-27 23:58:00", A), log("wamid.SECRET2", "2026-12-28 00:05:00", A, { text: "My portal login is not working" }),
      log("wamid.SECRET3", "2026-12-28 00:06:00", A, { attachment_url: "https://files.example/SECRET.pdf", filename: "SECRETNAME.pdf" }, { messageType: "file" }), log("wamid.OUT", "2026-12-28 00:07:00", A, { text: "SECRETOUT" }, { direction: 1, status: "read" }),
      log("wamid.OTHER", "2026-12-28 00:07:00", B, { text: "SECRETOTHER" }, { integratedNumber: "919999999999" }), log("wamid.REACT", "2026-12-28 00:08:00", A, { reaction: "ok" }, { messageType: "reaction" })];
    const r = run(rows, [ticket(601, A, "2026-12-28 00:06:01")]), out = await r.out;
    expect(r.calls[0]).toContain("startDate=2026-12-27&endDate=2026-12-28");
    expect(out.events.map((e) => [e.text, e.thread, e.owner_id])).toEqual([["Hi", "wa:601", "owner-1"], ["My portal login is not working", "wa:601", "owner-1"], ["[attachment]", "wa:601", "owner-1"]]);
    expect(out).toMatchObject({ unmatched: 0, missed: 0, capped: false }); expect(JSON.stringify(out)).not.toMatch(/SECRET|wamid|files\.example/);
    const s = new MemoryStore(); await ingestBatch(s, H, out.events, now); await ingestBatch(s, H, out.events, now);
    expect(s.cases).toHaveLength(1); expect(s.cases[0]).toMatchObject({ queue: "support", first_human_response_at: null }); expect(s.events).toHaveLength(3);
    const again = await run(rows, [ticket(601, A, "2026-12-28 00:06:01")], { known: out.seen.map((x) => x.id) }); expect((await again.out).events).toHaveLength(0);
    expect(again.calls.some((u) => u.includes("queue="))).toBe(false); // nobody is looked up for messages already filed
  });
  it("does not guess a ticket, and shows gaps instead of claiming coverage", async () => {
    const one = [log("wamid.1", "2026-12-28 00:05:00", A)];
    expect(await run(one, []).out).toMatchObject({ events: [], unmatched: 1 });
    expect(await run(one, [ticket(1, A), ticket(2, A)]).out).toMatchObject({ events: [], unmatched: 1 });
    for (const inbox_ids of [[{ inbox_id: 65737, origin: "whatsapp" }], [{ inbox_id: 8102, origin: "whatsapp" }, { inbox_id: 65737, origin: "whatsapp" }]]) expect(await run(one, [ticket(1, A, undefined, { inbox_ids })]).out).toMatchObject({ events: [], unmatched: 1 });
    expect(await run(one, [ticket(1, A, "2026-12-28 00:15:00"), ticket(2, B, "2026-12-28 00:10:00")]).out).toMatchObject({ missed: 2 }); // Hello has newer words the report does not
    expect((await run(one, [ticket(1, A)], { total: 5 }).out).capped).toBe(true); expect((await run(one, [ticket(1, A)], { since: "2026-12-20T00:00:00Z" }).out).capped).toBe(true);
    expect((await run([log("wamid.2", "2026-12-28 00:05:00", A, null, { messageType: "unsupported" })], []).out)).toMatchObject({ unmatched: 1, excluded: [{ reason: "unknown_type" }] });
    expect((await run(one, [ticket(1, A)], { activation: "2026-12-27T18:50:00Z" }).out).events).toHaveLength(0); // before go-live
  });
  it("stops after one refusal or an unknown format", async () => {
    const no = run([], [], { status: 401 }); await expect(no.out).rejects.toThrow("whatsapp_report_refused"); expect(no.calls).toHaveLength(1);
    await expect(run([log("", "2026-12-28 00:05:00", A)], []).out).rejects.toThrow("whatsapp_report_format"); await expect(run([log("x", "28-12-2026", A)], []).out).rejects.toThrow("whatsapp_report_format");
  });
  it("keeps one reader per inbox, so two sources can never file the same message", () => {
    expect(whatsappReader(null, true, true)).toBe("history"); expect(whatsappReader(null, false, true)).toBe("report"); expect(whatsappReader(null, false, false)).toBeNull();
    expect(whatsappReader('{"reader":"report"}', true, true)).toBe("report"); expect(whatsappReader('{"reader":"history"}', false, true)).toBeNull();
  });
});
