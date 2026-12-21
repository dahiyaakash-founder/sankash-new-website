// Node 24. Synthetic values only; these tests never make a network request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { agents, base, copyFor, generalTemplate, sender } from "../functions/_shared/website-hello.ts";
import { handoff, instant, readReport, reportFields } from "../functions/_shared/website-handoff.ts";

const key = "synthetic-account-key";
const phone = "9000000002";
const provider = "synthetic-req-01";
const META = "wamid.SyntheticHandoff01==";
const NANCI = agents.nanci.id;
const T0 = Date.UTC(2026, 0, 5, 6, 0, 0);
const rendered = copyFor({ route:"nanci", firstName:"Test", onboarding:false }).text;
const input = { phone, route:"nanci", provider, acceptedAt:T0, rendered };
const emptyList = { status:"success", chat_channels:[], total_ticket_count:0 };
const reply = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const sentIso = new Date(T0 + 2000).toISOString();
const reportRow = (over = {}) => ({ status:"delivered", requestId:provider, uuid:META, integratedNumber:sender,
  customerNumber:"91" + phone, direction:1, templateName:generalTemplate, sentTime:sentIso, ...over });
const report = (...rows) => ({ status:"success", data:rows });
const strict = (over = {}) => ({ message_type:"button", timetoken:T0 + 20000, content:{ text:"Hi" }, replyMsgId:META, ...over });
const quoted = () => [{ type:"BODY", text:rendered.replace(/\n/g, "<br />") },
  { type:"BUTTONS", buttons:[{ text:"Hi", type:"QUICK_REPLY" }] }];
const fallback = (over = {}) => ({ message_type:"button", timetoken:T0 + 20000, content:{ text:"Hi" },
  replied_msg_type:"template", replied_msg_content:quoted(), replied_msg_timestamp:(T0 + 2000) / 1000 + 0.482, ...over });
const row = (owner, last, over = {}) => ({ id:4242, origin:"whatsapp", is_deleted:false, is_blocked:false, state:"open",
  inbox_ids:[{ origin:"whatsapp", inbox_id:8102 }], customer_number:"91" + phone, whatsapp_number:sender,
  created_at:new Date(T0 + 15000).toISOString(), assignee_id:owner, assignee_type:owner ? "agent" : null,
  last_message_by:"client", last_message:last, ...over });
const one = r => ({ status:"success", total_ticket_count:1, chat_channels:[r] });

function world(o = {}) {
  const w = { calls:[], owner:null, last:strict(), over:{}, reports:[report(reportRow())], others:{},
    put:x => { x.owner = NANCI; return reply(200, { status:"success" }); },
    open:x => one(row(x.owner, x.last, x.over)), opens:0, ...o };
  w.http = async (url, init) => {
    const u = new URL(String(url));
    w.calls.push({ url:u, init });
    if (init.method === "PUT") return w.put(w);
    if (u.pathname.endsWith("/report/logs/wa")) {
      const next = w.reports.length > 1 ? w.reports.shift() : w.reports[0];
      return next instanceof Response ? next.clone() : reply(200, next);
    }
    const type = u.searchParams.get("type");
    if (type !== "open") return reply(200, w.others[type] ?? emptyList);
    const body = w.open(w, w.opens++);
    return body instanceof Response ? body : reply(200, body);
  };
  w.puts = () => w.calls.filter(c => c.init.method === "PUT");
  return w;
}
function store(o = {}) {
  const s = { log:[], allow:() => true, putOk:true, puts:0, finished:null, suppressed:0, ...o };
  s.permitted = async () => { s.log.push(["permitted"]); return s.allow(s); };
  s.receipt = async (...a) => { s.log.push(["receipt", ...a]); return s.receiptOk ?? true; };
  s.reply = async (...a) => { s.log.push(["reply", ...a]); return s.replyOk ?? true; };
  s.markPut = async c => { s.log.push(["markPut", c]); if (!s.putOk || s.puts) return false; s.puts++; return true; };
  s.finish = async (...a) => { s.log.push(["finish", ...a]); s.finished = a; return s.finishOk ?? true; };
  s.suppress = async () => { s.suppressed++; };
  return s;
}
async function run(w, s = store(), opts = {}) {
  let t = T0 + 30000;
  const delays = [];
  const out = await handoff(opts.input ?? input, opts.key ?? key, s,
    { http:w.http, now:() => t, delay:async ms => { delays.push(ms); t += ms; } });
  // Isolation: the provider is only ever read, plus at most one assignment. Never a send.
  for (const c of w.calls) {
    assert.ok(c.url.href.startsWith(base), "only the control API");
    assert.ok(["GET", "PUT"].includes(c.init.method));
    assert.equal(c.init.redirect, "error");
    if (c.init.method === "GET") assert.equal(c.init.body, undefined);
    assert.ok(!c.url.pathname.includes("whatsapp-outbound") && !c.url.pathname.includes("note"));
  }
  assert.ok(w.puts().length <= 1, "never more than one assignment");
  assert.ok(delays.reduce((a, b) => a + b, 0) < 110000);
  const text = JSON.stringify(out);
  for (const leak of [key, phone, META, "Test", "control.msg91"]) assert.ok(!text.includes(leak));
  assert.equal(out.handoff, "incomplete");
  return { out, s, w, delays };
}
const held = async (w, reason, s) => {
  const r = await run(w, s);
  assert.equal(r.out.owner, "unverified");
  assert.equal(r.out.reason, reason);
  assert.equal(r.out.note, "not_started");
  assert.equal(r.w.puts().length, 0, "no assignment for " + reason);
  assert.deepEqual(r.s.finished.slice(0, 2), ["review", reason]);
  return r;
};

test("strict Meta quote: one report read, one assignment, read back as Nanci", async () => {
  const { out, s, w } = await run(world());
  assert.deepEqual(out, { owner:"assigned_by_system", note:"pending_companion", handoff:"incomplete",
    reason:"owner_verified", proof:"meta_quote", channel:4242 });
  const rep = w.calls[0].url;
  assert.equal(rep.origin + rep.pathname, "https://control.msg91.com/api/v5/report/logs/wa");
  assert.deepEqual(Object.fromEntries(rep.searchParams), { requestId:provider, startDate:"2026-01-05",
    endDate:"2026-01-05", limit:"2", fields:reportFields });
  assert.equal(reportFields, "status,requestId,uuid,integratedNumber,customerNumber,direction,templateName,sentTime");
  for (const c of w.calls.filter(c => c.url.pathname.includes("tickets"))) {
    assert.equal(c.url.searchParams.get("cc_inboxes"), "65514");
    assert.equal(c.url.searchParams.get("queue"), "91" + phone);
    assert.equal(c.url.searchParams.get("page_size"), "2");
  }
  const [put] = w.puts();
  assert.equal(put.url.href, base + "hello/ticket-assign");
  assert.deepEqual(JSON.parse(put.init.body), { channel:4242, type:"chat", assignee_type:"agent", assignee_id:NANCI });
  // The attempt is recorded in the database before the request leaves.
  const names = s.log.map(x => x[0]);
  assert.ok(names.indexOf("markPut") > names.indexOf("reply") && names.indexOf("reply") > names.indexOf("receipt"));
  assert.ok(w.calls.findIndex(c => c.init.method === "PUT") > 0);
  assert.deepEqual(s.log.find(x => x[0] === "receipt"), ["receipt", "delivered", META, sentIso]);
  assert.deepEqual(s.log.find(x => x[0] === "reply"), ["reply", "meta_quote", META, new Date(T0 + 20000).toISOString()]);
  assert.deepEqual(s.finished, ["owner_assigned", "owner_verified", 4242]);
});

test("fallback: quoted template, exact button and send time give a distinct proof with no Meta ID", async () => {
  const { out, s, w } = await run(world({ last:fallback() }));
  assert.equal(out.owner, "assigned_by_system");
  assert.equal(out.proof, "template_quote_time");
  assert.deepEqual(s.log.find(x => x[0] === "reply"), ["reply", "template_quote_time", null, new Date(T0 + 20000).toISOString()]);
  assert.equal(w.puts().length, 1);
  // Line breaks may arrive as real newlines; a string timestamp is the same value.
  const alt = fallback({ replied_msg_timestamp:String((T0 + 2000) / 1000) + ".5" });
  alt.replied_msg_content[0].text = rendered;
  assert.equal((await run(world({ last:alt }))).out.proof, "template_quote_time");
});

test("fallback is refused on any inconsistency, with a specific reason and no write", async () => {
  const body = f => { const l = fallback(); f(l.replied_msg_content, l); return l; };
  const cases = [
    [{ last:fallback(), reports:[report(reportRow({ sentTime:"2026-01-05 11:30:02" }))] }, "sent_time_ambiguous"],
    [{ last:fallback(), reports:[report(reportRow({ sentTime:undefined }))] }, "sent_time_ambiguous"],
    [{ last:fallback({ replied_msg_timestamp:(T0 + 3000) / 1000 }) }, "quote_time_mismatch"],
    [{ last:fallback({ replied_msg_timestamp:(T0 + 2000) / 1000, timetoken:T0 + 2000 }), over:{ created_at:new Date(T0 + 1000).toISOString() } }, "quote_time_mismatch"],
    [{ last:fallback({ timetoken:T0 + 2500 }) }, "reply_stale"],
    [{ last:fallback({ replied_msg_timestamp:"soon" }) }, "quote_shape"],
    [{ last:fallback({ replied_msg_timestamp:T0 + 2000 }) }, "quote_shape"],
    [{ last:fallback({ replied_msg_type:"text" }) }, "quote_shape"],
    [{ last:body(c => { c[0].text = c[0].text.replace("Test", "Other"); }) }, "quote_template_mismatch"],
    [{ last:body(c => { c[0].text = c[0].text.replace("Nanci", "Jaya"); }) }, "quote_template_mismatch"],
    [{ last:body(c => { c[0].text = c[0].text.replace("travel insurance enquiry", "website enquiry"); }) }, "quote_template_mismatch"],
    [{ last:body(c => { c[1].buttons.push({ text:"Hi", type:"QUICK_REPLY" }); }) }, "quote_template_mismatch"],
    [{ last:body(c => { c[1].buttons[0].type = "URL"; }) }, "quote_template_mismatch"],
    [{ last:body(c => { c[1].buttons[0].text = "hi"; }) }, "quote_template_mismatch"],
    [{ last:body(c => { c[1].buttons[0].payload = "x"; }) }, "quote_template_mismatch"],
    [{ last:body(c => { c.push({ type:"FOOTER", text:"x" }); }) }, "quote_template_mismatch"],
    [{ last:body(c => { c.reverse(); }) }, "quote_template_mismatch"],
    [{ last:fallback({ replied_msg_content:"Hi" }) }, "quote_template_mismatch"],
    [{ last:fallback(), over:{ created_at:undefined } }, "ticket_age_unknown"],
    [{ last:{ ...fallback(), message:{ ...fallback(), replied_msg_timestamp:(T0 + 2000) / 1000 + 0.1 } } }, "quote_ambiguous"],
    [{ last:fallback({ replyMsgId:"wamid.SomeoneElse0001==" }) }, "quote_mismatch"],
  ];
  for (const [i, [o, reason]] of cases.entries()) {
    try { await held(world(o), reason); } catch (e) { throw new Error(`case ${i} (${reason}): ` + e.message); }
  }
});

test("provider time wrappers: zoned, or one unambiguous UTC or IST wall clock, and nothing looser", async () => {
  // T0 is 06:00:00 UTC, 11:30:00 IST. The send was two seconds later, the ticket fifteen.
  const good = [sentIso, { value:sentIso }, { value:"2026-01-05T11:30:02+05:30" }, { value:"2026-01-05T06:00:02" },
    { value:"2026-01-05T11:30:02" }, { value:"2026-01-05T11:30:02.731" }, "2026-01-05T06:00:02", "2026-01-05T11:30:02.4",
    Math.floor((T0 + 2000) / 1000)];
  for (const sentTime of good) {
    const r = await run(world({ last:fallback(), reports:[report(reportRow({ sentTime }))] }));
    assert.equal(r.out.proof, "template_quote_time", JSON.stringify(sentTime));
    assert.equal(r.s.log.find(x => x[0] === "receipt")[3].slice(0, 19), "2026-01-05T06:00:02");
    assert.equal(r.s.log.find(x => x[0] === "reply")[2], null);
  }
  const bad = ["2026-01-05 11:30:02", "2026-01-05 06:00:02", { value:"2026-01-05 11:30:02" }, { value:"2026-01-05T11:30:02", zone:"IST" },
    { value:"2026-01-05T06:00" }, { value:"05/01/2026 11:30:02" }, { value:"about 11:30" }, { value:T0 + 2000 }, { value:String(T0 + 2000) },
    { value:"2026-02-30T06:00:02" }, { value:"2026-01-05T24:00:02" }, { value:"2026-01-05T09:00:02" }, { value:"2026-01-05T05:59:02" },
    { value:"2026-01-05T06:10:02" }, { value:"2026-01-04T11:30:02" }, { time:"2026-01-05T06:00:02" }, ["2026-01-05T06:00:02"], null, "", true];
  for (const sentTime of bad) {
    await held(world({ last:fallback(), reports:[report(reportRow({ sentTime }))] }), "sent_time_ambiguous");
    // The strict Meta quote does not depend on the send time at all.
    assert.equal((await run(world({ reports:[report(reportRow({ sentTime }))] }))).out.proof, "meta_quote");
  }
  // A zoned send time outside this test contradicts the receipt on either path.
  for (const sentTime of [new Date(T0 + 600000).toISOString(), { value:new Date(T0 - 60000).toISOString() }])
    for (const last of [fallback(), strict()]) await held(world({ last, reports:[report(reportRow({ sentTime }))] }), "report_mismatch");
  // The wall clock must be the same second the reply quotes.
  await held(world({ last:fallback(), reports:[report(reportRow({ sentTime:{ value:"2026-01-05T11:30:03" } }))] }), "quote_time_mismatch");
  await held(world({ last:fallback(), reports:[report(reportRow({ sentTime:{ value:"2026-01-05T06:00:01.999" } }))] }), "quote_time_mismatch");
});

test("ticket created_at: Hello's bare date-time is read only as one unambiguous new moment", async () => {
  for (const created_at of ["2026-01-05 06:00:15", "2026-01-05 11:30:15", "2026-01-05T11:30:15", new Date(T0 + 15000).toISOString()])
    for (const last of [fallback(), strict()]) {
      const r = await run(world({ last, over:{ created_at } }));
      assert.equal(r.out.owner, "assigned_by_system", created_at);
    }
  for (const created_at of ["2026-01-05 08:00:15", "2026-01-05 05:00:15", "2026-01-04 11:30:15", "2026-01-05 11:35:15",
    "2026-13-05 06:00:15", "2026-01-05 06:60:15", "2026-01-05", "yesterday", "05-01-2026 11:30:15", T0 + 15000 + 3600000,
    new Date(T0 - 86400000).toISOString(), new Date(T0 + 3600000).toISOString(), { value:"2026-01-05 06:00:15" }, true])
    for (const last of [fallback(), strict()]) await held(world({ last, over:{ created_at } }), "ticket_not_new");
  for (const last of [fallback(), strict()]) await held(world({ last, over:{ created_at:undefined } }), "ticket_age_unknown");
  // Still new, but the reply is dated before the ticket existed.
  await held(world({ last:strict({ timetoken:T0 + 4000 }) }), "reply_stale");
});

test("echo, deleted quote and conflicting quote details are refused on both paths", async () => {
  for (const make of [strict, fallback]) {
    await held(world({ last:make({ is_echo_message:true }) }), "reply_echo");
    await held(world({ last:make({ content:{ text:"Hi", is_echo_message:true } }) }), "reply_echo");
    await held(world({ last:make(), over:{ is_echo_message:true } }), "reply_echo");
    await held(world({ last:make({ replied_msg_deleted:true }) }), "quote_deleted");
    await held(world({ last:make(), over:{ replied_msg_deleted:true } }), "quote_deleted");
    await held(world({ last:make({ replied_msg_id:"wamid.SomeoneElse0001==" }) }), make === strict ? "quote_mismatch" : "quote_conflict");
  }
  // An explicit ID of ours with quote details that describe something else.
  const other = quoted(); other[0].text = "A different message";
  for (const extra of [{ replied_msg_type:"text" }, { replied_msg_content:other }, { replied_msg_timestamp:(T0 + 9000) / 1000 },
    { replied_msg_timestamp:"soon" }]) await held(world({ last:{ ...fallback(extra), replyMsgId:META } }), "quote_conflict");
  await held(world({ last:{ ...fallback(), replyMsgId:META, context:{ id:"wamid.SomeoneElse0001==" } } }), "quote_mismatch");
  // Consistent details next to an explicit ID stay a Meta quote; the fallback is never used to upgrade.
  const both = await run(world({ last:{ ...fallback(), replyMsgId:META } }));
  assert.equal(both.out.proof, "meta_quote");
  assert.deepEqual(both.s.log.find(x => x[0] === "reply").slice(1, 3), ["meta_quote", META]);
  // A named ID of ours alone is not a quote and not a proof.
  await held(world({ last:strict({ replyMsgId:undefined, replied_msg_id:META }) }), "quote_missing");
});

test("a bare Hi, plain text, echo, deletion, a wrong quote, or a stale or future reply never writes", async () => {
  const cases = [
    [strict({ replyMsgId:undefined }), "quote_missing"],
    [strict({ replyMsgId:"wamid.SomeoneElse0001==" }), "quote_mismatch"],
    [strict({ context:{ id:"wamid.SomeoneElse0001==" } }), "quote_mismatch"],
    [strict({ message_type:"text" }), "reply_not_button"],
    [strict({ message_type:undefined }), "reply_not_button"],
    [strict({ content:{ text:"Hi there" } }), "reply_not_hi"],
    [strict({ content:{ text:"hi" } }), "reply_not_hi"],
    [strict({ content:{} }), "reply_not_hi"],
    [strict({ is_echo:true }), "reply_echo"],
    [strict({ is_deleted:true }), "reply_deleted"],
    [strict({ timetoken:T0 - 60000 }), "reply_stale"],
    [strict({ timetoken:T0 + 600000 }), "reply_future"],
    [strict({ timetoken:Math.floor((T0 + 20000) / 1000) }), "reply_no_time"],
    [strict({ timetoken:undefined }), "reply_no_time"],
    [fallback({ message_type:"text" }), "reply_not_button"],
  ];
  for (const [last, reason] of cases) await held(world({ last }), reason);
  // context.id alone is an accepted explicit quote.
  assert.equal((await run(world({ last:strict({ replyMsgId:undefined, context:{ id:META } }) }))).out.proof, "meta_quote");
});

test("no reply yet, or no ticket, ends as a hold after bounded polling under 110 seconds", async () => {
  const a = await held(world({ over:{ last_message_by:"agent" } }), "await_reply");
  assert.equal(a.delays.length, 7);
  const b = await held(world({ open:() => emptyList }), "await_ticket");
  assert.ok(b.delays.reduce((x, y) => x + y, 0) <= 60000);
  // Permission is re-read after every delay.
  assert.ok(b.s.log.filter(x => x[0] === "permitted").length >= b.delays.length);
});

test("wrong owner, team, draft, wrong channel or more than one conversation is held", async () => {
  await held(world({ owner:630640 }), "keep_owner");
  await held(world({ over:{ team_id:5 } }), "protected_owner");
  await held(world({ over:{ assignee_type:"team", assignee_id:7 } }), "protected_owner");
  await held(world({ over:{ draft_exist:true } }), "ticket_mismatch");
  await held(world({ over:{ origin:"web" } }), "ticket_mismatch");
  await held(world({ over:{ inbox_ids:[{ origin:"whatsapp", inbox_id:65514 }] } }), "ticket_mismatch");
  await held(world({ over:{ inbox_ids:[{ origin:"whatsapp", inbox_id:8102 }, { origin:"whatsapp", inbox_id:9001 }] } }), "ticket_mismatch");
  await held(world({ over:{ customer_number:"919000000009" } }), "ticket_mismatch");
  await held(world({ over:{ is_deleted:true } }), "ticket_mismatch");
  await held(world({ over:{ is_blocked:true } }), "ticket_mismatch");
  await held(world({ over:{ state:"close" } }), "ticket_mismatch");
  await held(world({ over:{ created_at:new Date(T0 - 86400000).toISOString() } }), "ticket_not_new");
  await held(world({ open:x => ({ status:"success", total_ticket_count:2, chat_channels:[row(null, x.last), row(null, x.last, { id:4243 })] }) }), "ticket_ambiguous");
  await held(world({ others:{ close:one(row(null, strict(), { id:99, state:"close" })) } }), "ticket_ambiguous");
  await held(world({ others:{ snooze:one(row(null, strict(), { id:98 })) } }), "ticket_ambiguous");
  await held(world({ open:() => reply(200, "<html>") }), "ticket_invalid");
  await held(world({ open:() => ({ status:"success", chat_channels:[] }) }), "ticket_invalid");
  await held(world({ open:() => reply(403, { message:"denied" }) }), "ticket_http_403");
});

test("already owned by Nanci is reported as such, with no write and no credit", async () => {
  const { out, s, w } = await run(world({ owner:NANCI }));
  assert.equal(out.owner, "already_owned");
  assert.equal(out.note, "pending_companion");
  assert.equal(w.puts().length, 0);
  assert.equal(s.puts, 0);
  assert.deepEqual(s.finished, ["already_owned", "owner_already_nanci", 4242]);
});

test("race: an owner or message change between the two reads stops before the write", async () => {
  await held(world({ open:(x, n) => one(row(n ? 630640 : null, x.last)) }), "thread_changed");
  await held(world({ open:(x, n) => one(row(n ? NANCI : null, x.last)) }), "thread_changed");
  await held(world({ open:(x, n) => one(row(null, strict({ timetoken:T0 + 20000 + n }))) }), "thread_changed");
  await held(world({ open:(x, n) => n ? emptyList : one(row(null, x.last)) }), "thread_changed");
  await held(world({ open:(x, n) => one(row(null, x.last, { id:4242 + n })) }), "thread_changed");
});

test("the assignment is never repeated: refused permit, provider error, lost answer, unconfirmed read-back", async () => {
  await held(world(), "no_permission", store({ putOk:false }));
  for (const [put, reason] of [
    [() => reply(500, {}), "assign_http_500"], [() => reply(403, {}), "assign_http_403"],
    [() => reply(200, "not json"), "assign_unconfirmed"], [() => reply(200, { status:"Failure" }), "assignment_rejected"],
    [() => reply(200, { status:"success" }), "owner_unconfirmed"],
    [x => { x.owner = 630640; return reply(200, { status:"success" }); }, "keep_owner"],
    [() => { throw new Error("socket"); }, "assign_unconfirmed"],
  ]) {
    const { out, s, w } = await run(world({ put }));
    assert.equal(out.owner, "unverified");
    assert.equal(out.reason, reason);
    assert.equal(w.puts().length, 1);
    assert.equal(s.puts, 1);
    assert.equal(s.finished[0], "review");
  }
});

test("STOP uses the existing suppression routine and aborts", async () => {
  for (const last of [strict({ content:{ text:"STOP" } }), { message_type:"text", timetoken:T0 + 20000, content:{ text:"stop" } }]) {
    const r = await held(world({ last }), "stop_received");
    assert.equal(r.s.suppressed, 1);
  }
  // STOP arriving between the two reads.
  const r = await held(world({ open:(x, n) => one(row(null, n ? strict({ content:{ text:"Stop" } }) : x.last)) }), "stop_received");
  assert.equal(r.s.suppressed, 1);
});

test("receipt: missing, failed, denied, ambiguous, mismatched or malformed is held", async () => {
  const cases = [
    [[report()], "delivery_unknown"], [[report(reportRow({ status:"sent" }))], "delivery_unknown"],
    [[report(reportRow({ status:"failed" }))], "delivery_failed"], [[report(reportRow({ status:"weird" }))], "delivery_unknown"],
    [[reply(403, { message:"denied" })], "report_http_403"], [[reply(401, {})], "report_http_401"], [[reply(500, {})], "report_http_500"],
    [[report(reportRow(), reportRow())], "report_ambiguous"],
    [[report(reportRow({ requestId:"synthetic-req-02" }))], "report_mismatch"],
    [[report(reportRow({ customerNumber:"919000000009" }))], "report_mismatch"],
    [[report(reportRow({ integratedNumber:"919000000000" }))], "report_mismatch"],
    [[report(reportRow({ templateName:"other_template" }))], "report_mismatch"],
    [[report(reportRow({ direction:0 }))], "report_mismatch"],
    [[report(reportRow({ sentTime:new Date(T0 - 3600000).toISOString() }))], "report_mismatch"],
    [[report(reportRow({ uuid:"12345" }))], "report_no_meta_id"], [[report(reportRow({ uuid:undefined }))], "report_no_meta_id"],
    [[reply(200, "<html>")], "report_invalid"], [[{ status:"fail", data:[] }], "report_invalid"],
    [[{ status:"success" }], "report_invalid"], [[{ status:"success", hasError:true, data:[reportRow()] }], "report_invalid"],
  ];
  for (const [reports, reason] of cases) {
    const r = await held(world({ reports }), reason);
    assert.ok(!r.s.log.some(x => x[0] === "reply" || x[0] === "markPut"));
  }
  await held(world(), "receipt_rejected", store({ receiptOk:false }));
  await held(world(), "reply_rejected", store({ replyOk:false }));
  // Delivery that arrives on a later poll is used; a read receipt counts too.
  const late = await run(world({ reports:[report(), report(reportRow({ status:"sent" })), report(reportRow({ status:"read" }))] }));
  assert.equal(late.out.owner, "assigned_by_system");
  assert.deepEqual(late.delays, [8000, 8000]);
  assert.throws(() => readReport(null, input, T0 + 30000));
  assert.equal(instant("2026-01-05 11:30:02"), null);
  assert.equal(instant("2026-01-05T11:30:02+05:30"), T0 + 2000);
  assert.equal(instant(Math.floor(T0 / 1000)), T0);
});

test("permission withdrawn at any step stops every further provider request", async () => {
  for (let k = 1; k <= 4; k++) {
    let asked = 0;
    const s = store({ allow:() => ++asked < k });
    const w = world();
    const before = k === 1 ? 0 : undefined;
    const r = await run(w, s);
    assert.equal(r.out.reason, "no_permission");
    assert.equal(w.puts().length, 0);
    if (before === 0) assert.equal(w.calls.length, 0);
  }
  for (const bad of [{ key:"" }, { input:{ ...input, route:"jaya" } }, { input:{ ...input, phone:"12345" } },
    { input:{ ...input, provider:"x" } }, { input:{ ...input, rendered:"" } }, { input:{ ...input, acceptedAt:T0 + 3600000 } }]) {
    const w = world();
    const r = await run(w, store(), bad);
    assert.equal(r.out.reason, "invalid_job");
    assert.equal(w.calls.length, 0);
  }
});

// Static checks of what ships: no trigger, schedule, network call or app-role access.
const sql = readFileSync(new URL("../../drizzle/migrations/0014_website_hello_pilot_handoff.sql", import.meta.url), "utf8");
test("migration: private, additive, and identical to the reviewed script", () => {
  assert.equal(sql, readFileSync(new URL("../../services/website-hello/handoff.sql", import.meta.url), "utf8"));
  assert.ok(!/CREATE\s+(OR\s+REPLACE\s+)?TRIGGER|\bcron\.|\bnet\.|pg_net|CREATE\s+EXTENSION|\bALTER\s+TABLE\s+(?!private\.website_hello_(handoff_optin|handoffs|note_outbox)\b)/i.test(sql));
  assert.ok(!/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(public\.leads|private\.website_hello_(jobs|settings|v5_proof|stops))\b/i.test(sql));
  assert.ok(!/website_hello_v5_event\s*\(/.test(sql));
  const grants = [...sql.matchAll(/^GRANT\s+(.+?)\s+ON\s+(.+?)\s+TO\s+(.+?);$/gm)];
  assert.equal(grants.length, 7);
  for (const g of grants) {
    assert.equal(g[1], "EXECUTE");
    assert.match(g[2], /^FUNCTION public\.website_hello_handoff_(arm|begin|permitted|receipt|reply|mark_put|finish)\(/);
    assert.equal(g[3], "service_role");
  }
  for (const name of ["authorize_website_hello_handoff", "withdraw_website_hello_handoff", "claim_website_hello_note",
    "confirm_website_hello_note", "website_hello_handoff_status", "website_hello_note_text"]) {
    assert.ok(sql.includes("CREATE FUNCTION private." + name + "("));
    assert.ok(!new RegExp("GRANT[^;]*private\\." + name).test(sql));
    assert.ok(new RegExp("REVOKE ALL ON FUNCTION private\\." + name + "\\([^;]*FROM PUBLIC, anon, authenticated, service_role;").test(sql));
  }
  assert.ok(!/SECURITY DEFINER/.test(sql.slice(sql.indexOf("CREATE FUNCTION private.claim_website_hello_note"))));
  assert.match(sql, /'type', 'note', 'chat_id', _n\.channel_id, 'message_type', 'text'/);
  assert.match(sql, /'mentioned_agent_id', '\[\]'::jsonb\),\s*'new_state', 'open'\)/);
  assert.ok(sql.includes("🟠 WEBSITE LEAD · TRAVEL INSURANCE · DIRECT CUSTOMER"));
  assert.ok(sql.includes("INTERNAL TEST ONLY · No call, reply or follow-up."));
});
test("source: no real number, key or customer value, and the worker module cannot post a note or a message", () => {
  const mod = readFileSync(new URL("../functions/_shared/website-handoff.ts", import.meta.url), "utf8");
  for (const text of [sql, mod]) assert.ok(!/(?<!\d)(?:\+?91)?[6-9]\d{9}(?!\d)/.test(text));
  assert.ok(!/console\.|"POST"|whatsapp-outbound|type:\s*"note"|hello-session|phone91/.test(mod));
  assert.equal((mod.match(/method: "PUT"/g) ?? []).length, 1);
});

// The real handler, with the database client, the runtime and all I/O replaced.
const stageName = readFileSync(new URL("../functions/website-hello/index.ts", import.meta.url), "utf8")
  .match(/stage===("[^"]+") && wa==="pilot"/);
const job = () => ({ lead_id:"QA", lease:"lease", action:"send", route:"nanci", phone, reference:"SK-0123456789AB", channel_id:null });
const lead = { id:"QA", mobile_number:phone, full_name:"Test", lead_source_type:"contact_form", insurance_flag:true,
  metadata_json:{ website_whatsapp:{ version:"website_enquiry_v1", granted:true } } };
const env = { SUPABASE_SERVICE_ROLE_KEY:"website-only", SUPABASE_URL:"https://local.invalid",
  MSG91_WEBSITE_HOOK:"q".repeat(48), MSG91_AUTHKEY:key, MSG91_WEBSITE_WIDGET_TOKEN:"widget",
  WEBSITE_INBOX_MODE:"off", WEBSITE_HELLO_MODE:"pilot", WEBSITE_HELLO_TEST_STAGE:JSON.parse(stageName[1]),
  WEBSITE_HELLO_PILOT_HASH:createHash("sha256").update(phone).digest("hex"), WEBSITE_HELLO_APPROVED_GENERAL:generalTemplate,
  MSG91_WEBSITE_TEMPLATE_NAMESPACE:"11111111_2222_3333_4444_555555555555" };
let handler, rpcs = [], arm = "none", net = [], sent = false;
globalThis.Deno = { env:{ get:name => env[name] }, serve:fn => { handler = fn; } };
globalThis.handoffFixtureClient = () => ({
  from: () => { throw Error("no table access"); },
  rpc: async (name, args) => {
    rpcs.push({ name, args });
    const data = { take_website_hello_wake:true, claim_website_hello:job(), website_thread_permitted:true,
      website_thread_context:{ lead, receipt:{} }, website_hello_handoff_arm:arm, finish_website_hello:true,
      website_hello_handoff_begin:"11111111-2222-4333-8444-555555555555", website_hello_handoff_permitted:true,
      website_hello_handoff_receipt:true, website_hello_handoff_reply:true, website_hello_handoff_mark_put:true,
      website_hello_handoff_finish:true }[name];
    if (data === undefined) throw Error("unexpected database call " + name);
    return { data, error:null };
  } });
const hooks = registerHooks({ resolve(spec, ctx, next) {
  if (spec.startsWith("https://esm.sh/@supabase/")) return { shortCircuit:true,
    url:"data:text/javascript,export const createClient=globalThis.handoffFixtureClient" };
  return next(spec, ctx);
} });
await import("../functions/website-hello/index.ts?handoff");
hooks.deregister();
async function wake(mode, runtime) {
  rpcs = []; net = []; sent = false; arm = mode;
  const waits = [];
  if (runtime) globalThis.EdgeRuntime = { waitUntil:p => waits.push(p) }; else delete globalThis.EdgeRuntime;
  const before = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    net.push({ url:u, method:init.method });
    if (init.method === "POST") { sent = true; return reply(200, { status:"success", request_id:provider }); }
    if (u.pathname.endsWith("/report/logs/wa")) return reply(200, report(reportRow({ sentTime:new Date().toISOString() })));
    if (!sent || u.searchParams.get("type") !== "open") return reply(200, emptyList);
    return reply(200, one(row(NANCI, strict({ timetoken:Date.now() }), { created_at:new Date().toISOString() })));
  };
  try {
    const res = await handler(new Request("https://local.invalid/functions/v1/website-hello",
      { method:"POST", headers:{ "x-website-dispatch":crypto.randomUUID() }, body:"{}" }));
    const outcomes = await Promise.all(waits);
    return { res, waits, outcomes, names:rpcs.map(r => r.name), posts:net.filter(c => c.method === "POST") };
  } finally { globalThis.fetch = before; delete globalThis.EdgeRuntime; }
}
const finished = () => rpcs.filter(r => r.name === "finish_website_hello").map(r => [r.args._result, r.args._reason]);

test("handler: without the authorisation the existing single send is unchanged and no handoff starts", async () => {
  for (const runtime of [true, false]) {
    const r = await wake("none", runtime);
    assert.equal(r.res.status, 204);
    assert.equal(r.posts.length, 1);
    assert.equal(net.length, 4);
    assert.equal(r.waits.length, 0);
    assert.deepEqual(finished(), [["accepted", "await_ticket"]]);
    assert.ok(!r.names.some(n => n.startsWith("website_hello_handoff_") && n !== "website_hello_handoff_arm"));
  }
});

test("handler: an authorised job with no background runtime, or an unmet condition, stops before any send", async () => {
  for (const [mode, runtime, reason] of [["armed", false, "handoff_runtime_missing"], ["blocked", true, "handoff_not_ready"],
    ["blocked", false, "handoff_not_ready"], [null, true, "handoff_not_ready"], ["anything", true, "handoff_not_ready"]]) {
    const r = await wake(mode, runtime);
    assert.equal(r.res.status, 204);
    assert.equal(net.length, 0, "no provider request at all");
    assert.equal(r.waits.length, 0);
    assert.deepEqual(finished(), [["review", reason]]);
  }
});

test("handler: an authorised job sends once, then checks in the background with reads only", async () => {
  const r = await wake("armed", true);
  assert.equal(r.res.status, 204);
  assert.equal(r.posts.length, 1);
  assert.equal(r.waits.length, 1);
  assert.deepEqual(r.outcomes[0], { owner:"already_owned", note:"pending_companion", handoff:"incomplete",
    reason:"owner_already_nanci", proof:"meta_quote", channel:4242 });
  const after = net.slice(net.findIndex(c => c.method === "POST") + 1);
  assert.ok(after.length >= 4 && after.every(c => c.method === "GET"));
  const order = r.names.filter(n => n.startsWith("website_hello_handoff_") || n === "finish_website_hello");
  assert.deepEqual(order.slice(0, 3), ["website_hello_handoff_arm", "finish_website_hello", "website_hello_handoff_begin"]);
  assert.deepEqual(rpcs.find(x => x.name === "website_hello_handoff_begin").args, { _lead_id:"QA", _provider_id:provider });
  assert.deepEqual(rpcs.findLast(x => x.name === "website_hello_handoff_finish").args._result, "already_owned");
  assert.ok(!r.names.includes("website_hello_v5_event") && !r.names.includes("website_hello_event"));
});
