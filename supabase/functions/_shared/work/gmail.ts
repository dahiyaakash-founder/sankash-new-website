// Read-only reader for a company-controlled, group-only feed of the three Google Groups, through the Lovable connector gateway.
// NOT CONNECTED: no separately authorised, verified group-only feed exists. It never queries an employee, shared staff, executive or personal mailbox. Nothing here runs until a source is connected and enabled.
// It reads message headers and text parts for restrictive classification before any storage. It never downloads attachments, and cannot send, draft, label or change settings.
import type { Incoming } from "./engine.ts";
import { groupKey, groupProof } from "./scope.ts";

export const GATEWAY = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";
export const BATCH = "https://connector-gateway.lovable.dev/google_mail/batch/gmail/v1";
const HEADERS = ["From", "To", "Cc", "Delivered-To", "X-Original-To", "List-Id", "Subject", "Date", "Message-ID", "In-Reply-To", "References", "Auto-Submitted", "Precedence", "Authentication-Results", "X-Original-Sender"];
const FULL_FIELDS = "id,threadId,internalDate,snippet,payload(headers,mimeType,body(data),parts(mimeType,body(data),parts(mimeType,body(data))))";
const PART = /^GET \/gmail\/v1\/users\/me\/messages\/[A-Za-z0-9_-]{6,64}\?format=metadata(&metadataHeaders=[A-Za-z-]+)+ HTTP\/1\.1$/;
export type Http = (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect: "error" }) => Promise<Response>;

// The only requests this reader can make. Anything else is refused before it leaves.
export function allowed(method: string, url: string, body?: string): boolean {
  if (method === "GET") return /^https:\/\/connector-gateway\.lovable\.dev\/google_mail\/gmail\/v1\/users\/me\/(profile|messages|history)(\?[^#]*)?$/.test(url) && !body;
  if (method !== "POST" || url !== BATCH || !body) return false;
  const lines = body.split("\r\n").filter((l) => /^[A-Z]+ \S+ HTTP\//.test(l));
  return lines.length > 0 && lines.length <= 50 && lines.every((l) => PART.test(l) || /^GET \/gmail\/v1\/users\/me\/messages\/[A-Za-z0-9_-]{6,64}\?format=full&fields=/.test(l) && l.endsWith("&fields=" + encodeURIComponent(FULL_FIELDS) + " HTTP/1.1"));
}
export function reader(http: Http, lovableKey: string, connectionKey: string) {
  const auth = { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": connectionKey };
  const call = async (method: string, url: string, headers: Record<string, string> = {}, body?: string) => {
    if (!allowed(method, url, body)) throw new Error("blocked_request");
    return await http(url, { method, headers: { ...auth, ...headers }, body, redirect: "error" });
  };
  const json = async (url: string) => {
    const r = await call("GET", url);
    if (!r.ok) throw Object.assign(new Error("gmail_" + r.status), { status: r.status });
    return await r.json();
  };
  async function metadata(ids: string[], full = false): Promise<{ ok: any[]; failed: number }> {
    const out: any[] = []; let failed = 0;
    for (let i = 0; i < ids.length; i += 50) {
      const boundary = "batch_" + crypto.randomUUID();
      const body = ids.slice(i, i + 50).map((id) => `--${boundary}\r\nContent-Type: application/http\r\n\r\nGET /gmail/v1/users/me/messages/${id}?${full ? "format=full&fields=" + encodeURIComponent(FULL_FIELDS) : "format=metadata" + HEADERS.map((h) => "&metadataHeaders=" + h).join("")} HTTP/1.1\r\n\r\n`).join("") + `--${boundary}--`;
      const r = await call("POST", BATCH, { "Content-Type": `multipart/mixed; boundary=${boundary}` }, body);
      const type = r.headers.get("content-type") ?? "", b = /boundary="?([^";]+)"?/.exec(type)?.[1];
      if (!r.ok || !type.startsWith("multipart/mixed") || !b) throw Object.assign(new Error("gmail_batch_" + r.status), { status: r.status });
      for (const part of (await r.text()).split("--" + b).slice(1, -1)) {
        const status = Number(/HTTP\/1\.1 (\d{3})/.exec(part)?.[1]), at = part.indexOf("{");
        try { if (status >= 200 && status < 300 && at >= 0) out.push(JSON.parse(part.slice(at, part.lastIndexOf("}") + 1))); else failed++; } catch { failed++; }
      }
    }
    return { ok: out, failed };
  }
  // Aggregate-only health check: mailbox reachable and how many messages it holds. Stores and returns no content.
  async function health() {
    const p = await json(`${GATEWAY}/users/me/profile`);
    return { reachable: true, messages_total: Number(p.messagesTotal ?? 0) };
  }
  return { json, metadata, health };
}

const addresses = (v: string | undefined): string[] => (v ?? "").toLowerCase().match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
const header = (m: any, name: string): string | undefined => m?.payload?.headers?.find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value;
const msgId = (v: string | undefined) => /<([^>]+)>/.exec(v ?? "")?.[1]?.toLowerCase();

// Text only, no attachment downloads or HTML execution. Prefer plain text; quoted text stays available to the claims classifier.
function textParts(p: any): string {
  if (!p) return "";
  const decode = (v: string) => { try { return new TextDecoder().decode(Uint8Array.from(atob(v.replace(/-/g,"+").replace(/_/g,"/")), c => c.charCodeAt(0))); } catch { return ""; } };
  if (p.mimeType === "text/plain" && p.body?.data) return decode(p.body.data);
  const parts = (p.parts ?? []).map(textParts).filter(Boolean);
  if (parts.length) return parts.join("\n");
  if (p.mimeType === "text/html" && p.body?.data) return decode(p.body.data).replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&");
  return "";
}

export type Normalised = { event?: Incoming; excluded?: { id: string; reason: string }; at: string; id: string };
// Turns one Gmail metadata record into an event, or says why it is left out. The sender address is never treated as permission for anything.
export function normalise(m: any, _feed: string, activation: Date): Normalised {
  const at = new Date(Number(m.internalDate ?? 0)).toISOString();
  const mid = msgId(header(m, "Message-ID")), id = mid ? "mid:" + mid : "gid:" + m.id;
  const to = addresses(header(m, "To")), cc = addresses(header(m, "Cc"));
  const delivered = [...addresses(header(m, "Delivered-To")), ...addresses(header(m, "X-Original-To"))];
  const list = (header(m, "List-Id") ?? "").toLowerCase();
  // Only a provable delivery through one of the three exact groups is accepted. Being addressed or copied to a group, or
  // sitting in any mailbox, is not proof; such a message is left out with nothing kept but its id.
  const group = groupProof(header(m, "List-Id")), scope = groupKey(group);
  if (!group || !scope) return { excluded: { id, reason: "no_group_proof" }, at, id };
  if (new Date(at) < activation) return { excluded: { id, reason: "before_activation" }, at, id };
  const from = header(m, "From") ?? "", refs = (header(m, "References") ?? "").match(/<[^>]+>/g);
  const root = msgId(refs?.[0]) ?? msgId(header(m, "In-Reply-To")) ?? mid ?? String(m.threadId ?? m.id);
  // A reply to the customer counts only with trusted evidence (the company domain authenticated by the receiving server) and a
  // link to an earlier message. It is recorded as a human reply by the team, never attributed to a person from the sender address.
  // Groups can rewrite From to the group's own address; the original sender header then names who wrote. A group address is never a person.
  const sender = addresses(header(m, "X-Original-Sender"))[0] ?? addresses(from)[0] ?? "";
  const company = sender.endsWith("@sankash.in") && !groupKey(sender), threaded = !!(refs?.length || msgId(header(m, "In-Reply-To")));
  const auth = header(m, "Authentication-Results") ?? "", trusted = /\bdmarc=pass\b/i.test(auth) && /\bheader\.from=sankash\.in\b/i.test(auth);
  if (company && threaded && !trusted) return { excluded: { id, reason: "reply_unverified" }, at, id };
  const reply = company && threaded && trusted;
  return { at, id, event: {
    source: "gmail", scope, id, at, kind: reply ? "staff_message" : "message", thread: "gm:" + root, mailbox: group, to: [...to, ...delivered], cc, list_id: list || undefined,
    from, email: reply || groupKey(sender) ? undefined : sender || undefined, name: reply ? undefined : from.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || undefined,
    subject: header(m, "Subject"), text: textParts(m.payload) || String(m.snippet ?? ""), auto_submitted: header(m, "Auto-Submitted"), precedence: header(m, "Precedence"),
  } };
}

export type MailSync = { events: Incoming[]; excluded: { id: string; reason: string }[]; seen: { id: string; at: string }[]; cursor: string | null; gap_from: string | null; rescanned: boolean; failed: number };
// One bounded, incremental read. The cursor only moves when every page was read, so a failed run is retried from the same place.
export async function syncMailbox(r: ReturnType<typeof reader>, src: { address: string; cursor: string | null; activation_at: string }, now: Date, maxPages = 5): Promise<MailSync> {
  const activation = new Date(src.activation_at), ids = new Set<string>();
  type Position = { history: string | null; page: string; mode: "history" | "list"; baseline?: string; from?: string; gap?: string };
  let pos: Position = { history: src.cursor, page: "", mode: src.cursor ? "history" : "list" };
  if (src.cursor?.startsWith("{")) { try { pos = JSON.parse(src.cursor); } catch { throw new Error("invalid_cursor"); } }
  let cursor = pos.history, gap_from: string | null = pos.gap ?? null, rescanned = !!pos.gap;
  // Snapshot history before initial listing so arrivals during pagination are read on the next history pass, not missed.
  let baseline = pos.baseline;
  if (pos.mode === "list" && !baseline) baseline = String((await r.json(`${GATEWAY}/users/me/profile`)).historyId ?? "");
  let complete = true, nextPage = "";
  const listSince = async (since: Date) => {
    let page = pos.mode === "list" ? pos.page : "";
    for (let i = 0; i < maxPages; i++) {
      const res = await r.json(`${GATEWAY}/users/me/messages?maxResults=100&q=${encodeURIComponent("after:" + Math.floor(since.getTime() / 1000))}${page ? "&pageToken=" + encodeURIComponent(page) : ""}`);
      for (const m of res.messages ?? []) ids.add(m.id);
      if (!res.nextPageToken) { nextPage = ""; return true; }
      page = String(res.nextPageToken); nextPage = page;
    }
    return false;
  };
  if (pos.mode === "history" && cursor) {
    try {
      let page = pos.page;
      for (let i = 0; ; i++) {
        const res = await r.json(`${GATEWAY}/users/me/history?startHistoryId=${encodeURIComponent(cursor)}&historyTypes=messageAdded&maxResults=100${page ? "&pageToken=" + encodeURIComponent(page) : ""}`);
        for (const h of res.history ?? []) for (const a of h.messagesAdded ?? []) ids.add(a.message.id);
        if (!res.nextPageToken) { cursor = String(res.historyId ?? cursor); break; }
        page = String(res.nextPageToken); nextPage = page;
        if (i + 1 >= maxPages) { complete = false; break; }
      }
    } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e;
      const since = new Date(Math.max(activation.getTime(), now.getTime() - 7 * 86400000));
      gap_from = since.toISOString(); rescanned = true; cursor = null;
      baseline = String((await r.json(`${GATEWAY}/users/me/profile`)).historyId ?? "");
      pos = { history: null, page: "", mode: "list", from: since.toISOString(), gap: gap_from };
      complete = await listSince(since);
    }
  } else complete = await listSince(new Date(pos.from ?? src.activation_at));
  const meta = await r.metadata([...ids], true);
  const all = meta.ok.map((m) => normalise(m, src.address, activation)).sort((a, b) => a.at.localeCompare(b.at));
  let saved: string | null = src.cursor;
  if (!meta.failed) {
    if (complete) saved = cursor || baseline || null;
    else saved = JSON.stringify({ ...pos, baseline, page: nextPage, gap: gap_from ?? undefined });
  }
  return { events: all.filter((n) => n.event).map((n) => n.event!), excluded: all.filter((n) => n.excluded).map((n) => n.excluded!),
    seen: all.map((n) => ({ id: n.id, at: n.at })), cursor: saved, gap_from, rescanned, failed: meta.failed };
}
