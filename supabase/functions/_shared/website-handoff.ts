import { agents, base, generalTemplate, isStop, object, positive, sender, template } from "./website-hello.ts";

// Insurance pilot handoff, reached only after the database armed one explicitly
// authorised job and the single first-contact template was accepted and saved.
// It reads the delivery report for that exact request and the open Hello ticket
// for that exact number, and assigns Nanci at most once. It never sends to the
// customer, never retries a write, logs nothing and returns no provider body.
// An authkey cannot add the private note: this step only opens the short private
// request that the separate agent-side connector may claim.
const nanci = agents.nanci.id;
const requestId = /^[A-Za-z0-9_.:-]{6,64}$/;
const wamid = /^wamid\.[A-Za-z0-9+/_=-]{6,500}$/;
export const reportFields = "status,requestId,uuid,integratedNumber,customerNumber,direction,templateName,sentTime";

export type Proof = "meta_quote" | "template_quote_time";
export type HandoffOutcome = {
  owner: "assigned_by_system" | "already_owned" | "unverified";
  proof?: Proof;
  // pending_companion = a private request is waiting for the agent-side connector. Never "done".
  note: "pending_companion" | "not_started";
  handoff: "incomplete";
  reason: string;
  channel?: number;
};
// rendered = the exact customer text of the accepted template, built by the server.
export type HandoffInput = { phone: string; route: string; provider: string; acceptedAt: number; rendered: string };
export type HandoffStore = {
  // Every call re-checks the gates, the consent, STOP, the Nanci binding and the lease in the database.
  permitted: () => Promise<boolean>;
  receipt: (kind: "delivered" | "read", meta: string, sentAt: string | null) => Promise<boolean>;
  reply: (proof: Proof, meta: string | null, at: string) => Promise<boolean>;
  markPut: (channel: number) => Promise<boolean>;
  finish: (result: "owner_assigned" | "already_owned" | "review", reason: string, channel?: number) => Promise<boolean>;
  suppress: () => Promise<unknown>;
};
export type HandoffOptions = {
  http?: typeof fetch;
  now?: () => number;
  delay?: (ms: number) => Promise<void>;
  attempts?: number;
  interval?: number;
  deadline?: number;
};

class Stop extends Error {}
const stop = (reason: string) => new Stop(reason);
const digits = (v: unknown) => typeof v === "string" || typeof v === "number" ? String(v).replace(/^\+/, "") : "";
const istDate = (ms: number) => new Date(ms + 19800000).toISOString().slice(0, 10);
const keys = (v: Record<string, unknown>, want: string[]) =>
  Object.keys(v).length === want.length && want.every(k => Object.hasOwn(v, k));

// A moment with an unambiguous zone: epoch seconds or milliseconds, or ISO with Z or an offset.
// A bare "YYYY-MM-DD HH:MM:SS" has no zone and is not accepted.
export function instant(value: unknown): number | null {
  if (typeof value === "number" || (typeof value === "string" && /^\d{10}(?:\d{3})?$/.test(value))) {
    const n = Number(value);
    if (!Number.isSafeInteger(n)) return null;
    return n >= 1e12 && n < 1e13 ? n : n >= 1e9 && n < 1e10 ? n * 1000 : null;
  }
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

// A date-time with no zone is never given a default one. It is read only as a UTC or an
// IST wall clock, and only when exactly one of the two is a real moment inside the window.
function wall(text: string, lo: number, hi: number): number | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(?:\.(\d{1,3}))?$/.exec(text);
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = m.slice(1, 7).map(Number);
  const utc = Date.UTC(y, mo - 1, d, h, mi, sec, m[7] ? Number(m[7].padEnd(3, "0")) : 0);
  const back = new Date(utc);
  if (!Number.isFinite(utc) || back.getUTCFullYear() !== y || back.getUTCMonth() + 1 !== mo || back.getUTCDate() !== d ||
      back.getUTCHours() !== h || back.getUTCMinutes() !== mi || back.getUTCSeconds() !== sec) return null;
  const found = [utc, utc - 19800000].filter(t => t >= lo && t <= hi);
  return found.length === 1 ? found[0] : null;
}
const zoneless = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?$/;
const zonedIso = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
// The time window every reported moment of this one test must fall in.
const span = (acceptedAt: number, now: number) => [acceptedAt - 5000, Math.min(now + 5000, acceptedAt + 110000)] as const;

// The report's send time: a strict instant, or the provider's exact {value:"YYYY-MM-DDTHH:mm:ss[.sss]"}
// wrapper, or that same typed date-time unwrapped. A space-separated or free-text value is not read.
function sentMoment(value: unknown, lo: number, hi: number): { at: number | null; exact: boolean } {
  const wrapped = object(value);
  const raw = wrapped ? (keys(value, ["value"]) && typeof value.value === "string" ? value.value : null) : value;
  const exact = wrapped ? (typeof raw === "string" && zonedIso.test(raw) ? instant(raw) : null) : instant(raw);
  if (exact !== null) return { at: exact, exact: true };
  return { at: typeof raw === "string" && zoneless.test(raw) ? wall(raw, lo, hi) : null, exact: false };
}

// The one permitted report read: this exact request ID, on its own IST day, two rows at most.
export function reportUrl(provider: string, acceptedAt: number) {
  if (!requestId.test(provider) || !Number.isFinite(acceptedAt)) throw stop("invalid_job");
  const day = istDate(acceptedAt);
  return base + "report/logs/wa?" + new URLSearchParams({
    requestId: provider, startDate: day, endDate: day, limit: "2", fields: reportFields });
}

export type Receipt = { kind: "delivered" | "read"; meta: string; sentAt: number | null };

// Only one unambiguous delivered or read outbound row with a real Meta ID counts.
export function readReport(body: unknown, input: HandoffInput, now: number): { state: "pending" } | ({ state: "proved" } & Receipt) {
  if (!object(body) || body.success === false || body.hasError === true || body.errors != null ||
      (body.status != null && String(body.status).toLowerCase() !== "success")) throw stop("report_invalid");
  const rows = Array.isArray(body.data) ? body.data
    : object(body.data) && Array.isArray(body.data.data) ? body.data.data : null;
  if (!rows) throw stop("report_invalid");
  if (rows.length === 0) return { state: "pending" };
  if (rows.length !== 1) throw stop("report_ambiguous");
  const row = rows[0];
  if (!object(row) || row.requestId !== input.provider || digits(row.integratedNumber) !== sender ||
      digits(row.customerNumber) !== "91" + input.phone || String(row.direction) !== "1" ||
      row.templateName !== (input.route === "jaya" ? template : generalTemplate)) throw stop("report_mismatch");
  const status = typeof row.status === "string" ? row.status.toLowerCase() : "";
  if (status === "failed") throw stop("delivery_failed");
  if (["sent", "submitted", "queued", "accepted", "pending"].includes(status)) return { state: "pending" };
  if (status !== "delivered" && status !== "read") throw stop("delivery_unknown");
  if (typeof row.uuid !== "string" || !wamid.test(row.uuid)) throw stop("report_no_meta_id");
  const [lo, hi] = span(input.acceptedAt, now);
  const sent = sentMoment(row.sentTime, lo, hi);
  // A send time that names its zone and falls outside this test contradicts the receipt.
  if (sent.exact && (sent.at! < lo || sent.at! > hi)) throw stop("report_mismatch");
  return { state: "proved", kind: status, meta: row.uuid, sentAt: sent.at };
}

export type HandoffTicket<P = Proof> = { id: number; owner: number | null; stop: boolean; at: number | null; proof: P | null; why: string; assignmentActivity?: true };
export type DeskProof = Proof | "new_inbound_text";

export function listed(body: unknown): unknown[] {
  if (!object(body) || body.success === false || body.hasError === true || body.errors != null ||
      (body.status != null && String(body.status).toLowerCase() !== "success") ||
      !Array.isArray(body.chat_channels)) throw stop("ticket_invalid");
  const n = body.chat_channels.length;
  const counts = [body.total_ticket_count, body.total_chat_count].filter(x => x != null);
  if (!counts.length || counts.some(x => x !== n)) throw stop(n > 1 || counts.some(x => Number(x) > 1) ? "ticket_ambiguous" : "ticket_invalid");
  if (n > 1) throw stop("ticket_ambiguous");
  return body.chat_channels;
}

// The quoted first-contact template, exactly as the server rendered it, with its one Hi button.
function quotedTemplate(value: unknown, rendered: string) {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [body, buttons] = value;
  if (!object(body) || !keys(body, ["type", "text"]) || body.type !== "BODY" || typeof body.text !== "string" ||
      body.text.replace(/<br\s*\/?>/g, "\n") !== rendered) return false;
  if (!object(buttons) || !keys(buttons, ["type", "buttons"]) || buttons.type !== "BUTTONS" ||
      !Array.isArray(buttons.buttons) || buttons.buttons.length !== 1) return false;
  const b = buttons.buttons[0];
  return object(b) && keys(b, ["text", "type"]) && b.text === "Hi" && b.type === "QUICK_REPLY";
}

// One open, unblocked, undeleted WhatsApp conversation on the website inbox for this exact
// number. A bare Hi, a phone match or timing alone never proves the reply.
export function readTicket(body: unknown, input: HandoffInput, receipt: Receipt, now: number): HandoffTicket | null;
export function readTicket(body: unknown, input: HandoffInput, receipt: Receipt, now: number, desk: true, assignmentActivity?: boolean, reservedReplyAt?: number): HandoffTicket<DeskProof> | null;
export function readTicket(body: unknown, input: HandoffInput, receipt: Receipt, now: number, desk = false, assignmentActivity = false, reservedReplyAt?: number): HandoffTicket<DeskProof> | null {
  const rows = listed(body);
  if (rows.length === 0) return null;
  const row = rows[0];
  const ids = object(row) && Array.isArray(row.inbox_ids) ? row.inbox_ids : [];
  if (!object(row) || !positive(row.id) || row.origin !== "whatsapp" ||
      row.is_deleted !== false || row.is_blocked !== false || row.draft_exist || row.is_spam || row.is_closed ||
      (row.state != null && row.state !== "open") ||
      ids.length !== 1 || !object(ids[0]) || ids[0].origin !== "whatsapp" || ids[0].inbox_id !== 8102 ||
      (row.inbox_id != null && ![8102, 65514].includes(Number(row.inbox_id))) ||
      (row.whatsapp_number != null && digits(row.whatsapp_number) !== sender) ||
      digits(row.customer_number) !== "91" + input.phone) throw stop("ticket_mismatch");
  // The ticket must be new for this test. Hello reports created_at without a zone.
  // Send-time validation remains narrow. Only the ticket creation time
  // can be later, for a durable assignment-only job started after delivery.
  const [lo, oldEnd] = span(input.acceptedAt, now);
  const hi = desk ? now + 5000 : oldEnd;
  const born = row.created_at == null ? null
    : instant(row.created_at) ?? (typeof row.created_at === "string" ? wall(row.created_at, lo, hi) : null);
  const made = born !== null && born >= lo && born <= hi ? born : null;
  const unassigned = row.assignee_id === null && row.assignee_type == null;
  if (row.team_id != null || row.assignee_type === "team" ||
      (!unassigned && (row.assignee_type !== "agent" || !positive(row.assignee_id)))) throw stop("protected_owner");
  const last = object(row.last_message) ? row.last_message : {};
  const m = object(last.message) ? last.message : last;
  const content = object(m.content) ? m.content : {};
  const levels = [...new Set([last, m, content])];
  const texts = [content.text, m.text, object(m.button) && m.button.text, object(content.button) && content.button.text, last.message]
    .filter((x): x is string => typeof x === "string");
  const client = row.last_message_by === "client";
  const stopTexts = desk && assignmentActivity
    ? [...texts, last.text, object(last.content) ? last.content.text : undefined]
      .filter((x): x is string => typeof x === "string") : texts;
  const head = { id: row.id, owner: unassigned ? null : Number(row.assignee_id), stop: (client || (desk && assignmentActivity)) && stopTexts.some(isStop) };
  const hold = (why: string, at: number | null = null): HandoffTicket => ({ ...head, at, proof: null, why });
  if (head.stop) return hold("stop_received");
  if (made === null) throw stop(row.created_at == null ? "ticket_age_unknown" : "ticket_not_new");
  // Only the staff-first reader, after reservation, may recognize a bounded
  // Hello assignment event. It is not customer evidence and cannot establish
  // the original reply. Every chat/identity/inbox/age/owner check above still applies.
  if (desk && assignmentActivity) {
    const flagged = [row, ...levels];
    const allowed = ["message", "type", "message_type", "content", "text", "timetoken",
      "is_deleted", "deleted", "is_echo_message", "is_echo", "echo", "replied_msg_deleted"];
    const types = [last.message_type, m.message_type].filter(x => x !== undefined);
    const chatTypes = [last.type, m.type].filter(x => x !== undefined);
    const activity = (client && object(last.message) && m.type === "chat" &&
      types.length > 0 && types.every(x => x === "activity")) ||
      (row.last_message_by === "system" && types.length > 0 && types.every(x => x === "event"));
    const tokens = [...new Set([last.timetoken, m.timetoken].filter(x => x !== undefined))];
    const eventAt = tokens.length === 1 && Number.isSafeInteger(tokens[0]) ? Number(tokens[0]) : null;
    // Extra envelope metadata is permitted only on the nested message of this
    // exact client assignment activity, and only as a complete, consistent set.
    // The reserved customer reply remains the evidence; metadata cannot authorize a PUT.
    const metadata = ["_id", "chat_id", "sender", "company_id", "channel"];
    const envelope = metadata.some(k => Object.hasOwn(m, k));
    const validEnvelope = !envelope || (m !== last && object(last.message) && client &&
      m.type === "chat" && m.message_type === "activity" &&
      [...metadata, "timetoken"].every(k => Object.hasOwn(m, k)) &&
      typeof m._id === "string" && /^[a-fA-F0-9]{24}$/.test(m._id) &&
      typeof row.channel === "string" && row.channel.trim().length > 0 && m.channel === row.channel &&
      m.chat_id === row.id && positive(m.company_id) && positive(m.sender) &&
      row.assignee_type === "agent" && positive(row.assignee_id) && m.sender === row.assignee_id &&
      Object.hasOwn(last, "timetoken") && last.timetoken === m.timetoken &&
      eventAt !== null && eventAt >= 1e12 && eventAt < 1e13 &&
      Number.isSafeInteger(reservedReplyAt) && eventAt >= reservedReplyAt! && eventAt <= now + 5000);
    if (activity && chatTypes.every(x => x === "chat") &&
        validEnvelope && levels.every(x => Object.keys(x).every(k => allowed.includes(k) ||
          (envelope && x === m && metadata.includes(k)))) &&
        Object.keys(content).every(k => ["text", "is_deleted", "deleted", "is_echo_message", "is_echo", "echo"].includes(k)) &&
        (m === last || (last.content === undefined && last.text === undefined)) &&
        [last, m].every(x => x.text === undefined || x.text === content.text) &&
        ["replyMsgId", "context", "replied_msg_id", "replied_message_id", "replied_msg_type",
          "replied_msg_content", "replied_msg_timestamp"].every(k => row[k] === undefined) &&
        flagged.every(x => ["is_deleted", "deleted", "is_echo_message", "is_echo", "echo", "replied_msg_deleted"]
          .every(k => x[k] === undefined || x[k] === false)) &&
        texts.length > 0 && texts.every(x => x === texts[0]) &&
        /^This conversation is assigned to [^\r\n]{1,160}$/.test(texts[0]) &&
        (tokens.length === 0 || (eventAt !== null && eventAt >= input.acceptedAt && eventAt <= now + 5000)))
      return { ...head, at: eventAt, proof: null, why: "assignment_activity", assignmentActivity: true };
  }
  if (!client) return hold("await_reply");
  const flagged = [row, ...levels];
  if (flagged.some(x => x.is_echo_message === true || x.is_echo === true || x.echo === true)) return hold("reply_echo");
  if (levels.some(x => x.is_deleted === true || x.deleted === true)) return hold("reply_deleted");
  if (flagged.some(x => x.replied_msg_deleted === true)) return hold("quote_deleted");
  const type = String(m.message_type ?? last.message_type ?? "");
  const typed = desk && type === "text" && texts.length > 0 && texts.every(x => x.trim() && x === texts[0]);
  if (!typed && !["button", "quick_reply"].includes(type)) return hold("reply_not_button");
  if (!typed && (!texts.length || !texts.every(t => t === "Hi"))) return hold("reply_not_hi");
  // The reply time is the message's own millisecond timetoken, nothing looser.
  const tokens = [...new Set([last.timetoken, m.timetoken].filter(x => x != null))];
  const at = tokens.length === 1 && Number.isSafeInteger(tokens[0]) && Number(tokens[0]) >= 1e12 && Number(tokens[0]) < 1e13
    ? Number(tokens[0]) : null;
  if (at === null) return hold("reply_no_time");
  if (at < input.acceptedAt - 5000) return hold("reply_stale", at);
  if (at > now + 5000) return hold("reply_future", at);
  const quotes = levels.flatMap(x => [x.replyMsgId, object(x.context) ? x.context.id : undefined]).filter(x => x != null);
  const replied = levels.filter(x => x.replied_msg_type != null || x.replied_msg_content != null || x.replied_msg_timestamp != null)
    .map(x => JSON.stringify([x.replied_msg_type, x.replied_msg_content, x.replied_msg_timestamp]));
  // Any other message ID the reply names for what it quotes must be ours as well.
  const named = levels.flatMap(x => [x.replied_msg_id, x.replied_message_id]).filter(x => x != null);
  const from = levels.find(x => x.replied_msg_type != null || x.replied_msg_content != null || x.replied_msg_timestamp != null);
  // Why the quoted-message details do not describe our own template, or "" when they do.
  const details = (): string => {
    if (!from) return "quote_missing";
    if (new Set(replied).size !== 1) return "quote_ambiguous";
    if (from.replied_msg_type !== "template") return "quote_shape";
    if (!quotedTemplate(from.replied_msg_content, input.rendered)) return "quote_template_mismatch";
    const stamp = from.replied_msg_timestamp;
    const quotedAt = typeof stamp === "number" && Number.isFinite(stamp) ? stamp
      : typeof stamp === "string" && /^\d{10}(?:\.\d{1,9})?$/.test(stamp) ? Number(stamp) : NaN;
    if (!(quotedAt >= 1e9 && quotedAt < 1e10)) return "quote_shape";
    if (receipt.sentAt === null) return "sent_time_ambiguous";
    // Same second as the provider's own send time, after the acceptance and before the reply.
    if (Math.floor(quotedAt) !== Math.floor(receipt.sentAt / 1000) || quotedAt * 1000 < lo || quotedAt * 1000 >= at)
      return "quote_time_mismatch";
    return "";
  };
  if (at < made - 5000) return hold("reply_stale", at);
  // Only the new job can match an unquoted text. It must be the first
  // inbound on a *new* thread, with a provable send time and unique binding.
  // Never downgrade a contradictory quote to a simple number match.
  if (typed && !quotes.length && !named.length && !from && !levels.some(x=>x.context != null || x.button != null)) {
    if (receipt.sentAt === null || at < receipt.sentAt || made < receipt.sentAt-1000 ||
        Math.abs(at-made)>15000 || digits(row.whatsapp_number) !== sender) return hold("unlinked_text");
    return { ...head, at, proof:"new_inbound_text", why:"new_inbound_text" };
  }
  if (quotes.length || named.length) {
    // An explicit quote must be our own delivered message, and nothing else the reply says
    // about what it quotes may contradict that.
    if (![...quotes, ...named].every(q => q === receipt.meta)) return hold(quotes.length ? "quote_mismatch" : "quote_conflict", at);
    if (from) {
      const why = details();
      if (why && why !== "sent_time_ambiguous") return hold("quote_conflict", at);
    }
    if (quotes.length) return { ...head, at, proof: "meta_quote", why: "meta_quote" };
  }
  // Distinct, pilot-only proof. No Meta ID is inferred from it.
  const why = details();
  return why ? hold(why, at) : { ...head, at, proof: "template_quote_time", why: "template_quote_time" };
}

export async function handoff(input: HandoffInput, key: string, db: HandoffStore, options: HandoffOptions = {}): Promise<HandoffOutcome> {
  const http = options.http ?? fetch;
  const now = options.now ?? Date.now;
  const delay = options.delay ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  // Worst case: 60s of polling plus about 45s for the final reads and the one write.
  const attempts = Math.min(options.attempts ?? 8, 8);
  const interval = Math.min(options.interval ?? 8000, 8000);
  const end = now() + Math.min(options.deadline ?? 60000, 60000);
  const done = (owner: HandoffOutcome["owner"], reason: string, channel?: number, proof?: Proof): HandoffOutcome =>
    ({ owner, note: owner === "unverified" ? "not_started" : "pending_companion", handoff: "incomplete", reason,
      ...(proof ? { proof } : {}), ...(channel ? { channel } : {}) });
  let put = false;
  const get = async (stage: string, url: string) => {
    const res = await http(url, { method: "GET", redirect: "error", signal: AbortSignal.timeout(4500),
      headers: { authkey: key, "Content-Type": "application/json", Accept: "application/json" } });
    if (!res.ok) throw stop(`${stage}_http_${Number.isInteger(res.status) ? res.status : 0}`);
    try { return await res.json() as unknown; } catch { throw stop(stage + "_invalid"); }
  };
  // Same request as the first-contact lookup: the website inbox and this exact number only.
  const tickets = (type: string) => base + "hello/tickets/tickets/?" + new URLSearchParams({
    type, cc_inboxes: "65514", queue: "91" + input.phone, page_size: "2", start_from: "0" });
  const allowed = async () => { if (await db.permitted() !== true) throw stop("no_permission"); };
  const read = async (receipt: Receipt) => {
    const ticket = readTicket(await get("ticket", tickets("open")), input, receipt, now());
    if (ticket?.stop) {
      await db.suppress();
      throw stop("stop_received");
    }
    return ticket;
  };
  try {
    if (!key || input.route !== "nanci" || !/^[6-9]\d{9}$/.test(input.phone) || !requestId.test(input.provider) ||
        !input.rendered || !Number.isFinite(input.acceptedAt) || now() < input.acceptedAt - 5000) throw stop("invalid_job");
    const report = reportUrl(input.provider, input.acceptedAt);
    let receipt: Receipt | null = null, waiting = "delivery_unknown";
    for (let i = 0; i < attempts; i++) {
      if (i) await delay(interval);
      if (now() > end) break;
      await allowed();
      if (!receipt) {
        const row = readReport(await get("report", report), input, now());
        if (row.state === "pending") continue;
        await allowed();
        if (await db.receipt(row.kind, row.meta, row.sentAt === null ? null : new Date(row.sentAt).toISOString()) !== true)
          throw stop("receipt_rejected");
        receipt = { kind: row.kind, meta: row.meta, sentAt: row.sentAt };
      }
      const ticket = await read(receipt);
      if (!ticket) { waiting = "await_ticket"; continue; }
      if (ticket.why === "await_reply") { waiting = "await_reply"; continue; }
      if (!ticket.proof || ticket.at === null) throw stop(ticket.why);
      // First contact only: nothing snoozed or closed for this number on the website inbox.
      for (const type of ["snooze", "close"]) {
        if (listed(await get("ticket", tickets(type))).length) throw stop("ticket_ambiguous");
      }
      await allowed();
      if (await db.reply(ticket.proof, ticket.proof === "meta_quote" ? receipt.meta : null,
        new Date(ticket.at).toISOString()) !== true) throw stop("reply_rejected");
      if (ticket.owner === nanci) {
        // Hello or a person already gave it to Nanci. Report that, without credit to this step.
        if (await db.finish("already_owned", "owner_already_nanci", ticket.id) !== true) throw stop("record_rejected");
        return done("already_owned", "owner_already_nanci", ticket.id, ticket.proof);
      }
      if (ticket.owner !== null) throw stop("keep_owner");
      // Fresh read and database gate immediately before the only write.
      await allowed();
      const again = await read(receipt);
      if (!again || again.id !== ticket.id || again.owner !== null || again.proof !== ticket.proof || again.at !== ticket.at)
        throw stop("thread_changed");
      if (await db.markPut(ticket.id) !== true) throw stop("no_permission");
      put = true;
      const res = await http(base + "hello/ticket-assign", { method: "PUT", redirect: "error",
        signal: AbortSignal.timeout(5500),
        headers: { authkey: key, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ channel: ticket.id, type: "chat", assignee_type: "agent", assignee_id: nanci }) });
      if (!res.ok) throw stop(`assign_http_${Number.isInteger(res.status) ? res.status : 0}`);
      let saved: unknown;
      try { saved = await res.json(); } catch { throw stop("assign_unconfirmed"); }
      if (!object(saved) || saved.success === false || saved.hasError === true || saved.status === "Failure" ||
          /permission|denied|failed|invalid/i.test(String(saved.message))) throw stop("assignment_rejected");
      // Read the same ticket back. Only the actual individual owner counts.
      let seen: HandoffTicket | null = null;
      for (let r = 0; r < 3; r++) {
        if (r) await delay(1500);
        seen = await read(receipt);
        if (!seen || seen.id !== ticket.id) throw stop("thread_changed");
        if (seen.owner === nanci) break;
        if (seen.owner !== null) throw stop("keep_owner");
      }
      if (seen?.owner !== nanci) throw stop("owner_unconfirmed");
      if (await db.finish("owner_assigned", "owner_verified", ticket.id) !== true) throw stop("record_rejected");
      return done("assigned_by_system", "owner_verified", ticket.id, ticket.proof);
    }
    throw stop(waiting);
  } catch (error) {
    // A lost or uncertain write is reviewed by a person. It is never sent again.
    const known = error instanceof Stop && /^[a-z0-9_]{1,40}$/.test(error.message) ? error.message : "";
    const reason = known || (put ? "assign_unconfirmed" : "check_error");
    try { await db.finish("review", reason); } catch { /* the lease lapses on its own */ }
    return done("unverified", reason);
  }
}
