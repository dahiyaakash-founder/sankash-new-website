// Read-only Gmail reader for the three shared mailboxes, through the Lovable connector gateway.
// NOT CONNECTED: no approved "SanKash Ops – Email intake" connection exists. Nothing here runs until a source is connected and enabled.
// It reads message headers and Gmail's short preview only. It never downloads bodies or attachments, and cannot send, draft, label or change settings.
import type { Incoming } from "./engine.ts";
import { MAILBOXES } from "./classify.ts";

export const GATEWAY = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";
export const BATCH = "https://connector-gateway.lovable.dev/google_mail/batch/gmail/v1";
const HEADERS = ["From", "To", "Cc", "Delivered-To", "X-Original-To", "List-Id", "Subject", "Date", "Message-ID", "In-Reply-To", "References", "Auto-Submitted", "Precedence"];
const PART = /^GET \/gmail\/v1\/users\/me\/messages\/[A-Za-z0-9_-]{6,64}\?format=metadata(&metadataHeaders=[A-Za-z-]+)+ HTTP\/1\.1$/;
export type Http = (url: string, init: { method: string; headers: Record<string, string>; body?: string; redirect: "error" }) => Promise<Response>;

// The only requests this reader can make. Anything else is refused before it leaves.
export function allowed(method: string, url: string, body?: string): boolean {
  if (method === "GET") return /^https:\/\/connector-gateway\.lovable\.dev\/google_mail\/gmail\/v1\/users\/me\/(profile|messages|history)(\?[^#]*)?$/.test(url) && !body;
  if (method !== "POST" || url !== BATCH || !body) return false;
  const lines = body.split("\r\n").filter((l) => /^[A-Z]+ \S+ HTTP\//.test(l));
  return lines.length > 0 && lines.length <= 50 && lines.every((l) => PART.test(l));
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
  async function metadata(ids: string[]): Promise<{ ok: any[]; failed: number }> {
    const out: any[] = []; let failed = 0;
    for (let i = 0; i < ids.length; i += 50) {
      const boundary = "batch_" + crypto.randomUUID();
      const body = ids.slice(i, i + 50).map((id) => `--${boundary}\r\nContent-Type: application/http\r\n\r\nGET /gmail/v1/users/me/messages/${id}?format=metadata${HEADERS.map((h) => "&metadataHeaders=" + h).join("")} HTTP/1.1\r\n\r\n`).join("") + `--${boundary}--`;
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

const addresses = (v: string | undefined) => (v ?? "").toLowerCase().match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
const header = (m: any, name: string): string | undefined => m?.payload?.headers?.find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value;
const msgId = (v: string | undefined) => /<([^>]+)>/.exec(v ?? "")?.[1]?.toLowerCase();

export type Normalised = { event?: Incoming; excluded?: { id: string; reason: string }; at: string; id: string };
// Turns one Gmail metadata record into an event, or says why it is left out. The sender address is never treated as permission for anything.
export function normalise(m: any, mailbox: string, activation: Date): Normalised {
  const at = new Date(Number(m.internalDate ?? 0)).toISOString();
  const mid = msgId(header(m, "Message-ID")), id = mid ? "mid:" + mid : "gid:" + m.id;
  const to = addresses(header(m, "To")), cc = addresses(header(m, "Cc"));
  const delivered = [...addresses(header(m, "Delivered-To")), ...addresses(header(m, "X-Original-To"))];
  const list = (header(m, "List-Id") ?? "").toLowerCase();
  const tracked = Object.keys(MAILBOXES);
  // Exact original recipient, or the verified list identity. A message that merely sits in the mailbox is not enough.
  const hit = tracked.filter((a) => to.includes(a) || cc.includes(a) || delivered.includes(a) || list.includes(a.replace("@", ".")));
  if (!hit.length) return { excluded: { id, reason: "unrelated" }, at, id };
  if (new Date(at) < activation) return { excluded: { id, reason: "before_activation" }, at, id };
  const from = header(m, "From") ?? "", refs = (header(m, "References") ?? "").match(/<[^>]+>/g);
  const root = msgId(refs?.[0]) ?? msgId(header(m, "In-Reply-To")) ?? mid ?? String(m.threadId ?? m.id);
  return { at, id, event: {
    source: "gmail", id, at, kind: "message", thread: "gm:" + root, mailbox: hit.includes(mailbox) ? mailbox : hit[0], to: [...to, ...delivered], cc, list_id: list || undefined,
    from, email: addresses(from)[0], name: from.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || undefined,
    subject: header(m, "Subject"), text: String(m.snippet ?? ""), auto_submitted: header(m, "Auto-Submitted"), precedence: header(m, "Precedence"),
  } };
}

export type MailSync = { events: Incoming[]; excluded: { id: string; reason: string }[]; seen: { id: string; at: string }[]; cursor: string | null; gap_from: string | null; rescanned: boolean; failed: number };
// One bounded, incremental read. The cursor only moves when every page was read, so a failed run is retried from the same place.
export async function syncMailbox(r: ReturnType<typeof reader>, src: { address: string; cursor: string | null; activation_at: string }, now: Date, maxPages = 5): Promise<MailSync> {
  const activation = new Date(src.activation_at), ids = new Set<string>();
  let cursor = src.cursor, gap_from: string | null = null, rescanned = false;
  const listSince = async (since: Date) => {
    let page = "";
    for (let i = 0; i < maxPages; i++) {
      const res = await r.json(`${GATEWAY}/users/me/messages?maxResults=100&q=${encodeURIComponent("after:" + Math.floor(since.getTime() / 1000))}${page ? "&pageToken=" + page : ""}`);
      for (const m of res.messages ?? []) ids.add(m.id);
      if (!res.nextPageToken) return true;
      page = encodeURIComponent(res.nextPageToken);
    }
    return false; // more pages remain: keep the cursor and continue next run
  };
  let complete = true;
  if (cursor) {
    try {
      let page = "";
      for (let i = 0; ; i++) {
        const res = await r.json(`${GATEWAY}/users/me/history?startHistoryId=${encodeURIComponent(cursor)}&historyTypes=messageAdded&maxResults=100${page ? "&pageToken=" + page : ""}`);
        for (const h of res.history ?? []) for (const a of h.messagesAdded ?? []) ids.add(a.message.id);
        if (!res.nextPageToken) { cursor = String(res.historyId ?? cursor); break; }
        if (i + 1 >= maxPages) { complete = false; break; }
        page = encodeURIComponent(res.nextPageToken);
      }
    } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e;
      // Gmail no longer keeps this history. Rescan a bounded window and flag the gap rather than silently skipping it.
      const since = new Date(Math.max(activation.getTime(), now.getTime() - 7 * 86400000));
      gap_from = since.toISOString(); rescanned = true; cursor = null;
      complete = await listSince(since);
    }
  } else complete = await listSince(activation);
  if (!cursor && complete) cursor = String((await r.json(`${GATEWAY}/users/me/profile`)).historyId ?? "");
  const meta = await r.metadata([...ids]);
  const all = meta.ok.map((m) => normalise(m, src.address, activation)).sort((a, b) => a.at.localeCompare(b.at));
  return { events: all.filter((n) => n.event).map((n) => n.event!), excluded: all.filter((n) => n.excluded).map((n) => n.excluded!),
    seen: all.map((n) => ({ id: n.id, at: n.at })), cursor: complete && !meta.failed ? cursor || src.cursor : src.cursor, gap_from, rescanned, failed: meta.failed };
}
