// Agent-side companion for ONE scheduled pilot test: posts the private staff note for a
// confirmed website lead, once, and reads it back. Pure logic. It holds no credential,
// reads no environment, opens no connection and logs nothing. Every effect goes through
// the five injected operations, and it answers with a status code only.
//
// Injected operations (see README for the contract):
//   db.claim(leadId, channelId)            -> private.claim_website_hello_note, payload or null
//   db.confirm(leadId, channelId, result, readback) -> private.confirm_website_hello_note
//   hello.ticket(channelId)                -> the one chat as Hello Official reports it now
//   hello.history(channelId)               -> every message of that chat, as [{type, text, by}]
//   hello.postNote(payload)                -> { result: "created" | "refused" } (anything else is uncertain)
const NANCI = 630633;
const INBOX = 8102;
export const noteHeader = "🟠 WEBSITE LEAD · TRAVEL INSURANCE · DIRECT CUSTOMER\nINTERNAL TEST ONLY · No call, reply or follow-up.\n";
const closing = /^Assigned to Nanci · SK-[0-9A-F]{12} \(staff only\)$/;
const isStop = s => /^(stop|unsubscribe|cancel|opt[\s-]?out|stop all|please stop|do not message me|stop messages)[.! ]*$/i.test(s.trim());
const object = v => typeof v === "object" && v !== null && !Array.isArray(v);
const only = (v, want) => object(v) && Object.keys(v).length === want.length && want.every(k => Object.hasOwn(v, k));
const whole = n => Number.isSafeInteger(n) && n > 0;

// Why this chat is not the confirmed one, or "" when it is.
function ticketIssue(t, channelId, phone) {
  const ids = object(t) && Array.isArray(t.inbox_ids) ? t.inbox_ids : [];
  if (!object(t) || t.id !== channelId || t.origin !== "whatsapp" || t.state !== "open" ||
      t.is_deleted !== false || t.is_blocked !== false || t.draft_exist ||
      ids.length !== 1 || !object(ids[0]) || ids[0].origin !== "whatsapp" || ids[0].inbox_id !== INBOX ||
      t.customer_number !== "91" + phone) return "ticket_mismatch";
  if (t.team_id != null || t.assignee_type !== "agent" || t.assignee_id !== NANCI) return "wrong_owner";
  return "";
}
// The chat's messages: no STOP from the customer, and the staff notes it already holds.
function readHistory(list) {
  if (!Array.isArray(list) || !list.every(m => object(m) && typeof m.type === "string" &&
      (m.text == null || typeof m.text === "string"))) return { issue: "history_invalid", notes: [] };
  if (list.some(m => m.by === "client" && typeof m.text === "string" && isStop(m.text))) return { issue: "stop_received", notes: [] };
  return { issue: "", notes: list.filter(m => m.type === "note").map(m => m.text ?? "") };
}
// Exactly the payload the database builds: a text note for this chat, no mentions, no attachments.
function payloadOk(p, channelId, phone) {
  if (!only(p, ["type", "chat_id", "message_type", "content", "new_state"]) || p.type !== "note" ||
      p.chat_id !== channelId || p.message_type !== "text" || p.new_state !== "open" ||
      !only(p.content, ["text", "attachment", "mentioned_agent_id"]) ||
      !Array.isArray(p.content.attachment) || p.content.attachment.length !== 0 ||
      !Array.isArray(p.content.mentioned_agent_id) || p.content.mentioned_agent_id.length !== 0) return false;
  const text = p.content.text;
  if (typeof text !== "string" || text.length > 3000 || !text.startsWith(noteHeader) || /[<>]/.test(text)) return false;
  const lines = text.split("\n");
  const contact = lines[2].split(" · ");
  return lines.length >= 4 && contact.filter(x => /^\+91\d{10}$/.test(x)).length === 1 &&
    contact.includes("+91" + phone) && !text.replace("+91" + phone, "").match(/(?<!\d)(?:\+?91)?[6-9]\d{9}(?!\d)/) &&
    closing.test(lines.at(-1)) && lines.filter(l => l.startsWith("Assigned to ")).length === 1;
}

export async function runNoteCompanion(target, ops) {
  const done = status => ({ status });
  const leadId = target?.leadId, channelId = target?.channelId, phone = target?.phone;
  if (typeof leadId !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(leadId) || !whole(channelId) ||
      typeof phone !== "string" || !/^[6-9]\d{9}$/.test(phone) ||
      ![ops?.db?.claim, ops?.db?.confirm, ops?.hello?.ticket, ops?.hello?.history, ops?.hello?.postNote]
        .every(f => typeof f === "function")) return done("invalid_input");
  // The database is told the outcome at most once. A failed confirmation is never repeated.
  let told = false;
  const tell = async (result, readback) => {
    if (told) return null;
    told = true;
    try { return await ops.db.confirm(leadId, channelId, result, readback ?? null); } catch { return null; }
  };
  const inspect = async () => {
    const issue = ticketIssue(await ops.hello.ticket(channelId), channelId, phone);
    if (issue) return { issue, notes: [] };
    return readHistory(await ops.hello.history(channelId));
  };
  let claimed = false, posted = false;
  try {
    const first = await inspect();
    if (first.issue) return done(first.issue);
    if (first.notes.length) return done("note_exists");
    const payload = await ops.db.claim(leadId, channelId);
    if (payload == null) return done("not_claimable");
    claimed = true;
    if (!payloadOk(payload, channelId, phone)) { await tell("failed"); return done("payload_rejected"); }
    // Look again immediately before the only write.
    const again = await inspect();
    if (again.issue || again.notes.length) { await tell("failed"); return done(again.issue || "note_exists"); }
    posted = true;
    let answer;
    try { answer = await ops.hello.postNote(payload); } catch { answer = null; }
    if (object(answer) && answer.result === "refused") { await tell("failed"); return done("post_refused"); }
    if (!object(answer) || answer.result !== "created") { await tell("uncertain"); return done("post_uncertain"); }
    // Read back: the same chat, still Nanci's, holding exactly one note with exactly this text.
    const after = await inspect();
    const text = payload.content.text;
    if (after.issue || after.notes.length !== 1 || after.notes[0] !== text) {
      await tell("uncertain");
      return done(after.issue ? "readback_" + after.issue : "readback_mismatch");
    }
    return done(await tell("verified", after.notes[0]) === "verified" ? "note_verified" : "confirm_unverified");
  } catch {
    // Before the write nothing was posted; after it, the outcome is unknown. Neither is retried.
    if (claimed) await tell(posted ? "uncertain" : "failed");
    return done(posted ? "post_uncertain" : claimed ? "stopped_before_post" : "inspect_failed");
  }
}
