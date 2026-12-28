// The WhatsApp message report fallback. Invented people behind a fake provider.
import { describe, it, expect } from "vitest";
import { historyOf, readHistory, readReport, type History, reportAllowed, reportKey, reportTime } from "../../supabase/functions/_shared/work/report";
import { whatsappReader } from "../../supabase/functions/_shared/work/worker";
import { ingestBatch, tick } from "../../supabase/functions/_shared/work/engine";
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
    const base = "https://control.msg91.com/api/v5/", f = "requestedAt,uuid,integratedNumber,customerNumber,messageType,direction,content,status", rep = (a: string, b: string, x = "") => `${base}report/logs/wa?` + new URLSearchParams({ startDate: a, endDate: b, limit: "1000", direction: "0", fields: f }) + x;
    const tick = `${base}hello/tickets/tickets/?type=open&cc_inboxes=65514&queue=${A}&page_size=5&start_from=0`;
    expect(reportAllowed("GET", rep("2026-12-26", "2026-12-28"))).toBe(true); expect(reportAllowed("GET", tick)).toBe(true);
    for (const u of [rep("2026-12-20", "2026-12-28"), rep("2026-11-30", "2026-12-02"), rep("2026-12-28", "2026-12-28", "&requestId=1"), tick.replace("65514", "65737"), tick.replace(A, "Asha"), tick + "&filter_id=1", `${base}whatsapp/whatsapp-outbound-message/`]) expect(reportAllowed("GET", u)).toBe(false);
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
    // Go-live day is read from its own midnight in India; the day before is never read.
    const day = (await run([...one, log("wamid.0", "2026-12-27 23:59:00", A)], [ticket(1, A)], { activation: "2026-12-27T18:50:00Z" }).out).events; expect(day.map((e) => [e.at, e.historic])).toEqual([["2026-12-27T18:35:00.000Z", true]]);
  });
  it("looks up at most twelve people a run, newest live messages first, and flags the rest as not yet read", async () => {
    const people = Array.from({ length: 30 }, (_, i) => "9190000001" + String(i).padStart(2, "0")), rows = people.map((p, i) => log("wamid.p" + i, `2026-12-28 00:${String(i).padStart(2, "0")}:00`, p));
    const r = run(rows, people.map((p, i) => ticket(700 + i, p)), { activation: "2026-12-27T18:55:00Z" }), out = await r.out;
    expect(out.events).toHaveLength(12); expect(out.capped).toBe(true); expect(out.events.some((e) => e.thread === "wa:729")).toBe(true); expect(out.events.filter((e) => !e.historic)).not.toHaveLength(0);
  });
  it("files messages from before go-live quietly, and the first new message makes that case current", async () => {
    const s = new MemoryStore(), ev = (id: string, at: string, text: string, x = {}) => ({ source: "whatsapp" as const, scope: "whatsapp_8102", kind: "message" as const, id, at, thread: "wa:1", phone: A, text, ...x }), old = { historic: true };
    const history = [ev("h1", "2026-12-28T03:00:00.000Z", "Hi", old), ev("h2", "2026-12-28T03:05:00.000Z", "Paid but policy not issued, please call me at 10 am", old)];
    await ingestBatch(s, H, history, now); await ingestBatch(s, H, history, now); await tick(s, H, new Date("2026-12-29T09:00:00Z"));
    expect(s.cases).toHaveLength(1); expect(s.events).toHaveLength(2); expect(s.alerts).toHaveLength(0); expect(s.commitments).toHaveLength(0);
    expect(s.cases[0]).toMatchObject({ historic: true, first_response_due_at: null, supervisor_due_at: null, management_due_at: null, next_action_due_at: null, coverage_gap: false, first_human_response_at: null });
    await ingestBatch(s, H, [ev("n1", "2026-12-28T08:00:00.000Z", "Any update?")], now); expect(s.cases).toHaveLength(1); expect(s.cases[0].historic).toBe(false); expect(s.cases[0].first_response_due_at! > "2026-12-28T08:00").toBe(true);
    // Found late: it joins the history of the live case and changes nothing on it, and an old opt-out closes nothing.
    s.cases[0].first_human_response_at = "2026-12-28T08:10:00.000Z"; const before = JSON.stringify(s.cases);
    await ingestBatch(s, H, [ev("h0", "2026-12-28T02:00:00.000Z", "My portal login is not working", old), ev("h3", "2026-12-28T04:00:00.000Z", "STOP", old)], now); expect(JSON.stringify(s.cases)).toBe(before); expect(s.events).toHaveLength(5);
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

describe("earlier WhatsApp days from 1 December", () => {
  const people = Array.from({ length: 30 }, (_, i) => "9190000002" + String(i).padStart(2, "0")), golive = new Date("2026-12-27T18:35:00Z");
  function world(rows: any[], tickets: any[], o: { fail?: boolean; limit?: number } = {}) {
    const s = new MemoryStore(), windows: string[] = []; let history: History = historyOf(null), looked = 0;
    const http = async (url: string, init: any) => { expect(reportAllowed(init.method, url, init.body)).toBe(true); const p = new URL(url).searchParams;
      if (url.includes("/report/")) { const [a, b] = [p.get("startDate")!, p.get("endDate")!]; windows.push(a + ".." + b); if (o.fail) return Response.json({}, { status: 503 }); const hit = rows.filter((r) => r.requestedAt.slice(0, 10) >= a && r.requestedAt.slice(0, 10) <= b), most = o.limit ?? 1000; return Response.json({ data: hit.slice(0, most), metadata: { total: hit.length } }); }
      if (p.get("type") === "open") looked++; return Response.json({ chat_channels: p.get("type") === "open" ? tickets.filter((t) => t.customer_number === p.get("queue")) : [] }); };
    const step = async (at = now) => { looked = 0; const out = await readHistory(http, "fixture-not-a-key", { history, activation: golive, now: at }, async (ids) => new Set(ids.filter((id) => s.events.some((e) => e.source_event_id === id))));
      if (!out) return null; await ingestBatch(s, H, out.events, at); for (const x of out.excluded) await s.addEvent({ case_id: null, source: "whatsapp", source_event_id: x.id, kind: "message", actor: "system", occurred_at: at.toISOString(), snippet: null, excluded_reason: x.reason, meta: {} }); history = out.next; expect(looked).toBeLessThanOrEqual(12); return out; };
    return { s, windows, step, get history() { return history; }, set history(h) { history = h; } };
  }
  it("moves in windows of three Indian days up to yesterday, twelve people a run, files each message once and quietly", async () => {
    const rows = people.map((p, i) => log("wamid.h" + i, `2026-12-05 10:${String(i).padStart(2, "0")}:00`, p)), w = world(rows, people.map((p, i) => ticket(800 + i, p)));
    for (let i = 0; i < 30 && await w.step(); i++);
    expect(new Set(w.windows)).toEqual(new Set(["2026-12-01..2026-12-03", "2026-12-04..2026-12-06", "2026-12-07..2026-12-09", "2026-12-10..2026-12-12", "2026-12-13..2026-12-15", "2026-12-16..2026-12-18", "2026-12-19..2026-12-21", "2026-12-22..2026-12-24", "2026-12-25..2026-12-27"]));
    expect(w.windows.filter((x) => x === "2026-12-04..2026-12-06")).toHaveLength(3);
    expect(w.s.cases).toHaveLength(30); expect(w.s.events).toHaveLength(30); expect(w.s.cases.every((c) => c.historic && !c.first_response_due_at && !c.next_action_due_at)).toBe(true);
    expect(w.history).toEqual({ from: "2026-12-28", first: "2026-12-05" }); await tick(w.s, H, new Date("2026-12-30T09:00:00Z")); expect(w.s.alerts).toHaveLength(0);
    w.history = historyOf(null); for (let i = 0; i < 30 && await w.step(); i++); expect(w.s.cases).toHaveLength(30); expect(w.s.events).toHaveLength(30); // a second full pass adds nothing
  });
  it("keeps going past people without one clear ticket, says so, retries later and then keeps the gap visible", async () => {
    const rows = people.map((p, i) => log("wamid.u" + i, `2026-12-02 10:${String(i).padStart(2, "0")}:00`, p)), w = world(rows, people.slice(14).map((p, i) => ticket(900 + i, p)));
    for (let i = 0; i < 30 && await w.step(); i++);
    expect(w.s.cases).toHaveLength(16); expect(w.history.gaps).toEqual([{ from: "2026-12-01", to: "2026-12-03", tries: 0, at: now.getTime() }]);
    for (let h = 7; h < 60; h += 7) for (let i = 0; i < 6 && await w.step(new Date(now.getTime() + h * 3600000)); i++);
    expect(w.s.cases).toHaveLength(16); expect(w.history.lost).toEqual({ from: "2026-12-01", to: "2026-12-03" }); expect(w.history.gaps).toBeUndefined();
  });
  it("narrows a window that does not fit, and moves nothing when the read fails", async () => {
    const rows = ["2026-12-01", "2026-12-02", "2026-12-03"].flatMap((d, k) => [0, 1].map((i) => log(`wamid.l${k}${i}`, `${d} 10:0${i}:00`, people[k * 2 + i]))), w = world(rows, people.map((p, i) => ticket(700 + i, p)), { limit: 3 });
    await w.step(); expect(w.windows).toEqual(["2026-12-01..2026-12-03", "2026-12-01..2026-12-01"]); expect(w.history.from).toBe("2026-12-02"); await w.step(); await w.step(); expect(w.s.cases).toHaveLength(6);
    const f = world([], [], { fail: true }); await expect(f.step()).rejects.toThrow("whatsapp_report_503"); expect(f.history).toEqual({ from: "2026-12-01" });
  });
});
