// Wiring for the ONE approved scheduled companion run of the pilot's private staff note.
// Not for the browser and not for the website worker. It holds no credential, reads no
// environment, opens no connection and logs nothing: everything goes through three
// injected, already-authenticated functions, and it answers with a static status only.
//   io.sql(queryText)                          -> { rows: [...] }   private SQL connection
//   io.helloGet({ url, headers })              -> { ok, status, data }
//   io.helloPost({ url, headers, method, body }) -> { ok, status, data }
// The connector adds the Hello session itself. No URL, SQL or query option comes from the caller.
import { noteHeader, runNoteCompanion } from "./note-companion.mjs";

const HOST = "https://api.phone91.com";
const NANCI = 630633, INBOX = 8102, CENTER = 65514, PAGE = 50;
const REQUEST = "Customer request — “INTERNAL TEST ONLY. Travel insurance for two adults visiting Singapore for five days. No call, reply or follow-up.”";
const object = v => typeof v === "object" && v !== null && !Array.isArray(v);
const isStop = s => /^(stop|unsubscribe|cancel|opt[\s-]?out|stop all|please stop|do not message me|stop messages)[.! ]*$/i.test(s.trim());
// A canonical positive whole number, as a number or as its plain decimal string.
const whole = v => Number.isSafeInteger(v) && v > 0 ? v
  : typeof v === "string" && /^[1-9]\d{0,15}$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : null;

// The only note text this run may post, built from the approved fixed wording.
export const approvedText = (phone, reference) => noteHeader + "there · +91" + phone + " · website-pilot@example.invalid\n" +
  REQUEST + "\nAssigned to Nanci · " + reference + " (staff only)";
const envelope = (channelId, text) => ({ type: "note", chat_id: channelId, message_type: "text",
  content: { text, attachment: [], mentioned_agent_id: [] }, new_state: "open" });
// Exactly that note and nothing else, whatever order the keys arrive in: own keys only, exact
// values with no coercion, both lists empty, nothing extra and nothing missing at either level.
const keys = (v, want) => object(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v)) &&
  Reflect.ownKeys(v).length === want.length && want.every(k => Object.hasOwn(v, k));
const empty = v => Array.isArray(v) && v.length === 0 && Reflect.ownKeys(v).length === 1;
const sameNote = (p, channelId, text) => typeof text === "string" &&
  keys(p, ["type", "chat_id", "message_type", "content", "new_state"]) &&
  p.type === "note" && p.chat_id === channelId && p.message_type === "text" && p.new_state === "open" &&
  keys(p.content, ["text", "attachment", "mentioned_agent_id"]) &&
  p.content.text === text && empty(p.content.attachment) && empty(p.content.mentioned_agent_id);

export async function runPilotBrief(target, io) {
  const done = status => ({ status });
  if (!object(target) || target.explicitApproval !== true) return done("approval_missing");
  const { leadId, channelId, phone, reference, expectedText } = target;
  if (typeof leadId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(leadId) ||
      !Number.isSafeInteger(channelId) || channelId <= 0 || typeof phone !== "string" || !/^[6-9]\d{9}$/.test(phone) ||
      typeof reference !== "string" || !/^SK-[0-9A-F]{12}$/.test(reference) ||
      ![io?.sql, io?.helloGet, io?.helloPost].every(f => typeof f === "function")) return done("invalid_target");
  if (typeof expectedText !== "string" || expectedText !== approvedText(phone, reference)) return done("text_not_approved");

  // Fixed statements only. The lead is a checked UUID, the chat a checked whole number.
  const lead = "'" + leadId + "'::uuid", chat = channelId + "::bigint";
  const one = async text => {
    const out = await io.sql(text);
    const rows = object(out) && Array.isArray(out.rows) ? out.rows : null;
    if (!rows || rows.length !== 1 || !object(rows[0]) || Object.keys(rows[0]).join() !== "result") throw Error("sql");
    return rows[0].result;
  };
  // Owner assigned by this system on this chat, with a stored proof and receipt, note in the wanted state.
  const ready = async note => {
    const s = await one("SELECT private.website_hello_handoff_status(" + lead + ") AS result");
    return object(s) && s.state === "owner_assigned" && s.assigned_here === true && whole(s.channel) === channelId &&
      ["meta_quote", "template_quote_time"].includes(s.proof) && ["delivered", "read"].includes(s.receipt) && s.note === note &&
      await one("SELECT private.website_hello_note_ok(" + lead + ", " + chat + ") AS result") === true;
  };

  let why = "", posted = false, channel = null, claimed = null;
  const stop = reason => { why ||= reason; return null; };

  const db = {
    claim: async () => {
      if (!await ready("pending")) return stop("not_ready");
      const payload = await one("SELECT private.claim_website_hello_note(" + lead + ", " + chat + ") AS result");
      if (payload == null) return null;
      // The claimed note must be exactly the approved one. Anything else is handed on as unusable.
      if (!sameNote(payload, channelId, expectedText)) { why ||= "claim_mismatch"; return {}; }
      claimed = expectedText;
      return envelope(channelId, claimed);
    },
    confirm: async (_lead, _chat, result, readback) => {
      const exact = result === "verified" && readback === claimed && claimed === expectedText;
      const word = exact ? "verified" : result === "failed" ? "failed" : "uncertain";
      let arg = "NULL";
      if (exact) {
        // The text never enters the statement as text: lowercase hex only, decoded by the database.
        const hex = Array.from(new TextEncoder().encode(claimed), b => b.toString(16).padStart(2, "0")).join("");
        if (!/^(?:[0-9a-f]{2}){1,9000}$/.test(hex)) return null;
        arg = "convert_from(decode('" + hex + "', 'hex'), 'UTF8')";
      }
      return await one("SELECT private.confirm_website_hello_note(" + lead + ", " + chat + ", '" + word + "', " + arg + ") AS result");
    },
  };

  const hello = {
    ticket: async () => {
      const res = await io.helloGet({ url: HOST + "/v2/pubnub-channels/" + channelId, headers: {} });
      const t = object(res) && res.ok === true && res.status === 200 && object(res.data) ? res.data : null;
      if (!t || whole(t.id) !== channelId || typeof t.channel !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(t.channel))
        return stop("ticket_unreadable");
      // The channel name is bound on the first read and may never change.
      if (channel !== null && t.channel !== channel) return stop("channel_changed");
      channel = t.channel;
      const ids = Array.isArray(t.inbox_ids) ? t.inbox_ids : t.inbox_ids == null ? null : [null];
      const inbox = (ids === null || (ids.length === 1 && object(ids[0]) && ids[0].origin === "whatsapp" && whole(ids[0].inbox_id) === INBOX)) &&
        (t.inbox_id == null || whole(t.inbox_id) === INBOX) && (ids !== null || t.inbox_id != null);
      if (!inbox || [t.cc_id, t.contact_center_id].some(x => x != null && whole(x) !== CENTER)) return stop("wrong_inbox");
      const owner = t.assignee_id == null ? null : whole(t.assignee_id);
      return { id: channelId, origin: t.origin, state: t.state, is_deleted: t.is_deleted, is_blocked: t.is_blocked,
        draft_exist: t.draft_exist, team_id: t.team_id, inbox_ids: [{ origin: "whatsapp", inbox_id: INBOX }],
        customer_number: typeof t.customer_number === "string" ? t.customer_number.replace(/^\+(?=91\d{10}$)/, "") : t.customer_number,
        assignee_type: t.assignee_type, assignee_id: t.assignee_id != null && owner === null ? -1 : owner };
    },
    history: async () => {
      if (channel === null) return stop("ticket_unreadable");
      const res = await io.helloPost({ url: HOST + "/v3/get-history/", headers: { "Content-Type": "application/json" }, method: "POST",
        body: { channel, origin: "whatsapp", start_from: 1, page_size: PAGE } });
      const d = object(res) && res.ok === true && res.status === 200 ? res.data : null;
      const lists = [object(d) ? d.messages : undefined, object(d) && object(d.data) ? d.data.messages : undefined,
        object(d) ? d.data : undefined].filter(Array.isArray);
      if (lists.length !== 1) return stop("history_ambiguous");
      const list = lists[0];
      const more = x => object(x) && [x.has_more, x.hasMore, x.next, x.next_page].some(v => v != null && v !== false);
      if (!list.length || list.length >= PAGE || more(d) || more(object(d) ? d.data : null)) return stop("history_incomplete");
      const out = [];
      for (const entry of list) {
        const m = object(entry) && object(entry.message) ? entry.message : entry;
        if (!object(entry) || !object(m)) return stop("history_ambiguous");
        // Every record must belong to the bound chat.
        if ([entry.channel, m.channel].some(c => c != null && c !== channel) ||
            [entry.chat_id, m.chat_id].some(c => c != null && whole(c) !== channelId)) return stop("other_chat");
        const content = object(m.content) ? m.content : {};
        const button = object(content.button) ? content.button.text : object(m.button) ? m.button.text : undefined;
        // A STOP in the text or in any button text counts, also when both are present and disagree.
        const said = [content.text, object(content.button) ? content.button.text : undefined, object(m.button) ? m.button.text : undefined]
          .filter(x => typeof x === "string");
        const text = said.find(isStop) ?? (typeof content.text === "string" ? content.text : typeof button === "string" ? button : null);
        const who = [entry.by, entry.sent_by, entry.created_by, m.by, m.sent_by, m.created_by].filter(x => typeof x === "string");
        const side = who.length && who.every(x => ["client", "customer", "user"].includes(x)) ? "client"
          : who.length && who.every(x => ["agent", "bot", "system"].includes(x)) ? "agent" : "unknown";
        const type = typeof m.type === "string" ? m.type : typeof entry.type === "string" ? entry.type : null;
        if (type === null) return stop("history_ambiguous");
        // A STOP counts whoever it seems to come from.
        out.push({ type: type === "note" ? "note" : "chat", text, by: text !== null && isStop(text) && side !== "agent" ? "client" : side });
      }
      if (!out.some(x => x.by === "client" && x.type === "chat" && x.text !== null && isStop(x.text)) &&
          !out.some(x => x.by === "client" && x.type === "chat" && x.text === "Hi")) return stop("no_client_hi");
      return out;
    },
    postNote: async payload => {
      // Exactly the claimed, approved note for this chat, and permission re-read immediately before.
      if (claimed === null || !sameNote(payload, channelId, claimed)) { why ||= "payload_changed"; return { result: "refused" }; }
      let allowed = false;
      try { allowed = await ready("claimed"); } catch { allowed = false; }
      if (!allowed) { why ||= "permission_dropped"; return { result: "refused" }; }
      posted = true;
      const res = await io.helloPost({ url: HOST + "/v2/send/", headers: { "Content-Type": "application/json" }, method: "POST",
        body: envelope(channelId, claimed) });
      const d = object(res) && object(res.data) ? res.data : null;
      const ids = d ? [d.chat_id, object(d.data) ? d.data.chat_id : undefined].filter(x => x != null) : [];
      if (object(res) && res.ok === true && d && d.success === true && ids.length && ids.every(x => whole(x) === channelId))
        return { result: "created" };
      // Only a plain client-error refusal means nothing was written.
      const refused = object(res) && res.ok === false && Number.isInteger(res.status) && res.status >= 400 && res.status < 500 &&
        ![408, 409, 425, 429].includes(res.status) && (!d || d.success !== true);
      return { result: refused ? "refused" : "uncertain" };
    },
  };

  let status = "error";
  try { status = (await runNoteCompanion({ leadId, channelId, phone }, { db, hello })).status; } catch { status = "error"; }
  // Before any post, the bridge's own reason is the more exact one. After it, the companion's stands.
  return done(!posted && why ? why : /^[a-z_]{1,40}$/.test(status) ? status : "error");
}
