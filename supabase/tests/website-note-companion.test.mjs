// Node 24. Fake database and fake Hello operations only; nothing real is contacted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { noteHeader, runNoteCompanion } from "../../services/website-hello/note-companion.mjs";

const leadId = "11111111-2222-4333-8444-555555555555", channelId = 4242, phone = "9000000003";
const target = { leadId, channelId, phone };
const text = noteHeader + "Synthetic Tester · +919000000003 · tester@example.com\nCustomer request — “Cover for two travellers.”\nAssigned to Nanci · SK-0123456789AB (staff only)";
const payload = (over = {}, content = {}) => ({ type:"note", chat_id:channelId, message_type:"text",
  content:{ text, attachment:[], mentioned_agent_id:[], ...content }, new_state:"open", ...over });
const ticket = (over = {}) => ({ id:channelId, origin:"whatsapp", state:"open", is_deleted:false, is_blocked:false,
  inbox_ids:[{ origin:"whatsapp", inbox_id:8102 }], customer_number:"91" + phone, assignee_type:"agent", assignee_id:630633, ...over });
const hi = { type:"chat", by:"client", text:"Hi" };

function fake(o = {}) {
  const f = { log:[], state:"pending", messages:[hi], ticket:ticket(), payload:payload(), post:"created", confirmAnswer:null, ...o };
  f.ops = {
    db:{
      claim:async (...a) => { f.log.push(["claim", ...a]); if (f.state !== "pending") return null; f.state = "claimed"; return f.payload; },
      confirm:async (...a) => { f.log.push(["confirm", ...a]); if (f.confirmThrows) throw Error("private-row");
        if (f.state !== "claimed") return null;
        f.state = f.confirmAnswer ?? (a[2] === "verified" && a[3] === f.payload.content.text ? "verified" : a[2] === "failed" ? "failed" : "uncertain");
        return f.state; },
    },
    hello:{
      ticket:async id => { const n = f.count("ticket"); f.log.push(["ticket", id]); const t = typeof f.ticket === "function" ? f.ticket(n) : f.ticket; if (t instanceof Error) throw t; return t; },
      history:async id => { const n = f.count("history"); f.log.push(["history", id]); return typeof f.messages === "function" ? f.messages(n) : f.messages; },
      postNote:async p => { f.log.push(["post", p]); if (f.post instanceof Error) throw f.post;
        if (f.post === "created" && Array.isArray(f.messages)) f.messages = [...f.messages, { type:"note", by:"agent", text:f.stored ?? p.content.text }];
        return typeof f.post === "string" ? { result:f.post } : f.post; },
    },
  };
  f.count = name => f.log.filter(x => x[0] === name).length;
  return f;
}
async function go(o, t = target) {
  const f = fake(o);
  const out = await runNoteCompanion(t, f.ops);
  assert.deepEqual(Object.keys(out), ["status"]);
  assert.match(out.status, /^[a-z_]{1,40}$/);
  assert.ok(f.count("post") <= 1, "never more than one note");
  assert.ok(f.count("confirm") <= 1, "the outcome is recorded at most once");
  assert.ok(f.count("claim") <= 1);
  return { f, status:out.status, confirm:f.log.find(x => x[0] === "confirm")?.slice(1) };
}

test("one note: inspect, claim once, look again, post once, read back, confirm verified", async () => {
  const { f, status, confirm } = await go();
  assert.equal(status, "note_verified");
  assert.deepEqual(f.log.map(x => x[0]), ["ticket", "history", "claim", "ticket", "history", "post", "ticket", "history", "confirm"]);
  assert.deepEqual(f.log.find(x => x[0] === "claim"), ["claim", leadId, channelId]);
  assert.deepEqual(f.log.find(x => x[0] === "post")[1], payload());
  assert.deepEqual(confirm, [leadId, channelId, "verified", text]);
  assert.equal(f.state, "verified");
});

test("wrong chat, owner, inbox, phone, state, STOP, an existing note or bad history: nothing is claimed", async () => {
  const cases = [
    [{ ticket:ticket({ id:4243 }) }, "ticket_mismatch"], [{ ticket:ticket({ origin:"web" }) }, "ticket_mismatch"],
    [{ ticket:ticket({ state:"close" }) }, "ticket_mismatch"], [{ ticket:ticket({ is_blocked:true }) }, "ticket_mismatch"],
    [{ ticket:ticket({ is_deleted:true }) }, "ticket_mismatch"], [{ ticket:ticket({ draft_exist:true }) }, "ticket_mismatch"],
    [{ ticket:ticket({ inbox_ids:[{ origin:"whatsapp", inbox_id:65514 }] }) }, "ticket_mismatch"],
    [{ ticket:ticket({ inbox_ids:[{ origin:"whatsapp", inbox_id:8102 }, { origin:"whatsapp", inbox_id:9 }] }) }, "ticket_mismatch"],
    [{ ticket:ticket({ customer_number:"919000000009" }) }, "ticket_mismatch"], [{ ticket:null }, "ticket_mismatch"], [{ ticket:[ticket()] }, "ticket_mismatch"],
    [{ ticket:ticket({ assignee_id:630640 }) }, "wrong_owner"], [{ ticket:ticket({ assignee_id:null, assignee_type:null }) }, "wrong_owner"],
    [{ ticket:ticket({ assignee_type:"team" }) }, "wrong_owner"], [{ ticket:ticket({ team_id:3 }) }, "wrong_owner"],
    [{ messages:[hi, { type:"chat", by:"client", text:"STOP" }] }, "stop_received"],
    [{ messages:[hi, { type:"note", by:"agent", text:"earlier note" }] }, "note_exists"],
    [{ messages:[hi, { type:"note", by:"agent", text }] }, "note_exists"],
    [{ messages:null }, "history_invalid"], [{ messages:[{ text:"Hi" }] }, "history_invalid"], [{ messages:[hi, { type:"chat", text:7 }] }, "history_invalid"],
    [{ ticket:new Error("private-row") }, "inspect_failed"],
  ];
  for (const [o, want] of cases) {
    const { f, status } = await go(o);
    assert.equal(status, want);
    assert.equal(f.count("claim") + f.count("post") + f.count("confirm"), 0, want);
  }
  for (const bad of [{ ...target, leadId:"lead" }, { ...target, channelId:"4242" }, { ...target, channelId:0 }, { ...target, phone:"919000000003" }, null]) {
    const { f, status } = await go({}, bad);
    assert.equal(status, "invalid_input");
    assert.equal(f.log.length, 0);
  }
  assert.deepEqual(await runNoteCompanion(target, { db:{}, hello:{} }), { status:"invalid_input" });
});

test("no claim available, or a payload that is not the strict staff note: no post", async () => {
  const none = await go({ state:"claimed" });
  assert.equal(none.status, "not_claimable");
  assert.equal(none.f.count("post") + none.f.count("confirm"), 0);
  const other = text.replace("+919000000003", "+919000000009");
  for (const p of [payload({ type:"whatsapp" }), payload({ chat_id:4243 }), payload({ message_type:"template" }), payload({ new_state:"close" }),
    payload({ auto_response:true }), payload({}, { mentioned_agent_id:[630633] }), payload({}, { attachment:[{ url:"x" }] }),
    payload({}, { reply:"draft" }), payload({}, { text:text.replace("INTERNAL TEST ONLY", "INTERNAL") }), payload({}, { text:"Hi" }),
    payload({}, { text:text.replace("🟠 ", "") }), payload({}, { text:other }), payload({}, { text:text + "\nCall +919000000009" }),
    payload({}, { text:text.replace("Nanci", "Jaya") }), payload({}, { text:text.replace(" (staff only)", "") }),
    payload({}, { text:text.replace("SK-0123456789AB", "SK-12") }), payload({}, { text:text + "\nAssigned to Nanci · SK-0123456789AC (staff only)" }),
    payload({}, { text:text.replace("Tester", "<b>Tester</b>") }), payload({}, { text:noteHeader.trimEnd() }), payload({}, { text:7 }), "note", []]) {
    const { f, status, confirm } = await go({ payload:p });
    assert.equal(status, "payload_rejected");
    assert.equal(f.count("post"), 0);
    assert.deepEqual(confirm, [leadId, channelId, "failed", null]);
  }
});

test("a change between the claim and the post stops before the write and is recorded as not written", async () => {
  for (const [o, want] of [
    [{ ticket:n => ticket(n ? { assignee_id:630640 } : {}) }, "wrong_owner"],
    [{ ticket:n => ticket(n ? { state:"close" } : {}) }, "ticket_mismatch"],
    [{ messages:n => n ? [hi, { type:"chat", by:"client", text:"stop" }] : [hi] }, "stop_received"],
    [{ messages:n => n ? [hi, { type:"note", by:"agent", text:"someone else" }] : [hi] }, "note_exists"],
    [{ ticket:n => n ? new Error("down") : ticket() }, "stopped_before_post"],
  ]) {
    const { f, status, confirm } = await go(o);
    assert.equal(status, want);
    assert.equal(f.count("post"), 0);
    assert.deepEqual(confirm, [leadId, channelId, "failed", null]);
  }
});

test("a refused post is failed; anything unclear is uncertain; neither is ever tried again", async () => {
  const refused = await go({ post:"refused" });
  assert.equal(refused.status, "post_refused");
  assert.deepEqual(refused.confirm.slice(2), ["failed", null]);
  for (const post of [new Error("socket"), "queued", null, { ok:true }, { result:"success" }]) {
    const r = await go({ post });
    assert.equal(r.status, "post_uncertain");
    assert.equal(r.f.count("post"), 1);
    assert.deepEqual(r.confirm.slice(2), ["uncertain", null]);
    assert.equal(r.f.log.at(-1)[0], "confirm");
  }
});

test("read-back must show the same single note, the exact text and Nanci still assigned", async () => {
  for (const [o, want] of [
    [{ stored:text + " " }, "readback_mismatch"], [{ stored:"" }, "readback_mismatch"],
    [{ messages:() => [hi] }, "readback_mismatch"],
    [{ messages:n => n < 2 ? [hi] : [hi, { type:"note", text }, { type:"note", text }] }, "readback_mismatch"],
    [{ messages:n => n < 2 ? [hi] : [hi, { type:"chat", by:"agent", text }] }, "readback_mismatch"],
    [{ messages:n => n < 2 ? [hi] : [hi, { type:"note", text }, { type:"chat", by:"client", text:"STOP" }] }, "readback_stop_received"],
    [{ ticket:n => ticket(n < 2 ? {} : { assignee_id:630640 }) }, "readback_wrong_owner"],
    [{ ticket:n => ticket(n < 2 ? {} : { id:4243 }) }, "readback_ticket_mismatch"],
    [{ ticket:n => n < 2 ? ticket() : new Error("down") }, "post_uncertain"],
  ]) {
    const { f, status, confirm } = await go(o);
    assert.equal(status, want);
    assert.equal(f.count("post"), 1);
    assert.deepEqual(confirm.slice(2), ["uncertain", null]);
    assert.notEqual(f.state, "verified");
  }
});

test("an unsuccessful confirmation is reported, not repeated, and never turned into success", async () => {
  for (const o of [{ confirmAnswer:"uncertain" }, { confirmAnswer:"failed" }, { state:"pending", confirmThrows:true }]) {
    const { f, status } = await go(o);
    assert.equal(status, "confirm_unverified");
    assert.equal(f.count("confirm"), 1);
    assert.equal(f.count("post"), 1);
  }
});

test("the helper is pure: no import, environment, network, timer or log of its own", () => {
  const src = readFileSync(new URL("../../services/website-hello/note-companion.mjs", import.meta.url), "utf8");
  assert.ok(!/\bimport\b|\brequire\s*\(|process\.|Deno\.|globalThis|fetch\s*\(|XMLHttpRequest|WebSocket|console\.|setTimeout|setInterval|authkey|hello-session/.test(src));
  assert.ok(!/(?<!\d)(?:\+?91)?[6-9]\d{9}(?!\d)/.test(src));
  assert.equal((src.match(/ops\.hello\.postNote\(/g) ?? []).length, 1);
  assert.equal((src.match(/ops\.db\.confirm\(/g) ?? []).length, 1);
  assert.equal((src.match(/ops\.db\.claim\(/g) ?? []).length, 1);
});
