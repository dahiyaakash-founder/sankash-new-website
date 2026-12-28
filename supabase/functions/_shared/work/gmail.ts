// Read-only reader for copies delivered through the three Google Groups, using the one owner-approved company account as transport.
// The account is a transport, never a source: only mail a group stamped is ever kept, counted or logged, and the account is never named outside this file.
// The connection is linked and verified, but nothing here runs until each source and the worker are separately enabled.
// Order for every sync: exact account check, group-only search, delivery-proof header alone, then the text of proven messages. No history feed,
// mailbox scan, thread read, attachment, send, draft, label or settings call exists.
import type { Incoming } from "./engine.ts";
import { SOURCES, groupKey, groupProof } from "./scope.ts";

export const GATEWAY = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";
export const BATCH = "https://connector-gateway.lovable.dev/google_mail/batch/gmail/v1";
const TRANSPORT = "akash@sankash.in"; // server-only; never put in a result, error, log or stored row
const PROFILE = `${GATEWAY}/users/me/profile?fields=emailAddress`;
const LIST_FIELDS = "messages(id),nextPageToken", ID = /^[A-Za-z0-9_-]{6,64}$/;
const TEXT = "mimeType,filename,body(data)";
const FULL_FIELDS = `id,internalDate,payload(headers,${TEXT},parts(${TEXT},parts(${TEXT},parts(${TEXT},parts(${TEXT})))))`;
const PROOF = "?format=metadata&metadataHeaders=List-Id&fields=" + encodeURIComponent("id,payload(headers)");
const FULL = "?format=full&fields=" + encodeURIComponent(FULL_FIELDS);
const QUERIES = SOURCES.filter((s) => s.kind === "gmail").map((s) => `list:${s.identity}`);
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
    const p = new URL(url).searchParams, keys = [...p.keys()], q = /^(list:\S+) after:\d{9,11} before:\d{9,11}$/.exec(p.get("q") ?? "");
    return !!q && QUERIES.includes(q[1]) && p.get("fields") === LIST_FIELDS && p.get("maxResults") === "100"
      && new Set(keys).size === keys.length && keys.every((k) => ["q", "fields", "maxResults", "pageToken"].includes(k));
  }
  if (method !== "POST" || url !== BATCH || !body) return false;
  const lines = body.split("\r\n").filter((l) => /\sHTTP\/\d/.test(l));
  return lines.length > 0 && lines.length <= 50 && lines.every((l) => {
    const m = /^GET \/gmail\/v1\/users\/me\/messages\/([^/?\s]+)(\?\S+) HTTP\/1\.1$/.exec(l);
    return !!m && ID.test(m[1]) && (m[2] === PROOF || m[2] === FULL);
  });
}
export function reader(http: Http, lovableKey: string, connectionKey: string) {
  const auth = { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": connectionKey };
  let verified = false;
  const call = async (method: string, url: string, headers: Record<string, string> = {}, body?: string) => {
    if (!allowed(method, url, body) || (!verified && url !== PROFILE)) throw new Error("blocked_request");
    return await http(url, { method, headers: { ...auth, ...headers }, body, redirect: "error" });
  };
  const json = async (url: string) => {
    const r = await call("GET", url);
    if (!r.ok) throw Object.assign(new Error("gmail_" + r.status), { status: r.status });
    return await r.json();
  };
  // Must pass before every sync. A missing or different account stops everything before any search, without saying which account it was.
  async function verifyAccount() {
    verified = false;
    if ((await json(PROFILE))?.emailAddress !== TRANSPORT) throw new Error("connection_unverified");
    verified = true;
  }
  async function list(group: string, from: number, to: number, page: string): Promise<{ ids: string[]; next: string }> {
    const q = new URLSearchParams({ q: `list:${group} after:${from} before:${to}`, fields: LIST_FIELDS, maxResults: "100", ...(page ? { pageToken: page } : {}) });
    const res = await json(`${GATEWAY}/users/me/messages?${q}`), ids = (res.messages ?? []).map((m: any) => m?.id);
    if (!ids.every((id: unknown) => typeof id === "string" && ID.test(id))) throw new Error("gmail_format_unverified");
    return { ids, next: String(res.nextPageToken ?? "") };
  }
  // Every requested id must come back exactly once. An id that was not asked for is dropped; one that did not come back is a failure to retry.
  async function get(ids: string[], what: "proof" | "full"): Promise<{ ok: any[]; failed: number; gone: number }> {
    const out: any[] = []; let failed = 0, gone = 0;
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50), waiting = new Set(chunk), boundary = "batch_" + crypto.randomUUID(); let missing = 0;
      const body = chunk.map((id) => `--${boundary}\r\nContent-Type: application/http\r\n\r\nGET /gmail/v1/users/me/messages/${id}${what === "full" ? FULL : PROOF} HTTP/1.1\r\n\r\n`).join("") + `--${boundary}--`;
      const r = await call("POST", BATCH, { "Content-Type": `multipart/mixed; boundary=${boundary}` }, body);
      const type = r.headers.get("content-type") ?? "", b = /boundary="?([^";]+)"?/.exec(type)?.[1];
      if (!r.ok) throw new Error("gmail_batch_" + r.status);
      if (!type.startsWith("multipart/mixed") || !b) throw new Error("gmail_format_unverified");
      for (const part of (await r.text()).split("--" + b).slice(1)) {
        const status = Number(/HTTP\/[\d.]+ (\d{3})/.exec(part)?.[1]), at = part.indexOf("{");
        if (status === 404) { missing++; continue; } // deleted since the search
        if (!(status >= 200 && status < 300) || at < 0) continue;
        try { const m = JSON.parse(part.slice(at, part.lastIndexOf("}") + 1)); if (waiting.delete(m?.id)) out.push(m); } catch { /* counted as failed below */ }
      }
      missing = Math.min(missing, waiting.size); gone += missing; failed += waiting.size - missing;
    }
    return { ok: out, failed, gone };
  }
  return { verifyAccount, list, get };
}

const addresses = (v: string | undefined): string[] => (v ?? "").toLowerCase().match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
const header = (m: any, name: string): string | undefined => m?.payload?.headers?.find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value;
// The group's own stamp, once, naming exactly this group. Absent, repeated, wrong or look-alike stamps prove nothing.
const listIds = (m: any): string[] => (m?.payload?.headers ?? []).filter((h: any) => String(h.name).toLowerCase() === "list-id").map((h: any) => String(h.value));
const proven = (m: any, group: string) => { const ids = listIds(m); return ids.length === 1 && groupProof(ids[0]) === group; };
const conflicting = (m: any) => { const ids = listIds(m); return ids.length > 1 && ids.some((v) => groupProof(v)); };
const msgId = (v: string | undefined) => /<([^>]+)>/.exec(v ?? "")?.[1]?.toLowerCase();

// Text only, no attachment downloads or HTML execution. Prefer plain text; quoted text stays available to the claims classifier.
function textParts(p: any): string {
  if (!p || p.filename || String(p.mimeType).startsWith("message/")) return ""; // photos, files and attached emails are never read
  const decode = (v: string) => { try { return new TextDecoder().decode(Uint8Array.from(atob(v.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0))); } catch { return ""; } };
  if (p.mimeType === "text/plain" && p.body?.data) return decode(p.body.data);
  const parts = (p.parts ?? []).map(textParts).filter(Boolean);
  if (parts.length) return parts.join("\n");
  if (p.mimeType === "text/html" && p.body?.data) return decode(p.body.data).replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&");
  return "";
}

export type Normalised = { event?: Incoming; excluded?: { id: string; reason: string }; at: string; id: string };
// Turns one proven group message into an event, or says why it is left out. Returns null, with nothing kept, when the message does not prove
// delivery through this exact group. The sender address is never treated as permission for anything.
export function normalise(m: any, group: string, activation: Date): Normalised | null {
  const scope = groupKey(group);
  if (!scope || !proven(m, group)) return null;
  const at = new Date(Number(m.internalDate ?? 0)).toISOString();
  const mid = msgId(header(m, "Message-ID")), id = mid ? "mid:" + mid : "gid:" + m.id;
  if (new Date(at) < activation) return { excluded: { id, reason: "before_activation" }, at, id };
  const to = addresses(header(m, "To")), cc = addresses(header(m, "Cc"));
  const from = header(m, "From") ?? "", refs = (header(m, "References") ?? "").match(/<[^>]+>/g);
  const root = msgId(refs?.[0]) ?? msgId(header(m, "In-Reply-To")) ?? mid ?? String(m.id);
  // Groups can rewrite From to the group's own address; the original sender header then names who wrote. A group address is never a person.
  const shown = addresses(from)[0] ?? "", rewritten = !!groupKey(shown), sender = rewritten ? addresses(header(m, "X-Original-Sender"))[0] ?? "" : shown;
  // A team reply counts only when the receiving server authenticated the company domain for the visible sender and it links to an earlier message.
  // On a rewritten copy that check vouches for the group, not the writer, so it proves nothing. The engine then checks it was addressed to the requester.
  const company = sender.endsWith("@sankash.in") && !groupKey(sender), threaded = !!(refs?.length || msgId(header(m, "In-Reply-To")));
  const auth = header(m, "Authentication-Results") ?? "", trusted = !rewritten && /\bdmarc=pass\b/i.test(auth) && /\bheader\.from=sankash\.in\b/i.test(auth);
  if (company && threaded && !trusted) return { excluded: { id, reason: "reply_unverified" }, at, id };
  const reply = company && threaded, text = textParts(m.payload), auto = header(m, "Auto-Submitted");
  const automatic = !!(auto && !/^no\b/i.test(auto.trim())) || !!header(m, "X-Autoreply") || /\b(this is an? (automated|automatic|auto[\s-]?generated)|auto[\s-]?generated (e-?mail|message|reply)|do not reply to this)/i.test(text);
  const hidden = reply || !sender || !!groupKey(sender) || sender === TRANSPORT;
  return { at, id, event: {
    source: "gmail", scope, id, at, kind: reply ? automatic ? "auto_message" : "staff_message" : "message", thread: "gm:" + root, mailbox: group, to, cc, list_id: listIds(m)[0].toLowerCase(),
    from: sender === TRANSPORT ? undefined : from, email: hidden ? undefined : sender, name: reply || sender === TRANSPORT ? undefined : from.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || undefined,
    subject: header(m, "Subject"), text, auto_submitted: auto, precedence: header(m, "Precedence"),
  } };
}

export type MailSync = { events: Incoming[]; excluded: { id: string; reason: string }[]; seen: { id: string; at: string }[]; cursor: string | null; complete: boolean; review: number; failed: number };
const OVERLAP = 6 * 3600, SPAN = 7 * 86400; // seconds: re-read for late mail, and the longest single search window
type Position = { v: 1; through: number | null; from?: number; to?: number; page?: string };
function position(cursor: string | null): Position {
  try {
    const p = JSON.parse(cursor ?? ""), n = (x: unknown) => Number.isSafeInteger(x) && (x as number) > 0;
    if (p?.v === 1 && (p.through === null || n(p.through)) && (p.from === undefined || (n(p.from) && n(p.to) && p.from < p.to && typeof p.page === "string"))) return p;
  } catch { /* no usable position */ }
  return { v: 1, through: null }; // start again from activation; already captured messages are recognised by id
}
// One bounded read of one group. Fixed time windows overlap, so late mail is picked up and repeats are recognised by id.
// The position only moves when everything read so far was read in full; a failed run is repeated from the same place.
export async function syncMailbox(r: ReturnType<typeof reader>, src: { address: string; cursor: string | null; activation_at: string }, now: Date, maxPages = 5): Promise<MailSync> {
  if (!groupKey(src.address)) throw new Error("out_of_scope_source");
  await r.verifyAccount();
  const activation = new Date(src.activation_at), first = Math.floor(activation.getTime() / 1000) - 1, end = Math.floor(now.getTime() / 1000), ids = new Set<string>();
  if (!Number.isFinite(first)) throw new Error("not_connected");
  let pos = position(src.cursor), complete = false, restarted = false;
  for (let i = 0; i < maxPages && !complete; i++) {
    if (pos.from === undefined) {
      const from = Math.max(first, (pos.through ?? first) - OVERLAP);
      if (from >= end) { complete = true; break; }
      pos = { v: 1, through: pos.through, from, to: Math.min(end, from + SPAN), page: "" };
    }
    let res: { ids: string[]; next: string };
    try { res = await r.list(src.address, pos.from!, pos.to!, pos.page!); }
    catch (e) {
      // A page position the provider no longer accepts: read this same window again from its first page, once.
      if ((e as { status?: number }).status !== 400 || !pos.page || restarted) throw e;
      restarted = true; pos.page = ""; continue;
    }
    res.ids.forEach((id) => ids.add(id));
    if (res.next && res.next === pos.page) throw new Error("gmail_page_gap");
    if (res.next) pos.page = res.next;
    else { complete = pos.to! >= end; pos = { v: 1, through: pos.to! }; }
  }
  // Proof first: anything that is not proven group mail is dropped here, id included, before its text is ever requested.
  const proof = await r.get([...ids], "proof"), approved = proof.ok.filter((m) => proven(m, src.address)).map((m) => m.id as string);
  const full = await r.get(approved, "full"), failed = proof.failed + full.failed;
  const all = full.ok.map((m) => normalise(m, src.address, activation)).filter((n): n is Normalised => !!n).sort((a, b) => a.at.localeCompare(b.at));
  return { events: all.filter((n) => n.event).map((n) => n.event!), excluded: all.filter((n) => n.excluded).map((n) => n.excluded!), seen: all.map((n) => ({ id: n.id, at: n.at })),
    cursor: failed ? src.cursor : JSON.stringify(pos), complete, review: proof.ok.filter(conflicting).length + proof.gone + full.gone, failed };
}
