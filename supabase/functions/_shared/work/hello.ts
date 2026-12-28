// Read-only reader for the one WhatsApp inbox: MSG91 Hello inbox 8102 on 919289306006. Not enabled.
// For every conversation: list, then the conversation record itself must prove inbox and number, and only then is its history read.
// Three fixed requests exist. No send, note, assignment, filter, search or other inbox can be asked for.
import type { Incoming } from "./engine.ts";
import { WHATSAPP, whatsappBinding } from "./scope.ts";

export const HELLO = "https://api.phone91.com";
const LIST_INBOX = "65514"; // Hello's own list number for the WhatsApp integration 8102, as the live website desk uses it. Never trusted as proof.
const TYPES = ["open", "snooze", "close"] as const, PAGE = 50, PAGES = 5, HISTORY = 30, MOST = 100; // conversations read in one run
export type HelloHttp = (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect: "error" }) => Promise<Response>;

// Hello history needs a provider-issued read identity. The account key is refused there (401), and the website's own identity setting must stay as it is,
// because the live website desk changes behaviour when it is filled. So this name is separate, fixed, and has no fallback.
export const helloSession = (env: (name: string) => string | undefined): string | null => env("MSG91_OPS_READ_SESSION") || null;

const listUrl = (type: string, start: number) => `${HELLO}/v3/pubnub-channels/?` + new URLSearchParams({ type, cc_inboxes: LIST_INBOX, page_size: String(PAGE), start_from: String(start) });
export function helloAllowed(method: string, url: string, body?: string): boolean {
  if (method === "GET") return !body && (/^https:\/\/api\.phone91\.com\/v3\/pubnub-channels\/[1-9]\d{0,14}$/.test(url)
    || TYPES.some((t) => Array.from({ length: PAGES }, (_, i) => listUrl(t, i * PAGE)).includes(url)));
  if (method !== "POST" || url !== `${HELLO}/v3/get-history/` || !body) return false;
  try {
    const b = JSON.parse(body);
    return Object.keys(b).sort().join() === "channel,origin,page_size,start_from" && typeof b.channel === "string" && !!b.channel && b.origin === "whatsapp" && b.start_from === 1 && b.page_size === HISTORY;
  } catch { return false; }
}
// Milliseconds from a 13-digit or a 17-digit (100-nanosecond) provider time, or a zoned ISO time. Never guesses a timezone.
export function helloTime(v: unknown): number | null {
  const s = String(v ?? "");
  if (/^1\d{12}$/.test(s)) return Number(s);
  if (/^1\d{16}$/.test(s)) return Number(s.slice(0, 13));
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(s)) { const t = Date.parse(s); return Number.isFinite(t) ? t : null; }
  return null;
}
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const positive = (v: unknown) => Number.isSafeInteger(Number(v)) && Number(v) > 0;
const COMPANY = 596212, SPOKEN = ["text", "attachment", "button", "quick_reply"]; // our account at the provider, and what a person can send
// The list can return other inboxes whatever it is asked for. Only a row whose single inbox is ours is opened; the others are dropped here, unread and unrecorded.
export const oursInList = (c: Record<string, any>) => c.origin === "whatsapp" && Array.isArray(c.inbox_ids) && c.inbox_ids.length === 1 && c.inbox_ids[0]?.origin === "whatsapp" && c.inbox_ids[0]?.inbox_id === WHATSAPP.inbox;

// One history row: an event, or the reason it is not one. Notes, templates, receipts, echoes and system activity are never a reply from anybody.
export async function helloMessage(row: Record<string, any>, ticket: number, who: { phone?: string; name?: string }, ownerOf: (agent: number) => Promise<string | null>): Promise<Incoming | { skip: string; id: string }> {
  const m = row.message, at = helloTime(row.timetoken);
  if (!object(m) || at == null || Number(row.company_id) !== COMPANY || row.id == null || !/^[\w.:-]{1,80}$/.test(String(row.id))) throw new Error("hello_format_unverified");
  const kind = String(m.message_type ?? "").toLowerCase(), words = typeof m.content?.text === "string" ? m.content.text : "";
  // An attachment is only flagged. Its address, name and content are never read or fetched.
  const text = kind === "attachment" ? `${words} [attachment]`.trim() : words, id = `wa:${ticket}:${row.id}`, skip = (reason: string) => ({ skip: reason, id });
  if (m.is_deleted) return skip("deleted");
  if (m.type === "note") return skip("internal_note");
  if (m.type !== "whatsapp" || kind === "activity") return skip("system_activity");
  if (m.is_echo_message) return skip("echo");
  if (kind === "template" || m.campaign_id != null) return skip("campaign_not_reply");
  if (/status|receipt|deliver/.test(kind)) return skip("delivery_status");
  if (m.is_auto_response || m.automated === true) return skip("automated");
  if (!SPOKEN.includes(kind)) return skip("unknown_type");
  const base = { source: "whatsapp" as const, scope: WHATSAPP.key, id, at: new Date(at).toISOString(), thread: "wa:" + ticket, text };
  // The customer has no sender number, an agent has one. Anything in between is not guessed. An agent we cannot match is still a person, but stays unnamed.
  if (m.sender_id == null) return m.status ? skip("direction_unclear") : { ...base, kind: "message", phone: who.phone, name: who.name };
  return positive(m.sender_id) ? { ...base, kind: "staff_message", staff_id: await ownerOf(Number(m.sender_id)) ?? undefined } : skip("direction_unclear");
}

export type HelloRead = { events: Incoming[]; seen: { id: string; at: string }[]; excluded: { id: string; reason: string }[]; review: number };
export async function readHello(http: HelloHttp, session: string, since: Date, ownerOf: (agent: number) => Promise<string | null> = async () => null): Promise<HelloRead> {
  const call = async (path: string, body?: unknown) => {
    const url = path.startsWith("https://") ? path : HELLO + path, method = body ? "POST" : "GET", data = body ? JSON.stringify(body) : undefined;
    if (!helloAllowed(method, url, data)) throw new Error("blocked_request");
    const r = await http(url, { method, headers: { "hello-session": session, "Content-Type": "application/json" }, body: data, redirect: "error" });
    if (r.status === 401 || r.status === 403) throw new Error("hello_permission_missing");
    if (!r.ok) throw new Error("hello_read_" + r.status);
    const d = await r.json();
    if (!object(d) || d.success === false || String(d.status).toLowerCase() === "failure") throw new Error("hello_format_unverified");
    return d;
  };
  const events = new Map<string, Incoming>(), excluded = new Map<string, string>(), tickets = new Map<number, Record<string, any>>(); let review = 0;
  for (const type of TYPES) for (let page = 0; ; page++) {
    const rows = (await call(listUrl(type, page * PAGE))).chat_channels;
    if (!Array.isArray(rows) || rows.some((c) => !object(c) || !positive(c.id))) throw new Error("hello_format_unverified");
    // The preview in the list only says when something last happened. It is never used as a message.
    for (const c of rows) { if (!oursInList(c)) continue; const last = helloTime(c.last_message?.timetoken); if (last == null || last >= since.getTime()) tickets.set(Number(c.id), c); }
    if (rows.length < PAGE) break;
    if (page + 1 === PAGES) throw new Error("hello_page_gap");
  }
  if (tickets.size > MOST) throw new Error("hello_page_gap");
  for (const [id, row] of tickets) {
    const t = await call(`/v3/pubnub-channels/${id}`), binding = Number(t.id) !== id || typeof t.channel !== "string" || !t.channel || (row.channel != null && row.channel !== t.channel) ? "binding_conflict" : whatsappBinding(t);
    // Ours in the list but not on its own record: nothing is read or kept, and coverage becomes partial.
    if (binding !== "ok") { review++; continue; }
    if (t.is_deleted || t.is_blocked) continue;
    const history = (await call("/v3/get-history/", { channel: t.channel, origin: "whatsapp", start_from: 1, page_size: HISTORY })).data?.data;
    if (!Array.isArray(history) || history.some((h) => !object(h) || h.channel !== t.channel)) throw new Error("hello_format_unverified");
    const owner = t.assignee_type === "agent" && positive(t.assignee_id) ? await ownerOf(Number(t.assignee_id)) : null;
    let oldest = Infinity;
    for (const h of history) {
      const ev = await helloMessage(h, id, { phone: String(t.customer_number ?? "") || undefined, name: t.customer_name || undefined }, ownerOf), at = helloTime(h.timetoken)!;
      oldest = Math.min(oldest, at);
      if (at < since.getTime()) continue;
      if ("skip" in ev) { excluded.set(ev.id, ev.skip); if (["unknown_type", "direction_unclear"].includes(ev.skip)) review++; }
      else { if (ev.kind === "message") ev.owner_id = owner; events.set(ev.id, ev); }
    }
    // A full page that starts after the last good check may hide earlier messages: that is a gap to review, not a clean read.
    if (history.length >= HISTORY && oldest > since.getTime()) review++;
  }
  const all = [...events.values()].sort((a, b) => a.at.localeCompare(b.at)), out = [...excluded].map(([id, reason]) => ({ id, reason }));
  return { events: all, excluded: out, review, seen: [...all.map((e) => ({ id: e.id, at: e.at })), ...out.map((x) => ({ id: x.id, at: since.toISOString() }))] };
}
