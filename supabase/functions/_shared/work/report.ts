// Fallback for the same WhatsApp inbox while Hello conversation history cannot be read: MSG91's documented message report for our own number, matched to one
// ticket in inbox 8102. Read-only, not enabled. It shows what customers sent. It proves nothing about replies, and it is not complete, so coverage stays partial.
// https://docs.msg91.com/whatsapp/whatsapp-logs — three days per request. The page promises only the last three days; earlier days answer too (checked 28 Dec 2026:
// from 4 December on), but nothing says they are complete. So what they hold is filed, and earlier coverage is never called complete.
import type { Incoming } from "./engine.ts";
import { START, START_DAY, WHATSAPP } from "./scope.ts";
import { helloTime, oursInList, type HelloHttp } from "./hello.ts";

const BASE = "https://control.msg91.com/api/v5/", LIMIT = 1000, PEOPLE = 12, LATE = 3600000, DAY = 86400000, TYPES = ["open", "snooze", "close"] as const;
const FIELDS = "requestedAt,uuid,integratedNumber,customerNumber,messageType,direction,content,status";
export const reportKey = (env: (name: string) => string | undefined): string | null => env("MSG91_AUTHKEY") || null; // the existing server connection, nothing else
const reportUrl = (from: string, to: string) => `${BASE}report/logs/wa?` + new URLSearchParams({ startDate: from, endDate: to, limit: String(LIMIT), direction: "0", fields: FIELDS }); // customer messages only, so a campaign day cannot push them past the limit
const ticketUrl = (type: string, person = "") => `${BASE}hello/tickets/tickets/?` + new URLSearchParams({ type, cc_inboxes: "65514", ...(person ? { queue: person } : {}), page_size: person ? "5" : "50", start_from: "0" });
// Exactly two kinds of read: the fixed report, and tickets of the fixed inbox for one full phone number or the newest page.
export function reportAllowed(method: string, url: string, body?: string): boolean {
  if (method !== "GET" || body || !url.startsWith(BASE) || url.includes("#")) return false;
  const p = new URL(url).searchParams, day = /^20\d\d-\d\d-\d\d$/, from = p.get("startDate") ?? "", to = p.get("endDate") ?? "", person = p.get("queue") ?? "";
  if (day.test(from) && day.test(to)) return url === reportUrl(from, to) && from >= START_DAY && from <= to && Date.parse(to) - Date.parse(from) <= 2 * DAY;
  return TYPES.some((t) => url === ticketUrl(t, person)) && (person === "" || /^\d{10,15}$/.test(person));
}
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v), digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const istMidnight = (t: number) => Date.parse(istDay(t) + "T00:00:00+05:30");
const istDay = (t: number) => new Date(t + 19800000).toISOString().slice(0, 10);
// The report gives Indian wall time without a zone; checked against Hello's own message times.
export function reportTime(v: unknown): number | null { const s = String(v ?? ""); if (!/^20\d\d-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s)) return null; const t = Date.parse(s.replace(" ", "T") + "+05:30"); return Number.isFinite(t) ? t : null; }
// Provider message ids contain the customer's number, so only a one-way hash of them is ever stored.
export const reportId = async (uuid: string) => "wa-report:" + [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(uuid)))].map((n) => n.toString(16).padStart(2, "0")).join("");

const getter = (http: HelloHttp, key: string) => async (url: string) => {
  if (!reportAllowed("GET", url)) throw new Error("blocked_request");
  const r = await http(url, { method: "GET", headers: { authkey: key, Accept: "application/json", "Content-Type": "application/json" }, redirect: "error" });
  if (r.status === 401 || r.status === 403) throw new Error("whatsapp_report_refused"); // one try; the next sync asks again
  if (!r.ok) throw new Error("whatsapp_report_" + r.status);
  const d = await r.json();
  if (!object(d) || d.success === false || d.hasError === true || (d.status != null && String(d.status).toLowerCase() !== "success")) throw new Error("whatsapp_report_format");
  return d;
};
type Get = ReturnType<typeof getter>; type Said = { at: number; person: string; type: string; text: string };
// Customer messages of one report window for our number, from `floor` on, by one-way id.
async function readRows(get: Get, from: string, to: string, floor: number, now: number): Promise<{ inbound: Map<string, Said>; cut: boolean }> {
  const body = await get(reportUrl(from, to)), rows = body.data;
  if (!Array.isArray(rows)) throw new Error("whatsapp_report_format");
  const inbound = new Map<string, Said>();
  for (const r of rows) {
    if (!object(r) || digits(r.integratedNumber) !== WHATSAPP.number || String(r.direction) !== "0") continue; // our own sends and any other number
    const at = reportTime(r.requestedAt), person = digits(r.customerNumber);
    if (at == null || typeof r.uuid !== "string" || !r.uuid || !/^\d{10,15}$/.test(person)) throw new Error("whatsapp_report_format");
    if (r.status != null || at < Math.max(floor, START) || at > now + 300000) continue;
    let c: unknown = r.content; try { if (typeof c === "string") c = JSON.parse(c); } catch { /* plain words */ }
    const words = typeof c === "string" ? c : object(c) && typeof c.text === "string" ? c.text : "", type = String(r.messageType ?? "").toLowerCase();
    // An attachment is only flagged. Its address and name are dropped here.
    inbound.set(await reportId(r.uuid), { at, person, type, text: object(c) && c.attachment_url !== undefined ? `${words} [attachment]`.trim() : words || (["reaction", "unsupported"].includes(type) ? "" : "[message type not shown]") });
  }
  return { inbound, cut: rows.length >= LIMIT || Number(body.metadata?.total ?? 0) > rows.length };
}
const tickets = async (get: Get, url: string) => { const d = await get(url); if (!Array.isArray(d.chat_channels)) throw new Error("whatsapp_report_format"); return (d.chat_channels as unknown[]).filter((c): c is Record<string, any> => object(c) && oursInList(c)); };
// The one ticket of this person in inbox 8102. No ticket, or more than one: nobody guesses which.
async function ticketOf(get: Get, person: string): Promise<{ id: number; c: Record<string, any> } | null> {
  const found = new Map<number, Record<string, any>>();
  for (const rows of await Promise.all(TYPES.map((type) => tickets(get, ticketUrl(type, person))))) for (const c of rows)
    if (digits(c.customer_number).slice(-10) === person.slice(-10) && (c.whatsapp_number == null || digits(c.whatsapp_number) === WHATSAPP.number)) found.set(Number(c.id), c);
  const [id, c] = [...found][0] ?? [];
  return found.size !== 1 || !Number.isSafeInteger(id) || !c || c.is_deleted ? null : { id, c };
}
const ownerReader = (ownerOf: (agent: number) => Promise<string | null>) => { const owners = new Map<number, string | null>(); return async (c: Record<string, any>) => {
  const agent = Number(c.assignee_id); if (c.assignee_type !== "agent" || !Number.isSafeInteger(agent) || agent <= 0) return null;
  if (!owners.has(agent)) owners.set(agent, await ownerOf(agent)); return owners.get(agent) ?? null; }; };
const messageOf = (id: string, x: Said, ticket: { id: number; c: Record<string, any> }, owner: string | null, quiet: number): Incoming => ({ source: "whatsapp", scope: WHATSAPP.key, kind: "message", id, at: new Date(x.at).toISOString(), thread: "wa:" + ticket.id, text: x.text, phone: x.person, name: ticket.c.customer_name || undefined, owner_id: owner, ...(x.at < quiet ? { historic: true } : {}) });

export type ReportRead = { events: Incoming[]; seen: { id: string; at: string }[]; excluded: { id: string; reason: string }[]; unmatched: number; missed: number; capped: boolean };
export async function readReport(http: HelloHttp, key: string, o: { activation: Date; since: Date; now: Date }, known: (ids: string[]) => Promise<Set<string>>, ownerOf: (agent: number) => Promise<string | null> = async () => null): Promise<ReportRead> {
  const get = getter(http, key);
  const now = o.now.getTime(), today = istDay(now), oldest = istDay(now - 2 * DAY), wanted = istDay(Math.min(now - DAY, o.since.getTime() - 6 * 3600000)); // yesterday is always read again
  const from = wanted < oldest ? oldest : wanted, start = Date.parse(from + "T00:00:00+05:30"), golive = o.activation.getTime();
  // Go-live day is read from its own midnight in India, never earlier. What came before go-live is filed as quiet history, so the route can be seen working.
  const floor = Math.max(start, istMidnight(golive));
  const { inbound, cut } = await readRows(get, from, today, floor, now), quiet = Math.max(golive, now - LATE);
  // The report was cut short, or the last good sync is further back than the report reaches.
  const capped = cut || o.since.getTime() < start;
  const done = await known([...inbound.keys()]), fresh = [...inbound].filter(([id]) => !done.has(id)), excluded: ReportRead["excluded"] = [], events: Incoming[] = [];
  let unmatched = 0, missed = 0, waiting = false;
  // Hello says when a customer last wrote. If the report has nothing from that person at that time, a message is missing from it.
  const checked = new Set<number>(), checkLast = (c: Record<string, any>) => {
    if (checked.has(Number(c.id))) return; checked.add(Number(c.id));
    const last = object(c.last_message) ? c.last_message : {}, m = object(last.message) ? last.message : last, at = helloTime(last.timetoken ?? m.timetoken);
    if (c.last_message_by !== "client" || m.message_type === "activity" || at == null || at < floor || at > now - 600000) return;
    if (![...inbound.values()].some((x) => x.person.slice(-10) === digits(c.customer_number).slice(-10) && Math.abs(x.at - at) <= 30000)) missed++;
  };
  const people = new Map<string, typeof fresh>();
  for (const f of fresh) {
    if (f[1].type === "reaction") excluded.push({ id: f[0], reason: "reaction" });
    else if (f[1].type === "unsupported") { excluded.push({ id: f[0], reason: "unknown_type" }); unmatched++; }
    else people.set(f[1].person, [...(people.get(f[1].person) ?? []), f]);
  }
  // A few people per run: the newest live messages first. The remaining places take turns, so somebody without a clear ticket can never block the others.
  const queue = [...people].sort((a, b) => Math.max(...b[1].map(([, x]) => x.at)) - Math.max(...a[1].map(([, x]) => x.at))), first = queue.splice(0, queue.length > PEOPLE ? PEOPLE / 2 : PEOPLE);
  const turn = queue.length ? Math.floor(now / 300000) * (PEOPLE / 2) % queue.length : 0, chosen = [...first, ...queue.slice(turn), ...queue.slice(0, turn)].slice(0, PEOPLE);
  const ownerFor = ownerReader(ownerOf);
  for (const [person, messages] of chosen) {
    const t = await ticketOf(get, person);
    if (!t) { unmatched += messages.length; continue; } // tried again on the next sync and shown as a gap until then
    if (t.c.is_blocked) { for (const [k] of messages) excluded.push({ id: k, reason: "blocked" }); continue; }
    checkLast(t.c);
    const owner = await ownerFor(t.c);
    for (const [k, x] of messages) events.push(messageOf(k, x, t, owner, quiet));
  }
  if (people.size > PEOPLE) waiting = true;
  for (const c of await tickets(get, ticketUrl("open"))) checkLast(c);
  events.sort((a, b) => a.at.localeCompare(b.at));
  return { events, excluded, unmatched, missed, capped: capped || waiting,
    seen: [...[...inbound].filter(([id]) => done.has(id)).map(([id, x]) => ({ id, at: new Date(x.at).toISOString() })), ...events.map((e) => ({ id: e.id, at: e.at })), ...excluded.map((x) => ({ id: x.id, at: o.since.toISOString() }))] };
}

// Earlier days, one step a run, only after everything current is saved: windows of three Indian days from 1 December up to yesterday, twelve people at a time.
// `from` moves only when every person of the window was looked up and filed. People whose ticket is not clear are counted in `skip`, the window is noted in
// `gaps` and read again later; after four tries it stays in `lost`, so the screen keeps saying that messages are missing. A failed read moves nothing.
type Gap = { from: string; to: string; tries: number; at: number };
export type History = { from: string; skip?: number; first?: string; gaps?: Gap[]; lost?: { from: string; to: string }; blocked?: string };
const plus = (day: string, days: number) => new Date(Date.parse(day) + days * DAY).toISOString().slice(0, 10), dayOk = (v: unknown): v is string => /^20\d\d-\d\d-\d\d$/.test(String(v)) && String(v) >= START_DAY;
export function historyOf(cursor: string | null): History {
  try { const h = JSON.parse(cursor ?? "")?.history; if (object(h) && dayOk(h.from) && (h.skip === undefined || Number.isSafeInteger(h.skip)) && (h.gaps === undefined || (Array.isArray(h.gaps) && h.gaps.every((g) => object(g) && dayOk(g.from) && dayOk(g.to))))) return h as History; } catch { /* no position yet */ }
  return { from: START_DAY };
}
export async function readHistory(http: HelloHttp, key: string, o: { history: History; activation: Date; now: Date }, known: (ids: string[]) => Promise<Set<string>>, ownerOf: (agent: number) => Promise<string | null> = async () => null): Promise<{ events: Incoming[]; excluded: { id: string; reason: string }[]; next: History } | null> {
  const get = getter(http, key), now = o.now.getTime(), last = istDay(now - DAY), { blocked: _old, ...h } = o.history, fresh = h.from <= last;
  const gap = fresh ? undefined : h.gaps?.find((g) => now - g.at >= 6 * 3600000);
  if (!fresh && !gap) return null; // up to date
  const from = gap ? gap.from : h.from; let to = gap ? gap.to : [plus(from, 2), last].sort()[0];
  let read = await readRows(get, from, to, 0, now);
  if (read.cut && to > from) { to = from; read = await readRows(get, from, to, 0, now); }
  const { inbound } = read, done = await known([...inbound.keys()]), excluded: { id: string; reason: string }[] = [], events: Incoming[] = [], people = new Map<string, [string, Said][]>();
  let unreadable = read.cut; // even one day did not fit: what is there is filed and the day stays noted as incomplete
  for (const f of [...inbound].filter(([id]) => !done.has(id)).sort((a, b) => a[1].at - b[1].at)) {
    if (f[1].type === "reaction") excluded.push({ id: f[0], reason: "reaction" });
    else if (f[1].type === "unsupported") { excluded.push({ id: f[0], reason: "unknown_type" }); unreadable = true; }
    else people.set(f[1].person, [...(people.get(f[1].person) ?? []), f]);
  }
  const skip = h.skip ?? 0, turn = [...people].slice(skip, skip + PEOPLE), ownerFor = ownerReader(ownerOf), quiet = Math.max(o.activation.getTime(), now - LATE);
  let unclear = skip;
  for (let i = 0; i < turn.length; i += 4) {
    const found = await Promise.all(turn.slice(i, i + 4).map(([person]) => ticketOf(get, person)));
    for (const [k, t] of found.entries()) {
      const messages = turn[i + k][1];
      if (!t) unclear++;
      else if (t.c.is_blocked) messages.forEach(([id]) => excluded.push({ id, reason: "blocked" }));
      else { const owner = await ownerFor(t.c); messages.forEach(([id, x]) => events.push(messageOf(id, x, t, owner, quiet))); }
    }
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  const next: History = { ...h }; delete next.skip;
  const days = [...inbound.values()].map((x) => istDay(x.at)).sort(); if (days[0] && !(next.first && next.first <= days[0])) next.first = days[0];
  const lose = (a: string, b: string) => { next.lost = { from: [next.lost?.from ?? a, a].sort()[0], to: [next.lost?.to ?? b, b].sort()[1] }; };
  if (unreadable) lose(from, to);
  if (people.size > skip + PEOPLE) { if (unclear) next.skip = unclear; return { events, excluded, next }; } // the rest of this window waits for the next run
  if (gap) {
    const tries = gap.tries + 1, others = (h.gaps ?? []).filter((g) => g !== gap);
    if (unclear && tries >= 4) lose(from, to);
    next.gaps = unclear && tries < 4 ? [...others, { ...gap, tries, at: now }] : others;
    if (to < gap.to) next.gaps = [...next.gaps, { ...gap, from: plus(to, 1) }];
  } else {
    next.from = plus(to, 1);
    if (unclear) next.gaps = [...(h.gaps ?? []), { from, to, tries: 0, at: now }];
  }
  if (!next.gaps?.length) delete next.gaps;
  return { events, excluded, next };
}
