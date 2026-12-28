// Read-only reader for mail of the three SanKash groups, through the one owner-approved connection. The account address is used only for the check below and
// is never put in a result, error, log or stored row. Direct mail is never asked for: every search names the three groups and starts at 1 December 2026.
// Order for every sync: exact account check, one fixed search per time window, then headers and text of those messages, in memory only. Each message must then
// show a group in its own To, Cc, List-Id or Delivered-To header and a time in range, or it is dropped unread and uncounted.
// No conversation, history feed, attachment, send, draft, label, read-state or settings call exists.
import type { Incoming } from "./engine.ts";
import { GROUPS, START, groupKey, groupProof } from "./scope.ts";
import { stripQuoted } from "./classify.ts";
import { triage } from "./triage.ts";

export const GATEWAY = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";
export const BATCH = "https://connector-gateway.lovable.dev/google_mail/batch/gmail/v1";
const TRANSPORT = "akash@sankash.in"; // server-only; never put in a result, error, log or stored row
const PROFILE = `${GATEWAY}/users/me/profile?fields=emailAddress`;
const LIST_FIELDS = "messages(id),nextPageToken", ID = /^[A-Za-z0-9_-]{6,64}$/;
const TEXT = "mimeType,filename,body(data)";
const FULL_FIELDS = `id,threadId,labelIds,internalDate,payload(headers,${TEXT},parts(${TEXT},parts(${TEXT},parts(${TEXT},parts(${TEXT})))))`;
const FULL = "?format=full&fields=" + encodeURIComponent(FULL_FIELDS);
const LIST_PAGE = 100; // ids per search page
const QUERY = `{${GROUPS.flatMap((g) => ["to", "cc", "list", "deliveredto"].map((o) => `${o}:${g.identity}`)).join(" ")}} -in:drafts -in:chats`; // fixed; spam and trash are left out by the provider unless asked for, and asking for them is refused below
export type Http = (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect: "error" }) => Promise<Response>;

// The one owner-approved connection. The name is fixed: no setting picks another, and a second Gmail connection (…_1) is never used instead.
export function credentials(env: (name: string) => string | undefined): { lovableKey: string; connectionKey: string } | null {
  const lovableKey = env("LOVABLE_API_KEY"), connectionKey = env("GOOGLE_MAIL_API_KEY");
  return lovableKey && connectionKey ? { lovableKey, connectionKey } : null;
}
// The only requests this reader can make. Anything else is refused before it leaves.
export function allowed(method: string, url: string, body?: string): boolean {
  if (method === "GET") {
    if (body) return false;
    if (url === PROFILE) return true;
    if (!url.startsWith(`${GATEWAY}/users/me/messages?`) || url.includes("#")) return false;
    const p = new URL(url).searchParams, keys = [...p.keys()], q = /^(.*) after:(\d{9,11}) before:\d{9,11}$/.exec(p.get("q") ?? "");
    return !!q && q[1] === QUERY && Number(q[2]) >= START / 1000 - 1 && p.get("fields") === LIST_FIELDS && p.get("maxResults") === String(LIST_PAGE)
      && new Set(keys).size === keys.length && keys.every((k) => ["q", "fields", "maxResults", "pageToken"].includes(k));
  }
  if (method !== "POST" || url !== BATCH || !body) return false;
  const lines = body.split("\r\n").filter((l) => /\sHTTP\/\d/.test(l));
  return lines.length > 0 && lines.length <= 50 && lines.every((l) => {
    const m = /^GET \/gmail\/v1\/users\/me\/messages\/([^/?\s]+)(\?\S+) HTTP\/1\.1$/.exec(l);
    return !!m && ID.test(m[1]) && m[2] === FULL;
  });
}
const rest = (turn: number) => new Promise<void>((done) => setTimeout(done, turn * 1500));
export function reader(http: Http, lovableKey: string, connectionKey: string, pause: (turn: number) => Promise<void> = rest) {
  const auth = { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": connectionKey };
  let verified = false;
  const call = async (method: string, url: string, headers: Record<string, string> = {}, body?: string) => {
    if (!allowed(method, url, body) || (!verified && url !== PROFILE)) throw new Error("blocked_request");
    return await http(url, { method, headers: { ...auth, ...headers }, body, redirect: "error" });
  };
  const json = async (url: string) => {
    const r = await call("GET", url);
    if (!r.ok) throw Object.assign(new Error("gmail_" + r.status), { status: r.status });
    return r.status === 204 ? {} : await r.json(); // nothing found comes back as an empty answer
  };
  // Must pass before every sync. A missing or different account stops everything before any search, without saying which account it was.
  async function verifyAccount() {
    verified = false;
    if ((await json(PROFILE))?.emailAddress !== TRANSPORT) throw new Error("connection_unverified");
    verified = true;
  }
  async function list(from: number, to: number, page: string): Promise<{ ids: string[]; next: string }> {
    const q = new URLSearchParams({ q: `${QUERY} after:${from} before:${to}`, fields: LIST_FIELDS, maxResults: String(LIST_PAGE), ...(page ? { pageToken: page } : {}) });
    const res = await json(`${GATEWAY}/users/me/messages?${q}`), ids = (res.messages ?? []).map((m: any) => m?.id);
    if (ids.length > LIST_PAGE || !ids.every((id: unknown) => typeof id === "string" && ID.test(id))) throw new Error("gmail_format_unverified");
    return { ids, next: String(res.nextPageToken ?? "") };
  }
  // Every requested id must come back exactly once. An id that was not asked for is dropped; one that did not come back is a failure to retry.
  async function get(ids: string[]): Promise<{ ok: any[]; failed: number; gone: number }> {
    const step = 25;
    const out: any[] = []; let gone = 0, unnamed = 0; const waiting = new Set(ids);
    // Gmail turns some parts of a batch away when they arrive together. Those are asked for again, in smaller batches after a short pause, three times at most.
    for (let turn = 0; waiting.size && turn < 4; turn++) {
      if (turn) await pause(turn);
      unnamed = 0;
      const list = [...waiting], size = turn ? Math.min(step, 10) : step;
      for (let i = 0; i < list.length; i += size) {
        const chunk = list.slice(i, i + size), boundary = "batch_" + crypto.randomUUID();
        const body = chunk.map((id) => `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <${id}>\r\n\r\nGET /gmail/v1/users/me/messages/${id}${FULL} HTTP/1.1\r\n\r\n`).join("") + `--${boundary}--`;
        const r = await call("POST", BATCH, { "Content-Type": `multipart/mixed; boundary=${boundary}` }, body);
        const type = r.headers.get("content-type") ?? "", b = /boundary="?([^";]+)"?/.exec(type)?.[1];
        if (!r.ok) throw new Error("gmail_batch_" + r.status);
        if (!type.startsWith("multipart/mixed") || !b) throw new Error("gmail_format_unverified");
        for (const part of (await r.text()).split("--" + b).slice(1)) {
          const status = Number(/HTTP\/[\d.]+ (\d{3})/.exec(part)?.[1]), at = part.indexOf("{");
          if (status === 404) { const id = /content-id:\s*<response-([^>]+)>/i.exec(part)?.[1]; if (id && waiting.delete(id)) gone++; else if (!id) unnamed++; continue; } // deleted since the search
          if (!(status >= 200 && status < 300) || at < 0) continue;
          try { const m = JSON.parse(part.slice(at, part.lastIndexOf("}") + 1)); if (waiting.delete(m?.id)) out.push(m); } catch { /* asked for again, then counted as failed */ }
        }
      }
    }
    unnamed = Math.min(unnamed, waiting.size); gone += unnamed;
    const failed = waiting.size - unnamed;
    return { ok: out, failed, gone };
  }
  return { verifyAccount, list, get };
}

// Real addresses only: one written inside a display name ("support@…" <someone@else>) does not count.
const addresses = (v: string | undefined): string[] => (v ?? "").replace(/"(?:[^"\\]|\\.)*"/g, " ").split(/[,;]/).map((p) => (/<\s*([^<>\s]+)\s*>/.exec(p)?.[1] ?? p.trim()).toLowerCase()).filter((a) => /^[^\s@<>"()]+@[\w-]+(\.[\w-]+)+$/.test(a));
const headers = (m: any, name: string): string[] => (m?.payload?.headers ?? []).filter((h: any) => String(h.name).toLowerCase() === name).map((h: any) => String(h.value));
const header = (m: any, name: string): string | undefined => headers(m, name.toLowerCase())[0];
const msgId = (v: string | undefined) => /<([^>]+)>/.exec(v ?? "")?.[1]?.toLowerCase();

// Text only, no attachment downloads or HTML execution. Prefer plain text; quoted text stays available to the claims classifier.
const MOST_ENCODED = 400000; // base64 characters, a multiple of four
function textParts(p: any): string {
  if (!p || p.filename || String(p.mimeType).startsWith("message/")) return ""; // photos, files and attached emails are never read
  // Very long mail is cut: sorting looks at no more than the first 100,000 characters, and the rest only costs processing time.
  const decode = (v: string) => { try { const raw = atob(v.slice(0, MOST_ENCODED).replace(/-/g,"+").replace(/_/g,"/")), bytes = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i); return new TextDecoder().decode(bytes); } catch { return ""; } };
  if (p.mimeType === "text/plain" && p.body?.data) return decode(p.body.data);
  const parts = (p.parts ?? []).map(textParts).filter(Boolean);
  if (parts.length) return parts.join("\n");
  if (p.mimeType === "text/html" && p.body?.data) return decode(p.body.data).replace(/<(blockquote|div[^>]{0,80}(gmail_quote|OutlookMessageHeader|divRplyFwdMsg))/gi, "\n-----Original Message-----\n<$1").replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/gi, "\n").replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&");
  return "";
}

// Turns one message into an event with its local sorting result, or null when it is a draft, spam, trash or chat, was not
// sent to one of the three groups, or is from before 1 December 2026. An event that carries no business
// request is marked so and is dropped by the engine without a trace unless it continues a case we already have.
export function normalise(m: any, quiet: Date): Incoming | null {
  const labels: string[] = m.labelIds ?? [];
  if (labels.some((l) => ["DRAFT", "SPAM", "TRASH", "CHAT"].includes(l)) || !(Number(m.internalDate) >= START)) return null;
  const at = new Date(Number(m.internalDate)).toISOString(), mid = msgId(header(m, "Message-ID")), id = mid ? "mid:" + mid : "gid:" + m.id;
  const to = addresses(headers(m, "to").join(",")), cc = addresses(headers(m, "cc").join(",")), delivered = addresses(headers(m, "delivered-to").join(","));
  const stamps = [...new Set(headers(m, "list-id").map((v) => groupProof(v)).filter((v): v is NonNullable<typeof v> => !!v))];
  const groups = GROUPS.map((g) => g.identity).filter((g) => stamps.includes(g) || to.includes(g) || cc.includes(g) || delivered.includes(g));
  if (!groups.length) return null;
  // One label per message: the stamp when there is one, otherwise the first group it was addressed to.
  const mailbox = stamps.length === 1 ? stamps[0] : groups[0];
  const from = header(m, "From") ?? "", refs = (header(m, "References") ?? "").match(/<[^>]+>/g);
  const root = msgId(refs?.[0]) ?? msgId(header(m, "In-Reply-To")) ?? mid ?? String(m.id);
  // Groups can rewrite From to the group's own address; the original sender header then names who wrote. A group address is never a person.
  const shown = addresses(from)[0] ?? "", rewritten = !!groupKey(shown), sender = rewritten ? addresses(header(m, "X-Original-Sender"))[0] ?? "" : shown;
  // The team's own words: mail the connected account itself sent, or a colleague whose company domain the receiving server authenticated.
  // On a rewritten copy that check vouches for the group, not the writer, so it proves nothing. The engine then checks it was addressed to the requester.
  const sent = labels.includes("SENT") && sender === TRANSPORT, company = sender.endsWith("@sankash.in") && !groupKey(sender), threaded = !!(refs?.length || msgId(header(m, "In-Reply-To")));
  const auth = header(m, "Authentication-Results") ?? "", trusted = sent || (!rewritten && /\bdmarc=pass\b/i.test(auth) && /\bheader\.from=sankash\.in\b/i.test(auth));
  // The footer Google Groups adds to every copy is not part of the message.
  const text = textParts(m.payload).replace(/\n?(?:--\s*\n)?You received this message because you are subscribed to the Google Groups[\s\S]*$/i, ""), auto = header(m, "Auto-Submitted"), precedence = header(m, "Precedence");
  const automatic = !!(auto && !/^no\b/i.test(auto.trim())) || !!header(m, "X-Autoreply") || /\b(this is an? (automated|automatic|auto[\s-]?generated)|auto[\s-]?generated (e-?mail|message|reply)|do not reply to this)/i.test(stripQuoted(text));
  const reply = company && (threaded || sent), hidden = company || !sender || !!groupKey(sender);
  // Groups add their own unsubscribe and list headers, so only somebody else's unsubscribe link marks a mass mailing.
  const bulk = headers(m, "list-unsubscribe").some((v) => !/google/i.test(v));
  return { source: "gmail", scope: groupKey(mailbox)!, id, at, historic: new Date(at) < quiet, kind: reply ? automatic ? "auto_message" : "staff_message" : "message",
    thread: "gm:" + root, mailbox, to, cc, list_id: stamps[0], from: hidden ? undefined : from, email: hidden ? undefined : sender,
    name: company || (hidden && !rewritten) ? undefined : from.replace(/<[^>]*>/, "").replace(/ via .*$/i, "").replace(/["']/g, "").trim() || undefined,
    subject: header(m, "Subject"), text, auto_submitted: auto, precedence, unverified: company && threaded && !trusted, sent,
    triage: triage({ subject: header(m, "Subject"), text, from, groups, bulk, auto_submitted: auto, staff: company && !sent }, new Date(at)) };
}

export type MailSync = { events: Incoming[]; cursor: string | null; complete: boolean; failed: number; gone: number };
export type OlderSync = { events: Incoming[]; cursor: string | null; older: "reading" | "done" | "paused" };
const OVERLAP = 6 * 3600, RECHECK = 3600, SPAN = 7 * 86400; // seconds: late mail is looked for one hour back every run and six hours back once an hour
const FIRST = START / 1000 - 1; // the provider's "after" leaves this second out
const FRESH = 40, NEWEST = 12, OLDER = 20; // most messages opened in one run: new mail, the newest of them during a backlog, and earlier mail
export const LATE = 3600000; // found more than an hour after it was sent: filed quietly, without deadlines that would already be over
type Window = { from: number; to: number; page: string };
// through: new mail read up to here. old: the pass from 1 December read up to here. Version 3 starts both again; earlier positions covered other mail.
export type Position = { v: 3; through: number | null; open?: Window; old: number | null; done?: true };
const n = (x: unknown) => Number.isSafeInteger(x) && (x as number) > 0;
const windowOk = (w: any) => w === undefined || (n(w?.from) && n(w?.to) && w.from < w.to && typeof w.page === "string");
export function position(cursor: string | null): Position {
  try {
    const p = JSON.parse(cursor ?? "");
    if (p?.v === 3 && (p.through === null || n(p.through)) && (p.old === null || n(p.old)) && (p.done === undefined || p.done === true) && windowOk(p.open)) return p;
  } catch { /* no usable position */ }
  return { v: 3, through: null, old: null }; // start again; already captured messages are recognised by id
}
const starts = (src: { activation_at: string }, now: Date) => {
  const activation = new Date(src.activation_at).getTime();
  if (!Number.isFinite(activation)) throw new Error("not_connected");
  return { first: Math.max(FIRST, Math.floor(activation / 1000) - 1), quiet: new Date(Math.max(activation, now.getTime() - LATE)) };
};
const inOrder = (list: (Incoming | null)[]) => list.filter((e): e is Incoming => !!e).sort((a, b) => a.at.localeCompare(b.at)); // a request always comes before its reply
// Every id in a window. Ids are cheap. A window with more than five pages is halved until it fits; nothing in it is passed over.
async function listAll(r: ReturnType<typeof reader>, from: number, to: number): Promise<{ ids: string[]; to: number }> {
  for (let tries = 0; ; tries++) {
    const ids: string[] = []; let page = "", more = false;
    for (let i = 0; i < 5; i++) { const res = await r.list(from, to, page); ids.push(...res.ids); more = !!res.next; if (!more) break; if (res.next === page) throw new Error("gmail_page_gap"); page = res.next; }
    if (!more) return { ids: [...new Set(ids)], to };
    if (tries === 8 || to - from < 2) throw new Error("gmail_page_gap");
    to = from + Math.ceil((to - from) / 2);
  }
}
const lastSecond = (opened: any[]) => Math.max(0, ...opened.map((m) => Math.floor(Number(m.internalDate) / 1000))) - 1; // that second is read again next time
// New mail, one bounded read. Only a fixed number of messages is opened, oldest first, so a request is filed before its reply. During a backlog the
// newest few are opened as well, so today's mail never waits behind it.
// The position moves only past messages that were read in full. A failed part is repeated from the same place.
export async function syncMailbox(r: ReturnType<typeof reader>, src: { cursor: string | null; activation_at: string }, now: Date): Promise<MailSync> {
  await r.verifyAccount();
  const { first, quiet } = starts(src, now), end = Math.floor(now.getTime() / 1000), old = position(src.cursor);
  const back = old.through && Math.floor(old.through / 3600) === Math.floor(end / 3600) ? RECHECK : OVERLAP;
  const from = Math.max(first, old.open?.from ?? (old.through ?? first) - back);
  if (from >= end) return { events: [], cursor: JSON.stringify(old), complete: true, failed: 0, gone: 0 };
  const { ids, to } = await listAll(r, from, Math.min(end, from + SPAN));
  const behind = to < end || ids.length > FRESH;
  const newest = !behind ? [] : (to < end ? (await r.list(Math.max(first, end - OVERLAP), end, "")).ids : ids).slice(0, NEWEST);
  const take = new Set([...ids].reverse().slice(0, behind ? FRESH - NEWEST : FRESH)); // the provider lists newest first
  const got = await r.get([...new Set([...take, ...newest])]);
  let pos: Position = { ...old }; const complete = !got.failed && !behind;
  if (!got.failed) {
    delete pos.open;
    if (complete) pos.through = end;
    else {
      const next = ids.length <= take.size ? to - 1 : lastSecond(got.ok.filter((m) => take.has(m.id)));
      if (next <= from) throw new Error("gmail_page_gap");
      pos = { ...pos, open: { from: next, to: Math.max(end, next + 1), page: "" } };
    }
  }
  return { events: inOrder(got.ok.map((m) => normalise(m, quiet))), cursor: JSON.stringify(pos), complete, failed: got.failed, gone: got.gone };
}
// One pass from 1 December to now, oldest first, a few messages a run, only after the new mail of the same run is filed and saved. It has its own position,
// so it can neither delay new mail nor move past anything unread. Because it goes forward and runs on to the present, a request is always filed before its
// reply, also when new mail had already shown that reply on its own. A problem only pauses it.
export async function syncOlder(r: ReturnType<typeof reader>, src: { cursor: string | null; activation_at: string }, now: Date): Promise<OlderSync> {
  const old = position(src.cursor), from = Math.max(FIRST, old.old ?? FIRST), end = old.through;
  if (old.done) return { events: [], cursor: src.cursor, older: "done" };
  try {
    if (!end) throw new Error("not_ready");
    if (from >= end) return { events: [], cursor: JSON.stringify({ ...old, old: end, done: true }), older: "done" };
    const { quiet } = starts(src, now), { ids, to } = await listAll(r, from, Math.min(end, from + SPAN)), take = [...ids].reverse().slice(0, OLDER);
    const got = await r.get(take); if (got.failed) throw new Error("gmail_partial_read");
    const whole = ids.length <= take.length, next = !whole ? lastSecond(got.ok) : to < end ? to - 1 : end;
    if (next <= from) throw new Error("gmail_page_gap");
    const done = whole && to >= end;
    return { events: inOrder(got.ok.map((m) => normalise(m, quiet))), cursor: JSON.stringify({ ...old, old: next, ...(done ? { done } : {}) }), older: done ? "done" : "reading" };
  } catch { return { events: [], cursor: src.cursor, older: "paused" }; }
}
