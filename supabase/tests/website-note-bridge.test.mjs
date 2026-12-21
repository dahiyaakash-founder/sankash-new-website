// Node 24. A fake SQL connection and a fake Hello provider only; nothing real is contacted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { approvedText, runPilotBrief } from "../../services/website-hello/note-bridge.mjs";

const leadId = "11111111-2222-4333-8444-555555555555", channelId = 4242, phone = "9000000003", reference = "SK-0123456789AB";
const text = approvedText(phone, reference);
const target = (over = {}) => ({ explicitApproval:true, leadId, channelId, phone, reference, expectedText:text, ...over });
const note = (t = text) => ({ type:"note", chat_id:channelId, message_type:"text", content:{ text:t, attachment:[], mentioned_agent_id:[] }, new_state:"open" });
const L = "'" + leadId + "'::uuid", C = channelId + "::bigint";
const SQL = { status:"SELECT private.website_hello_handoff_status(" + L + ") AS result",
  ok:"SELECT private.website_hello_note_ok(" + L + ", " + C + ") AS result",
  claim:"SELECT private.claim_website_hello_note(" + L + ", " + C + ") AS result",
  confirm:/^SELECT private\.confirm_website_hello_note\('11111111-2222-4333-8444-555555555555'::uuid, 4242::bigint, '(verified|failed|uncertain)', (NULL|convert_from\(decode\('((?:[0-9a-f]{2})+)', 'hex'\), 'UTF8'\))\) AS result$/ };
const hi = { message:{ type:"chat", content:{ text:"Hi" } }, sent_by:"client" };
const sentTemplate = { message:{ type:"template", content:{ text:"Hi there" } }, sent_by:"agent" };
const rawTicket = (over = {}) => ({ id:String(channelId), channel:"ch-synthetic-4242", origin:"whatsapp", state:"open", is_deleted:false,
  is_blocked:false, inbox_id:8102, cc_id:65514, customer_number:"+91" + phone, assignee_type:"agent", assignee_id:"630633", ...over });

function world(o = {}) {
  const w = { sql:[], net:[], note:"pending", status:{}, ok:() => true, claim:note(), ticket:() => rawTicket(),
    messages:[sentTemplate, hi], history:null, send:x => ({ ok:true, status:200, data:{ success:true, data:{ chat_id:channelId } } }),
    stored:null, confirmAnswer:null, ...o };
  const n = name => w.sql.filter(q => q === SQL[name]).length;
  w.io = {
    sql:async (...args) => {
      assert.equal(args.length, 1);
      const q = args[0];
      w.sql.push(q);
      if (q === SQL.status) return { rows:[{ result:{ state:"owner_assigned", reason:"owner_verified", proof:"meta_quote", receipt:"delivered",
        assigned_here:true, channel:channelId, note:w.note, ...w.status } }] };
      if (q === SQL.ok) return { rows:[{ result:w.ok(n("ok") - 1) }] };
      if (q === SQL.claim) { if (w.note !== "pending") return { rows:[{ result:null }] }; w.note = "claimed"; return { rows:[{ result:w.claim }] }; }
      const m = SQL.confirm.exec(q);
      assert.ok(m, "only the fixed statements are ever sent: " + q.slice(0, 60));
      w.confirmed = { word:m[1], text:m[3] ? Buffer.from(m[3], "hex").toString("utf8") : null };
      w.note = w.confirmAnswer ?? (m[1] === "verified" && w.confirmed.text === w.claim.content.text ? "verified" : m[1]);
      return { rows:[{ result:w.note }] };
    },
    helloGet:async req => {
      w.net.push({ kind:"get", ...req });
      const t = w.ticket(w.net.filter(x => x.kind === "get").length - 1);
      if (t instanceof Error) throw t;
      return t && t.ok !== undefined ? t : { ok:true, status:200, data:t };
    },
    helloPost:async req => {
      w.net.push({ kind:"post", ...req });
      if (req.url.endsWith("/v2/send/")) {
        const res = w.send(req);
        if (res instanceof Error) throw res;
        if (res.ok && res.data?.success === true) w.messages = [...w.messages, { message:{ type:"note", content:{ text:w.stored ?? req.body.content.text } }, sent_by:"agent", channel:"ch-synthetic-4242" }];
        return res;
      }
      const k = w.net.filter(x => x.kind === "post" && x.url.endsWith("/v3/get-history/")).length - 1;
      const body = w.history ? w.history(k, w.messages) : { messages:w.messages };
      return body && body.ok !== undefined ? body : { ok:true, status:200, data:body };
    },
  };
  w.sends = () => w.net.filter(x => x.url.endsWith("/v2/send/"));
  return w;
}
async function go(o, t = target()) {
  const w = world(o);
  const out = await runPilotBrief(t, w.io);
  assert.deepEqual(Object.keys(out), ["status"]);
  assert.match(out.status, /^[a-z_]{1,40}$/);
  for (const leak of [phone, reference, leadId, "Singapore", "example.invalid"]) assert.ok(!out.status.includes(leak));
  assert.ok(w.sends().length <= 1, "never more than one note");
  assert.ok(w.sql.filter(q => q === SQL.claim).length <= 1 && w.sql.filter(q => SQL.confirm.test(q)).length <= 1);
  for (const c of w.net) {
    assert.ok(["https://api.phone91.com/v2/pubnub-channels/4242", "https://api.phone91.com/v3/get-history/", "https://api.phone91.com/v2/send/"].includes(c.url));
    assert.deepEqual(c.headers, c.kind === "get" ? {} : { "Content-Type":"application/json" });
    assert.equal(c.method, c.kind === "get" ? undefined : "POST");
    if (c.url.endsWith("/v3/get-history/")) assert.deepEqual(c.body, { channel:"ch-synthetic-4242", origin:"whatsapp", start_from:1, page_size:50 });
    if (c.url.endsWith("/v2/send/")) assert.deepEqual(c.body, note());
    assert.deepEqual(Object.keys(c).sort(), c.kind === "get" ? ["headers", "kind", "url"] : ["body", "headers", "kind", "method", "url"]);
  }
  for (const q of w.sql) assert.ok(!/Singapore|there ·|INTERNAL|9000000003|SK-0123/.test(q), "no note text in any statement");
  return { w, status:out.status };
}
const untouched = (r, want) => { assert.equal(r.status, want); assert.equal(r.w.sends().length, 0); };

test("end to end: status and permission, claim, two inspections, one note, read-back, hex-encoded confirmation", async () => {
  const { w, status } = await go();
  assert.equal(status, "note_verified");
  assert.deepEqual(w.net.map(c => c.url.replace("https://api.phone91.com", "")), ["/v2/pubnub-channels/4242", "/v3/get-history/",
    "/v2/pubnub-channels/4242", "/v3/get-history/", "/v2/send/", "/v2/pubnub-channels/4242", "/v3/get-history/"]);
  assert.deepEqual(w.sql.slice(0, 5), [SQL.status, SQL.ok, SQL.claim, SQL.status, SQL.ok]);
  assert.equal(w.sql.length, 6);
  assert.deepEqual(w.confirmed, { word:"verified", text });
  assert.equal(w.note, "verified");
  assert.equal(text.split("\n").length, 5);
  assert.equal(text.split("\n")[2], "there · +919000000003 · website-pilot@example.invalid");
  assert.equal(text.split("\n")[4], "Assigned to Nanci · SK-0123456789AB (staff only)");
});

test("refused without explicit approval, a valid target and the exact approved text; nothing is called", async () => {
  for (const [t, want] of [
    [target({ explicitApproval:"true" }), "approval_missing"], [target({ explicitApproval:1 }), "approval_missing"],
    [target({ explicitApproval:undefined }), "approval_missing"], [null, "approval_missing"],
    [target({ leadId:"AAAAAAAA-2222-4333-8444-555555555555" }), "invalid_target"], [target({ leadId:leadId + "'; --" }), "invalid_target"],
    [target({ channelId:"4242" }), "invalid_target"], [target({ channelId:4242.5 }), "invalid_target"], [target({ channelId:-1 }), "invalid_target"],
    [target({ phone:"+919000000003" }), "invalid_target"], [target({ phone:"900000000" }), "invalid_target"],
    [target({ reference:"SK-0123456789ab" }), "invalid_target"], [target({ reference:"SK-123" }), "invalid_target"],
    [target({ expectedText:text + " " }), "text_not_approved"], [target({ expectedText:text.replace("Singapore", "Bali") }), "text_not_approved"],
    [target({ expectedText:text.replace("there", "Tester") }), "text_not_approved"], [target({ expectedText:approvedText(phone, "SK-0123456789AC") }), "text_not_approved"],
    [target({ expectedText:approvedText("9000000004", reference) }), "text_not_approved"], [target({ expectedText:undefined }), "text_not_approved"],
    [target({ sql:"SELECT 1", query:"x", url:"https://example.invalid" }), "note_verified"],
  ]) {
    const r = await go({}, t);
    assert.equal(r.status, want);
    if (want !== "note_verified") assert.equal(r.w.sql.length + r.w.net.length, 0);
  }
  assert.deepEqual(await runPilotBrief(target(), { sql:async () => ({ rows:[] }) }), { status:"invalid_target" });
});

test("the database must show a system-assigned owner, this chat, a proof, a receipt and a pending note", async () => {
  for (const status of [{ state:"already_owned" }, { state:"review" }, { state:"checking" }, { assigned_here:false }, { channel:4243 },
    { proof:null }, { proof:"phone_match" }, { receipt:null }, { receipt:"sent" }, { note:"claimed" }, { note:"expired" }, { note:"verified" },
    { note:"not_started" }]) {
    const r = await go({ status });
    untouched(r, "not_ready");
    assert.ok(!r.w.sql.includes(SQL.claim));
  }
  const noOk = await go({ ok:() => false });
  untouched(noOk, "not_ready");
  assert.ok(!noOk.w.sql.includes(SQL.claim));
  for (const sql of [async () => ({ rows:[] }), async () => ({ rows:[{ result:true }, { result:true }] }), async () => ({ rows:[{ result:true, extra:1 }] }),
    async () => null, async () => { throw Error("private-row"); }]) {
    const w = world();
    w.io.sql = sql;
    const out = await runPilotBrief(target(), w.io);
    assert.ok(["inspect_failed", "not_ready"].includes(out.status));
    assert.equal(w.sends().length, 0);
  }
});

test("a claimed note that is not exactly the approved one is never posted and is recorded as not written", async () => {
  const extra = note(); extra.content.mentioned_agent_id = [630633];
  const send = { ...note(), type:"whatsapp" };
  for (const claim of [note(text.replace("Singapore", "Bali")), note(text + "\n"), extra, send, { ...note(), chat_id:4243 }, { ...note(), auto_response:true },
    { payload:note() }, "note"]) {
    const r = await go({ claim });
    untouched(r, "claim_mismatch");
    assert.deepEqual(r.w.confirmed, { word:"failed", text:null });
  }
});

test("a claimed note with its keys in the database's alphabetical order is the same note and is verified", async () => {
  const alphabetic = JSON.parse(JSON.stringify({ chat_id:channelId, content:{ attachment:[], mentioned_agent_id:[], text }, message_type:"text", new_state:"open", type:"note" }));
  assert.deepEqual(Object.keys(alphabetic), ["chat_id", "content", "message_type", "new_state", "type"]);
  assert.deepEqual(Object.keys(alphabetic.content), ["attachment", "mentioned_agent_id", "text"]);
  const { w, status } = await go({ claim:alphabetic });
  assert.equal(status, "note_verified");
  assert.equal(w.sends().length, 1);
  assert.deepEqual(w.confirmed, { word:"verified", text });
});

test("the comparison is structural and strict: extras, gaps, coercion and non-empty lists are never posted", async () => {
  const n = note(), c = n.content, { new_state, ...short } = n, { attachment, ...thin } = c;
  for (const claim of [
    { ...n, extra:1 }, short, { ...n, chat_id:String(channelId) }, { ...n, chat_id:channelId + 1 }, { ...n, type:"chat" },
    { ...n, message_type:"TEXT" }, { ...n, new_state:"closed" }, { ...n, new_state:null }, { ...n, content:null }, { ...n, content:[] },
    { ...n, content:{ ...c, extra:[] } }, { ...n, content:thin }, { ...n, content:{ ...c, attachment:[1] } },
    { ...n, content:{ ...c, mentioned_agent_id:[630633] } }, { ...n, content:{ ...c, attachment:{} } }, { ...n, content:{ ...c, attachment:null } },
    { ...n, content:{ ...c, mentioned_agent_id:"" } }, { ...n, content:{ ...c, text:text + " " } }, { ...n, content:{ ...c, text:[text] } },
    { ...n, content:{ ...c, text:new String(text) } }, Object.assign(Object.create({ new_state:"open" }), short),
    { ...n, content:Object.assign(Object.create({ attachment:[] }), thin) }, [n], JSON.stringify(n),
  ]) {
    const r = await go({ claim });
    assert.equal(r.w.sends().length, 0);
    assert.ok(["claim_mismatch", "payload_rejected"].includes(r.status), r.status);
    assert.notEqual(r.w.confirmed?.word, "verified");
  }
});

test("permission dropping between the claim and the post stops before the post", async () => {
  for (const o of [{ ok:k => k < 1 }, { status:{}, ok:() => true, send:null, note:"pending", confirmAnswer:null, ticket:() => rawTicket(), hook:1 }]) {
    if (o.hook) {
      const w = world();
      const sql = w.io.sql;
      w.io.sql = async q => { const out = await sql(q); if (q === SQL.status && w.note === "claimed") out.rows[0].result.state = "review"; return out; };
      const out = await runPilotBrief(target(), w.io);
      assert.equal(out.status, "permission_dropped");
      assert.equal(w.sends().length, 0);
      assert.deepEqual(w.confirmed, { word:"failed", text:null });
      continue;
    }
    const r = await go(o);
    untouched(r, "permission_dropped");
    assert.deepEqual(r.w.confirmed, { word:"failed", text:null });
  }
});

test("a different chat, owner, inbox or number stops with no claim", async () => {
  for (const [over, want] of [
    [{ id:4243 }, "ticket_unreadable"], [{ id:"04242" }, "ticket_unreadable"], [{ channel:undefined }, "ticket_unreadable"], [{ channel:"bad channel" }, "ticket_unreadable"],
    [{ inbox_id:65514 }, "wrong_inbox"], [{ inbox_id:undefined }, "wrong_inbox"], [{ inbox_ids:[{ origin:"whatsapp", inbox_id:8102 }, { origin:"whatsapp", inbox_id:9 }] }, "wrong_inbox"],
    [{ inbox_ids:[{ origin:"web", inbox_id:8102 }] }, "wrong_inbox"], [{ cc_id:65515 }, "wrong_inbox"], [{ contact_center_id:1 }, "wrong_inbox"],
    [{ origin:"web" }, "ticket_mismatch"], [{ state:"close" }, "ticket_mismatch"], [{ is_blocked:true }, "ticket_mismatch"], [{ is_deleted:true }, "ticket_mismatch"],
    [{ is_deleted:undefined }, "ticket_mismatch"], [{ draft_exist:true }, "ticket_mismatch"], [{ customer_number:"919000000009" }, "ticket_mismatch"],
    [{ customer_number:"+9000000003" }, "ticket_mismatch"], [{ assignee_id:"630640" }, "wrong_owner"], [{ assignee_id:"0630633" }, "wrong_owner"],
    [{ assignee_id:null, assignee_type:null }, "wrong_owner"], [{ assignee_type:"team" }, "wrong_owner"], [{ team_id:3 }, "wrong_owner"],
  ]) {
    const r = await go({ ticket:() => rawTicket(over) });
    untouched(r, want);
    assert.equal(r.w.sql.length, 0, want);
  }
  for (const ticket of [() => ({ ok:false, status:403, data:{} }), () => ({ ok:true, status:200, data:{ data:rawTicket() } }), () => ({ ok:true, status:200, data:[rawTicket()] })])
    untouched(await go({ ticket }), "ticket_unreadable");
  untouched(await go({ ticket:() => new Error("down") }), "inspect_failed");
  // Accepted variants: numeric ids, inbox list, contact_center_id, number without the plus.
  const alt = await go({ ticket:() => rawTicket({ id:channelId, inbox_id:undefined, inbox_ids:[{ origin:"whatsapp", inbox_id:"8102" }], cc_id:undefined,
    contact_center_id:"65514", customer_number:"91" + phone, assignee_id:630633 }) });
  assert.equal(alt.status, "note_verified");
  // The bound channel name may not change between reads.
  const moved = await go({ ticket:k => rawTicket(k ? { channel:"ch-other" } : {}) });
  untouched(moved, "channel_changed");
  assert.deepEqual(moved.w.confirmed, { word:"failed", text:null });
});

test("history: STOP, another chat, ambiguity, truncation, no clear Hi or an existing note stop with no post", async () => {
  const stopMsg = by => ({ message:{ type:"chat", content:{ text:"STOP" } }, ...(by ? { sent_by:by } : {}) });
  for (const [history, want] of [
    [(k, m) => ({ messages:[...m, stopMsg("client")] }), "stop_received"], [(k, m) => ({ messages:[...m, stopMsg()] }), "stop_received"],
    [(k, m) => ({ messages:[...m, stopMsg("someone")] }), "stop_received"], [(k, m) => ({ messages:[...m, { message:{ type:"chat", content:{ button:{ text:"stop" } } } }] }), "stop_received"],
    [(k, m) => ({ messages:[...m, { ...hi, channel:"ch-other" }] }), "other_chat"], [(k, m) => ({ messages:[...m, { ...hi, chat_id:4243 }] }), "other_chat"],
    [(k, m) => ({ messages:m, data:m }), "history_ambiguous"], [(k, m) => ({ messages:m, data:{ messages:m } }), "history_ambiguous"],
    [() => ({}), "history_ambiguous"], [() => ({ items:[hi] }), "history_ambiguous"], [() => "none", "history_ambiguous"],
    [(k, m) => ({ messages:[...m, "Hi"] }), "history_ambiguous"], [(k, m) => ({ messages:[...m, { content:{ text:"Hi" } }] }), "history_ambiguous"],
    [() => ({ messages:[] }), "history_incomplete"], [(k, m) => ({ messages:Array.from({ length:50 }, () => hi) }), "history_incomplete"],
    [(k, m) => ({ messages:m, has_more:true }), "history_incomplete"], [(k, m) => ({ data:{ messages:m, next:"abc" } }), "history_incomplete"],
    [() => ({ messages:[sentTemplate] }), "no_client_hi"], [() => ({ messages:[sentTemplate, { message:{ type:"chat", content:{ text:"Hi" } } }] }), "no_client_hi"],
    [() => ({ messages:[sentTemplate, { message:{ type:"chat", content:{ text:"Hi" } }, sent_by:"client", created_by:"agent" }] }), "no_client_hi"],
    [() => ({ messages:[sentTemplate, { message:{ type:"chat", content:{ text:"hi there" } }, sent_by:"client" }] }), "no_client_hi"],
    [(k, m) => ({ messages:[...m, { message:{ type:"note", content:{ text:"earlier" } }, sent_by:"agent" }] }), "note_exists"],
    [() => ({ ok:false, status:403, data:{} }), "history_ambiguous"],
  ]) {
    const r = await go({ history });
    untouched(r, want);
    assert.equal(r.w.sql.length, 0, want);
  }
  // A STOP in either place counts when text and button are both present and disagree, unless clearly ours.
  const both = (t, b, who, outer) => ({ message:{ type:"chat", content:{ text:t, ...(outer ? {} : { button:{ text:b } }) }, ...(outer ? { button:{ text:b } } : {}) }, ...(who ? { sent_by:who } : {}) });
  for (const m2 of [both("Hi", "STOP", "client"), both("stop", "Hi", "client"), both("Hi", "Stop.", null), both("Hi", "unsubscribe", "someone"),
    both("Hi", "STOP", "client", true), both("ok", "STOP", null, true)])
    untouched(await go({ history:(k, m) => ({ messages:[...m, m2] }) }), "stop_received");
  assert.equal((await go({ history:(k, m) => ({ messages:[...m, both("Hi", "STOP", "agent")] }) })).status, "note_verified");
  assert.equal((await go({ history:(k, m) => ({ messages:[...m, both("Hi", "Hi", "client")] }) })).status, "note_verified");
  // Accepted shapes: data.messages, a data array, a button Hi.
  for (const history of [(k, m) => ({ data:{ messages:m } }), (k, m) => ({ data:m }),
    (k, m) => ({ messages:m.map(x => x === hi ? { message:{ type:"chat", content:{ button:{ text:"Hi" } } }, by:"customer" } : x) })])
    assert.equal((await go({ history })).status, "note_verified");
  // A STOP that arrives after the claim stops before the post.
  const late = await go({ history:(k, m) => ({ messages:k ? [...m, stopMsg()] : m }) });
  untouched(late, "stop_received");
  assert.deepEqual(late.w.confirmed, { word:"failed", text:null });
});

test("the post: success must be explicit and for this chat; a refusal is failed, anything else uncertain, never repeated", async () => {
  for (const [send, want, word] of [
    [() => ({ ok:false, status:403, data:{ success:false } }), "post_refused", "failed"], [() => ({ ok:false, status:400, data:null }), "post_refused", "failed"],
    [() => ({ ok:true, status:200, data:{ success:"true", data:{ chat_id:channelId } } }), "post_uncertain", "uncertain"],
    [() => ({ ok:true, status:200, data:{ data:{ chat_id:channelId } } }), "post_uncertain", "uncertain"],
    [() => ({ ok:true, status:200, data:{ success:true } }), "post_uncertain", "uncertain"],
    [() => ({ ok:true, status:200, data:{ success:true, data:{ chat_id:4243 } } }), "post_uncertain", "uncertain"],
    [() => ({ ok:true, status:200, data:{ success:true, chat_id:channelId, data:{ chat_id:4243 } } }), "post_uncertain", "uncertain"],
    [() => ({ ok:false, status:500, data:{} }), "post_uncertain", "uncertain"], [() => ({ ok:false, status:429, data:{} }), "post_uncertain", "uncertain"],
    [() => ({ ok:false, status:403, data:{ success:true } }), "post_uncertain", "uncertain"], [() => null, "post_uncertain", "uncertain"],
    [() => new Error("socket"), "post_uncertain", "uncertain"],
  ]) {
    const r = await go({ send });
    assert.equal(r.status, want);
    assert.equal(r.w.sends().length, 1);
    assert.deepEqual(r.w.confirmed, { word, text:null });
  }
  const flat = await go({ send:() => ({ ok:true, status:200, data:{ success:true, chat_id:String(channelId) } }) });
  assert.equal(flat.status, "note_verified");
});

test("read-back and confirmation: only the identical note is verified, and a failed confirmation is not repeated", async () => {
  for (const [o, want] of [[{ stored:text + " " }, "readback_mismatch"], [{ stored:"Hi" }, "readback_mismatch"],
    [{ history:(k, m) => ({ messages:k < 2 ? m.filter(x => x.message.type !== "note") : [...m, { message:{ type:"chat", content:{ text:"stop" } } }] }) }, "readback_stop_received"],
    [{ ticket:k => rawTicket(k < 2 ? {} : { assignee_id:"630640" }) }, "readback_wrong_owner"],
    [{ ticket:k => rawTicket(k < 2 ? {} : { channel:"ch-other" }) }, "readback_ticket_mismatch"]]) {
    const r = await go(o);
    assert.equal(r.status, want);
    assert.equal(r.w.sends().length, 1);
    assert.deepEqual(r.w.confirmed, { word:"uncertain", text:null });
  }
  for (const confirmAnswer of ["uncertain", "failed"]) {
    const r = await go({ confirmAnswer });
    assert.equal(r.status, "confirm_unverified");
    assert.equal(r.w.sends().length, 1);
  }
});

test("the bridge is standalone: one import, no credential, environment, network, timer or log of its own", () => {
  const src = readFileSync(new URL("../../services/website-hello/note-bridge.mjs", import.meta.url), "utf8");
  assert.deepEqual(src.match(/^import .*$/gm), ['import { noteHeader, runNoteCompanion } from "./note-companion.mjs";']);
  assert.ok(!/\brequire\s*\(|process\.|Deno\.|globalThis|\bfetch\s*\(|XMLHttpRequest|WebSocket|console\.|setTimeout|setInterval|authkey|hello-session|HELLO-SESSION|Authorization/i.test(src));
  assert.ok(!/(?<!\d)(?:\+?91)?[6-9]\d{9}(?!\d)/.test(src));
  assert.equal((src.match(/"\/v2\/send\/"/g) ?? []).length, 1);
  assert.deepEqual([...new Set(src.match(/https?:\/\/[^"' ]+/g))], ["https://api.phone91.com"]);
  // Not referenced from the website worker or the browser app.
  const used = spawnSync("rg", ["-l", "note-bridge|note-companion", "src", "supabase/functions"],
    { cwd:new URL("../../", import.meta.url), encoding:"utf8" });
  assert.equal(used.status, 1, "no file matches");
  assert.equal(used.stdout.trim(), "");
});
