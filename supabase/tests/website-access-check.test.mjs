// Node 24. Synthetic values only; these tests never make a network request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { base, template } from "../functions/_shared/website-hello.ts";
import { deliveryTrial } from "../functions/_shared/website-v5-trial.ts";
import { accessCheck, accessQueue } from "../functions/_shared/website-access-check.ts";

const key = "synthetic-account-key";
const emptyList = { status:"success", chat_channels:[], total_ticket_count:0 };
const reply = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
function provider(...replies) {
  const calls = [];
  const http = async (url, init) => {
    calls.push({ url:new URL(String(url)), init });
    const next = replies[calls.length-1];
    if (next instanceof Error) throw next;
    return next ?? reply(200, emptyList);
  };
  return { calls, http };
}
const secretFree = out => {
  const text = JSON.stringify(out);
  for (const leak of [key, accessQueue, "control.msg91", "authkey", "private-row", "9000000002"]) assert.ok(!text.includes(leak));
};

test("three read-only lookups succeed on an empty list and report only stage, status and shape", async () => {
  const p = provider();
  const out = await accessCheck(key, p.http);
  assert.equal(out.ok, true);
  assert.deepEqual(out.steps.map(s => [s.stage, s.status, s.valid]), [["open",200,true],["snooze",200,true],["close",200,true]]);
  assert.deepEqual(out.steps[0].shape, { json:true, object:true, no_error_flags:true, status_field:"success",
    chat_channels:"empty", total_ticket_count:"zero", total_chat_count:"absent" });
  assert.deepEqual(Object.keys(out).sort(), ["ok","steps"]);
  assert.equal(p.calls.length, 3);
  for (const c of p.calls) {
    assert.equal(c.init.method, "GET");
    assert.equal(c.init.body, undefined);
    assert.equal(c.init.redirect, "error");
    assert.equal(c.url.searchParams.get("queue"), accessQueue);
    assert.equal(c.url.searchParams.get("cc_inboxes"), "65514");
  }
  assert.match(accessQueue, /^[A-Za-z0-9]+$/);
  assert.ok(!/^\d+$/.test(accessQueue));
  secretFree(out);
});

test("the request matches deliveryTrial exactly, apart from the fixed synthetic search value", async () => {
  const mine = provider();
  await accessCheck(key, mine.http);
  const real = provider();
  const job = { lead_id:"QA", lease:"lease", action:"send", route:"nanci", phone:"9000000002", reference:"SK-0123456789AB",
    channel_id:null, namespace:"11111111_2222_3333_4444_555555555555" };
  const lead = { id:"QA", mobile_number:"9000000002", full_name:"Test", lead_source_type:"contact_form", insurance_flag:true,
    metadata_json:{ website_whatsapp:{ version:"website_enquiry_v1", granted:true } } };
  // Permitted for the lookups, withdrawn before the send: the real trial makes only its three GETs.
  let asked = 0;
  const trial = await deliveryTrial(job, lead, key, async () => asked++ === 0, real.http);
  assert.equal(trial.reason, "no_permission");
  const gets = real.calls.filter(c => c.init.method === "GET");
  assert.equal(gets.length, 3);
  assert.equal(real.calls.length, 3);
  gets.forEach((theirs, i) => {
    const ours = mine.calls[i];
    assert.equal(ours.url.origin + ours.url.pathname, theirs.url.origin + theirs.url.pathname);
    assert.ok((ours.url.origin + ours.url.pathname).startsWith(base));
    const a = new URLSearchParams(ours.url.search), b = new URLSearchParams(theirs.url.search);
    assert.equal(b.get("queue"), "919000000002");
    a.delete("queue"); b.delete("queue");
    assert.equal(a.toString(), b.toString());
    assert.deepEqual(ours.init.headers, theirs.init.headers);
    assert.equal(ours.init.redirect, theirs.init.redirect);
  });
  assert.ok(template);
});

for (const status of [400, 401, 403, 500]) {
  for (const at of [0, 1, 2]) {
    test(`upstream ${status} at lookup ${at+1} stops at once with no retry`, async () => {
      const replies = Array.from({ length:at }, () => reply(200, emptyList));
      replies.push(reply(status, { message:"private-row", authkey:key }));
      const p = provider(...replies);
      const out = await accessCheck(key, p.http);
      assert.equal(out.ok, false);
      assert.equal(p.calls.length, at+1);
      assert.deepEqual(out.steps.at(-1), { stage:["open","snooze","close"][at], status, valid:false });
      secretFree(out);
    });
  }
}

test("ambiguous, malformed or non-empty replies stop the check and reveal no provider data", async () => {
  const cases = [
    [reply(200, "<html>private-row</html>"), { json:false, object:false, chat_channels:"missing" }],
    [reply(200, []), { object:false }],
    [reply(200, { ...emptyList, chat_channels:[{ id:7, customer_number:"919000000002", name:"private-row" }], total_ticket_count:1 }),
      { chat_channels:"not_empty", total_ticket_count:"other" }],
    [reply(200, { status:"success", chat_channels:[] }), { total_ticket_count:"absent", total_chat_count:"absent" }],
    [reply(200, { ...emptyList, total_chat_count:3 }), { total_chat_count:"other" }],
    [reply(200, { ...emptyList, hasError:true }), { no_error_flags:false }],
    [reply(200, { ...emptyList, errors:"private-row" }), { no_error_flags:false }],
    [reply(200, { ...emptyList, status:"fail" }), { status_field:"other" }],
    [reply(200, { chat_channels:[], total_ticket_count:"0" }), { total_ticket_count:"other" }],
  ];
  for (const [bad, flags] of cases) {
    const p = provider(bad);
    const out = await accessCheck(key, p.http);
    assert.equal(out.ok, false);
    assert.equal(p.calls.length, 1);
    assert.equal(out.steps[0].valid, false);
    for (const [name, value] of Object.entries(flags)) assert.equal(out.steps[0].shape[name], value);
    secretFree(out);
  }
  const chat = await accessCheck(key, provider(...[1,2,3].map(() => reply(200, { chat_channels:[], total_chat_count:0 }))).http);
  assert.equal(chat.ok, true);
});

test("a network failure or a missing key fails closed without a second request", async () => {
  const p = provider(new Error("private-row"));
  const out = await accessCheck(key, p.http);
  assert.deepEqual(out, { ok:false, steps:[{ stage:"open", status:null, valid:false }] });
  assert.equal(p.calls.length, 1);
  const none = provider();
  assert.deepEqual(await accessCheck("", none.http), { ok:false, steps:[] });
  assert.equal(none.calls.length, 0);
});

// The real handler, with the database client and all I/O replaced.
const source = readFileSync(new URL("../functions/website-hello/index.ts", import.meta.url), "utf8");
const stageName = source.match(/stage===("[^"]+") && wa==="pilot"/);
const good = "ab".repeat(32);
const stageEnv = () => ({ SUPABASE_SERVICE_ROLE_KEY:"website-only", SUPABASE_URL:"https://local.invalid",
  MSG91_WEBSITE_HOOK:"q".repeat(48), MSG91_AUTHKEY:key, MSG91_WEBSITE_WIDGET_TOKEN:"widget",
  WEBSITE_INBOX_MODE:"off", WEBSITE_HELLO_MODE:"pilot", WEBSITE_HELLO_TEST_STAGE:JSON.parse(stageName[1]),
  WEBSITE_HELLO_PILOT_HASH:"c".repeat(64), WEBSITE_HELLO_APPROVED_GENERAL:"unused" });
let env = stageEnv();
let handler;
const rpcs = [];
let pending = new Set([good]);
let dbFails = false;
globalThis.Deno = { env:{ get:name => env[name] }, serve:fn => { handler = fn; } };
globalThis.accessFixtureClient = () => ({
  from: () => { throw Error("no table access"); },
  rpc: async (name, args) => {
    rpcs.push({ name, args });
    if (dbFails) return { data:null, error:{ message:"private-row" } };
    if (name === "take_website_hello_access_check") return { data:pending.delete(args._nonce), error:null };
    if (name === "take_website_hello_wake") return { data:false, error:null };
    throw Error("job code reached");
  } });
const hooks = registerHooks({ resolve(spec, ctx, next) {
  if (spec.startsWith("https://esm.sh/@supabase/")) return { shortCircuit:true,
    url:"data:text/javascript,export const createClient=globalThis.accessFixtureClient" };
  return next(spec, ctx);
} });
await import("../functions/website-hello/index.ts?access-check");
hooks.deregister();
const call = (headers, { method = "POST", body = "{}", query = "" } = {}) =>
  handler(new Request("https://local.invalid/functions/v1/website-hello" + query,
    { method, headers, body: method === "POST" ? body : undefined }));
async function withProvider(replies, run) {
  const before = globalThis.fetch;
  const p = provider(...replies);
  globalThis.fetch = p.http;
  try { return await run(p); } finally { globalThis.fetch = before; }
}
const reset = () => { env = stageEnv(); rpcs.length = 0; pending = new Set([good]); dbFails = false; };
const denied = async res => { assert.equal(res.status, 403); assert.equal(await res.text(), ""); };

test("handler: the stage literal was found", () => assert.ok(stageName));

test("handler: one authorised check returns only sanitized results and never touches job code", async () => {
  reset();
  await withProvider([], async p => {
    const res = await call({ "x-website-access-check":good }, { body:'{"queue":"919000000002","type":"all"}' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const out = await res.json();
    assert.equal(out.ok, true);
    assert.equal(out.steps.length, 3);
    secretFree(out);
    assert.ok(!JSON.stringify(out).includes(good));
    assert.deepEqual(rpcs, [{ name:"take_website_hello_access_check", args:{ _nonce:good } }]);
    assert.equal(p.calls.length, 3);
    for (const c of p.calls) {
      assert.equal(c.init.method, "GET");
      assert.equal(c.init.body, undefined);
      assert.ok(!c.url.href.includes(good) && !c.url.href.includes("919000000002"));
      assert.equal(c.url.searchParams.get("queue"), accessQueue);
    }
    // Replay: the nonce is spent.
    await denied(await call({ "x-website-access-check":good }));
    assert.equal(p.calls.length, 3);
  });
});

test("handler: absent, wrong, malformed, expired or anonymous credentials get the same empty 403", async () => {
  reset();
  await withProvider([], async p => {
    const wrong = "cd".repeat(32);
    for (const headers of [
      { "x-website-access-check":"" }, { "x-website-access-check":"short" }, { "x-website-access-check":good.toUpperCase() },
      { "x-website-access-check":good + "0" }, { "x-website-access-check":crypto.randomUUID() },
      { "x-website-access-check":wrong }, { "x-website-access-check":wrong, authorization:"Bearer anon", apikey:"anon" },
      { authorization:"Bearer anon", apikey:"anon" }, {},
    ]) await denied(await call(headers));
    // A nonce in the address or the body is never read.
    await denied(await call({}, { query:"?x-website-access-check=" + good, body:JSON.stringify({ nonce:good }) }));
    assert.equal(p.calls.length, 0);
    assert.ok(rpcs.every(r => r.name === "take_website_hello_access_check"));
    assert.equal(pending.has(good), true);
    assert.equal((await call({ "x-website-access-check":good }, { method:"GET" })).status, 405);
    // Expired or already used in the database: the RPC says no.
    pending.clear();
    await denied(await call({ "x-website-access-check":good }));
    dbFails = true;
    await denied(await call({ "x-website-access-check":good }));
    assert.equal(p.calls.length, 0);
  });
});

test("handler: mixed dispatch and access-check requests are refused before any database call", async () => {
  reset();
  await withProvider([], async p => {
    const wake = crypto.randomUUID();
    for (const headers of [
      { "x-website-access-check":good, "x-website-dispatch":wake }, { "x-website-access-check":good, "x-website-dispatch":"" },
      { "x-website-access-check":"bad", "x-website-dispatch":wake },
    ]) await denied(await call(headers));
    assert.equal(rpcs.length, 0);
    assert.equal(pending.has(good), true);
    // Cross-purpose: a nonce is not a wake, and a wake is not a nonce.
    await denied(await call({ "x-website-dispatch":good }));
    assert.equal(rpcs.length, 0);
    await denied(await call({ "x-website-access-check":wake }));
    assert.equal(rpcs.length, 0);
    // A normal wake keeps its own path and never consumes an access check.
    assert.notEqual((await call({ "x-website-dispatch":wake })).status, 200);
    assert.ok(rpcs.every(r => r.name !== "take_website_hello_access_check"));
    assert.equal(pending.has(good), true);
    assert.equal(p.calls.length, 0);
  });
});

test("handler: outside the delivery-only stage, with no key or with the inbox on, nothing is requested", async () => {
  for (const change of [
    e => delete e.MSG91_AUTHKEY, e => delete e.WEBSITE_HELLO_TEST_STAGE, e => { e.WEBSITE_HELLO_TEST_STAGE = "other"; },
    e => { e.WEBSITE_HELLO_MODE = "off"; }, e => { e.WEBSITE_HELLO_MODE = "live"; }, e => delete e.WEBSITE_HELLO_MODE,
    e => { e.WEBSITE_INBOX_MODE = "pilot"; }, e => { e.WEBSITE_INBOX_MODE = "live"; }, e => delete e.WEBSITE_INBOX_MODE,
    e => { e.MSG91_AUTHKEY = e.MSG91_WEBSITE_WIDGET_TOKEN; }, e => { e.MSG91_WEBSITE_HOOK = "short"; },
    e => { e.MSG91_WEBSITE_HOOK = e.MSG91_AUTHKEY; }, e => delete e.WEBSITE_HELLO_PILOT_HASH,
    e => { e.WEBSITE_HELLO_PILOT_CHAT = "12345"; }, e => { e.WEBSITE_HELLO_PILOT_CHAT = "12345"; e.WEBSITE_HELLO_PILOT_STATE = "closed"; },
    e => { e.MSG91_WEBSITE_SERVICE_AGENT = "agent"; },
  ]) {
    reset();
    change(env);
    await withProvider([], async p => {
      // Unauthorised callers still learn nothing about the configuration.
      await denied(await call({ "x-website-access-check":"cd".repeat(32) }));
      const res = await call({ "x-website-access-check":good });
      assert.equal(res.status, 503);
      assert.equal(await res.text(), "");
      assert.equal(p.calls.length, 0);
      assert.ok(rpcs.every(r => r.name === "take_website_hello_access_check"));
      assert.equal(pending.has(good), false);
    });
  }
});

test("handler: upstream 400, 401 and 403 are reported by stage and the check stops", async () => {
  for (const status of [400, 401, 403]) {
    reset();
    await withProvider([reply(200, emptyList), reply(status, { message:"private-row" })], async p => {
      const res = await call({ "x-website-access-check":good });
      assert.equal(res.status, 200);
      const out = await res.json();
      assert.equal(out.ok, false);
      assert.deepEqual(out.steps.at(-1), { stage:"snooze", status, valid:false });
      assert.equal(p.calls.length, 2);
      assert.ok(p.calls.every(c => c.init.method === "GET"));
      assert.equal(rpcs.length, 1);
      secretFree(out);
    });
  }
});
