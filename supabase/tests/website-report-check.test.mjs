// Node 24. Synthetic values only; these tests never make a network request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { base } from "../functions/_shared/website-hello.ts";
import { accessQueue } from "../functions/_shared/website-access-check.ts";
import { reportCheck, reportProbeId } from "../functions/_shared/website-report-check.ts";

const key = "synthetic-account-key";
const T = Date.UTC(2026, 0, 5, 20, 0, 0); // 01:30 IST on the 6th
const empty = { status:"success", data:[] };
const reply = (status, body) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
function provider(...replies) {
  const calls = [];
  const http = async (url, init) => {
    calls.push({ url:new URL(String(url)), init });
    const next = replies[calls.length - 1];
    if (next instanceof Error) throw next;
    return next ?? reply(200, empty);
  };
  return { calls, http };
}
const clean = out => {
  const text = JSON.stringify(out);
  for (const leak of [key, reportProbeId, "control.msg91", "authkey", "private-row", "9000000002", "wamid"]) assert.ok(!text.includes(leak));
  assert.deepEqual(Object.keys(out).filter(k => !["ok", "status", "shape"].includes(k)), []);
  for (const v of Object.values(out.shape ?? {})) assert.ok(typeof v === "boolean" || ["success", "absent", "other", "empty", "not_empty", "missing"].includes(v));
};

test("one synthetic, request-filtered read on today's IST day; only status and shape come back", async () => {
  const p = provider();
  const out = await reportCheck(key, p.http, () => T);
  assert.deepEqual(out, { ok:true, status:200, shape:{ json:true, object:true, no_error_flags:true, status_field:"success", rows:"empty" } });
  assert.equal(p.calls.length, 1);
  const [c] = p.calls;
  assert.equal(c.url.origin + c.url.pathname, base + "report/logs/wa");
  assert.deepEqual(Object.fromEntries(c.url.searchParams), { requestId:reportProbeId, startDate:"2026-01-06", endDate:"2026-01-06", limit:"1", fields:"requestId" });
  assert.equal(c.init.method, "GET");
  assert.equal(c.init.body, undefined);
  assert.equal(c.init.redirect, "error");
  assert.match(reportProbeId, /^[0-9a-f]{32}$/);
  assert.equal((await reportCheck(key, provider(reply(200, { data:{ data:[] } })).http, () => T)).ok, true);
  clean(out);
});

test("denials, errors, rows and unexpected shapes are rejected with one request and no data", async () => {
  for (const status of [400, 401, 403, 404, 429, 500]) {
    const p = provider(reply(status, { message:"private-row", authkey:key }));
    const out = await reportCheck(key, p.http, () => T);
    assert.deepEqual(out, { ok:false, status });
    assert.equal(p.calls.length, 1);
  }
  const cases = [
    [reply(200, { status:"success", data:[{ requestId:reportProbeId, uuid:"wamid.private-row" }] }), { rows:"not_empty" }],
    [reply(200, { status:"success", data:{ data:[{ requestId:"private-row" }] } }), { rows:"not_empty" }],
    [reply(200, { status:"success" }), { rows:"missing" }],
    [reply(200, { status:"success", data:{} }), { rows:"missing" }],
    [reply(200, { status:"success", data:"private-row" }), { rows:"missing" }],
    [reply(200, { status:"success", data:null }), { rows:"missing" }],
    [reply(200, []), { object:false, rows:"missing" }],
    [reply(200, "<html>private-row</html>"), { json:false, object:false, rows:"missing" }],
    [reply(200, { ...empty, hasError:true }), { no_error_flags:false }],
    [reply(200, { ...empty, errors:"private-row" }), { no_error_flags:false }],
    [reply(200, { ...empty, success:false }), { no_error_flags:false }],
    [reply(200, { ...empty, status:"fail" }), { status_field:"other" }],
  ];
  for (const [bad, flags] of cases) {
    const p = provider(bad);
    const out = await reportCheck(key, p.http, () => T);
    assert.equal(out.ok, false);
    assert.equal(p.calls.length, 1);
    for (const [name, value] of Object.entries(flags)) assert.equal(out.shape[name], value);
    clean(out);
  }
  const down = provider(new Error("private-row"));
  assert.deepEqual(await reportCheck(key, down.http, () => T), { ok:false, status:null });
  assert.equal(down.calls.length, 1);
  const none = provider();
  assert.deepEqual(await reportCheck("", none.http, () => T), { ok:false, status:null });
  assert.equal(none.calls.length, 0);
});

// The real handler, with the database client and all I/O replaced.
const source = readFileSync(new URL("../functions/website-hello/index.ts", import.meta.url), "utf8");
const stageName = source.match(/stage===("[^"]+") && wa==="pilot"/);
const good = "ab".repeat(32);
const H = "x-website-pilot-report-check";
const stageEnv = () => ({ SUPABASE_SERVICE_ROLE_KEY:"website-only", SUPABASE_URL:"https://local.invalid",
  MSG91_WEBSITE_HOOK:"q".repeat(48), MSG91_AUTHKEY:key, MSG91_WEBSITE_WIDGET_TOKEN:"widget",
  WEBSITE_INBOX_MODE:"off", WEBSITE_HELLO_MODE:"pilot", WEBSITE_HELLO_TEST_STAGE:JSON.parse(stageName[1]),
  WEBSITE_HELLO_PILOT_HASH:"c".repeat(64), WEBSITE_HELLO_APPROVED_GENERAL:"unused" });
let env = stageEnv(), handler, pending = new Set([good]), dbFails = false;
const rpcs = [];
globalThis.Deno = { env:{ get:name => env[name] }, serve:fn => { handler = fn; } };
globalThis.reportFixtureClient = () => ({
  from: () => { throw Error("no table access"); },
  rpc: async (name, args) => {
    rpcs.push({ name, args });
    if (dbFails) return { data:null, error:{ message:"private-row" } };
    // The database refuses and still spends the nonce unless every gate is off and idle.
    if (name === "take_website_hello_access_check") return { data:pending.delete(args._nonce), error:null };
    if (name === "take_website_hello_wake") return { data:false, error:null };
    throw Error("job code reached");
  } });
const hooks = registerHooks({ resolve(spec, ctx, next) {
  if (spec.startsWith("https://esm.sh/@supabase/")) return { shortCircuit:true,
    url:"data:text/javascript,export const createClient=globalThis.reportFixtureClient" };
  return next(spec, ctx);
} });
await import("../functions/website-hello/index.ts?report-check");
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

test("handler: one authorised report check makes one read, returns flags only and never touches job code", async () => {
  reset();
  await withProvider([], async p => {
    const res = await call({ [H]:good }, { body:'{"requestId":"private-row","phone":"919000000002"}' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const out = await res.json();
    assert.equal(out.ok, true);
    clean(out);
    assert.ok(!JSON.stringify(out).includes(good));
    assert.deepEqual(rpcs, [{ name:"take_website_hello_access_check", args:{ _nonce:good } }]);
    assert.equal(p.calls.length, 1);
    const [c] = p.calls;
    assert.equal(c.init.method, "GET");
    assert.equal(c.url.pathname, "/api/v5/report/logs/wa");
    assert.equal(c.url.searchParams.get("requestId"), reportProbeId);
    assert.equal(c.url.searchParams.get("limit"), "1");
    assert.equal(c.url.searchParams.get("fields"), "requestId");
    assert.ok(!c.url.href.includes(good) && !c.url.href.includes("private-row") && !c.url.href.includes("9000000002"));
    // Replay: the authorisation is spent.
    await denied(await call({ [H]:good }));
    assert.equal(p.calls.length, 1);
  });
});

test("handler: mixed, malformed, absent or unauthorised headers stop before any work", async () => {
  reset();
  await withProvider([], async p => {
    const wake = crypto.randomUUID(), wrong = "cd".repeat(32);
    for (const headers of [
      { [H]:good, "x-website-access-check":good }, { [H]:good, "x-website-access-check":"" }, { [H]:good, "x-website-dispatch":wake },
      { [H]:good, "x-website-dispatch":"" }, { [H]:good, "x-website-access-check":wrong, "x-website-dispatch":wake },
      { [H]:"" }, { [H]:"short" }, { [H]:good.toUpperCase() }, { [H]:good + "0" }, { [H]:wake }, { [H]:"invalid-layout" },
    ]) await denied(await call(headers));
    assert.equal(rpcs.length, 0, "no database call");
    assert.equal(pending.has(good), true);
    // A nonce in the address or the body is never read.
    await denied(await call({}, { query:"?" + H + "=" + good, body:JSON.stringify({ [H]:good }) }));
    assert.equal(rpcs.length, 0);
    assert.equal((await call({ [H]:good }, { method:"GET" })).status, 405);
    // Unknown, expired or already used in the database, or the database is down.
    await denied(await call({ [H]:wrong }));
    await denied(await call({ [H]:wrong, authorization:"Bearer anon", apikey:"anon" }));
    pending.clear();
    await denied(await call({ [H]:good }));
    dbFails = true;
    await denied(await call({ [H]:good }));
    assert.ok(rpcs.every(r => r.name === "take_website_hello_access_check"));
    assert.equal(p.calls.length, 0);
  });
});

test("handler: outside the delivery-only pilot setup nothing is requested", async () => {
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
      await denied(await call({ [H]:"cd".repeat(32) }));
      const res = await call({ [H]:good });
      assert.equal(res.status, 503);
      assert.equal(await res.text(), "");
      assert.equal(p.calls.length, 0);
      assert.ok(rpcs.every(r => r.name === "take_website_hello_access_check"));
      assert.equal(pending.has(good), false);
    });
  }
});

test("handler: a denial or a non-empty report is reported by status and flags, with no second request", async () => {
  for (const [bad, want] of [[reply(403, { message:"private-row" }), { ok:false, status:403 }], [reply(401, {}), { ok:false, status:401 }],
    [reply(200, { status:"success", data:[{ requestId:"private-row" }] }), null]]) {
    reset();
    await withProvider([bad], async p => {
      const res = await call({ [H]:good });
      assert.equal(res.status, 200);
      const out = await res.json();
      if (want) assert.deepEqual(out, want); else { assert.equal(out.ok, false); assert.equal(out.shape.rows, "not_empty"); }
      assert.equal(p.calls.length, 1);
      assert.equal(rpcs.length, 1);
      clean(out);
    });
  }
});

test("handler: the existing three-lookup access check and the dispatch path are unchanged", async () => {
  reset();
  const noTickets = () => reply(200, { status:"success", chat_channels:[], total_ticket_count:0 });
  await withProvider([noTickets(), noTickets(), noTickets()], async p => {
    const res = await call({ "x-website-access-check":good });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).steps.length, 3);
    assert.equal(p.calls.length, 3);
    assert.ok(p.calls.every(c => c.url.pathname.includes("hello/tickets") && c.url.searchParams.get("queue") === accessQueue));
    // A report nonce is not a wake, and a wake is not a report nonce.
    await denied(await call({ "x-website-dispatch":good }));
    assert.notEqual((await call({ "x-website-dispatch":crypto.randomUUID() })).status, 200);
    assert.equal(p.calls.length, 3);
    assert.ok(!rpcs.some(r => r.name.includes("handoff")));
  });
  const mod = readFileSync(new URL("../functions/_shared/website-report-check.ts", import.meta.url), "utf8");
  assert.ok(!/console\.|"POST"|"PUT"|ticket|whatsapp-outbound|Deno\.env/.test(mod));
});
