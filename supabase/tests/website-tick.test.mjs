import { test } from "node:test";
import assert from "node:assert/strict";
import { tick, cronAuthorized } from "../functions/_shared/website-tick.ts";

// Synthetic values only. Nothing here is a real credential, lead or project.
const secret = "synthetic-cron-credential-0123456789abcdef";
const origin = "https://synthetic-project.example";
const token = "11111111-2222-4333-8444-555555555555";
const post = (headers = {}, body = "{}") =>
  new Request("https://edge.example/functions/v1/website-hello-tick", { method: "POST", headers, body });
const auth = { authorization: "Bearer " + secret };
function deps(over = {}) {
  const calls = { wake: 0, http: [] };
  return { calls, d: {
    secret, origin,
    wake: async () => { calls.wake++; return token; },
    http: async (url, init) => { calls.http.push({ url, init }); return new Response(null, { status: 204 }); },
    ...over } };
}

test("only POST is accepted", async () => {
  for (const method of ["GET", "PUT", "DELETE", "OPTIONS"]) {
    const { d, calls } = deps();
    const out = await tick(new Request("https://edge.example/x", { method, headers: auth }), d);
    assert.equal(out.status, 405);
    assert.equal(calls.wake, 0);
  }
});

test("fails closed when the job credential is missing, empty or invalid", async () => {
  const bad = [{}, { authorization: "" }, { authorization: "Bearer " }, { authorization: "Bearer wrong" },
    { authorization: "Bearer " + secret + "x" }, { authorization: "Bearer " + secret.slice(0, -1) + "X" },
    { authorization: "Basic " + secret }, { authorization: secret }, { "x-website-dispatch": token },
    { apikey: secret }, { "x-cron-secret": secret }];
  for (const headers of bad) {
    const { d, calls } = deps();
    const out = await tick(post(headers), d);
    assert.equal(out.status, 401);
    assert.equal(out.sent, undefined);
    assert.equal(calls.wake + calls.http.length, 0);
  }
  for (const configured of ["", undefined]) {
    const { d, calls } = deps({ secret: configured });
    for (const headers of [auth, { authorization: "Bearer " }, { authorization: "Bearer undefined" }, {}]) {
      assert.equal((await tick(post(headers), d)).status, 401);
    }
    assert.equal(calls.wake + calls.http.length, 0);
    assert.equal(cronAuthorized(post(auth), configured), false);
  }
});

test("no eligible work or disabled gates: no worker call", async () => {
  const { d, calls } = deps({ wake: async () => null });
  const out = await tick(post(auth), d);
  assert.equal(out.status, 204);
  assert.equal(out.sent, undefined);
  assert.equal(calls.http.length, 0);
});

test("success: one same-project POST with only the database wake, no redirects", async () => {
  const body = JSON.stringify({ lead_id: "x", phone: "9000000002", template: "t", authkey: "k",
    url: "https://attacker.example", token: "00000000-0000-4000-8000-000000000000" });
  const { d, calls } = deps();
  const out = await tick(post({ ...auth, "x-website-dispatch": "00000000-0000-4000-8000-000000000000",
    "x-forwarded-host": "attacker.example", origin: "https://attacker.example" }, body), d);
  assert.equal(out.status, 204);
  await out.sent;
  assert.equal(calls.wake, 1);
  assert.equal(calls.http.length, 1);
  const { url, init } = calls.http[0];
  assert.equal(url, origin + "/functions/v1/website-hello");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "error");
  assert.equal(init.body, "{}");
  assert.deepEqual(Object.keys(init.headers).sort(), ["Content-Type", "x-website-dispatch"]);
  assert.equal(init.headers["x-website-dispatch"], token);
  assert.ok(!JSON.stringify(init).includes(secret));
});

test("rejected worker or network failure is never replayed", async () => {
  for (const http of [async () => new Response(null, { status: 503 }), async () => { throw Error("network"); },
    async () => new Response(null, { status: 403 })]) {
    let n = 0;
    const { d, calls } = deps({ http: async (...a) => { n++; return http(...a); } });
    const out = await tick(post(auth), d);
    assert.equal(out.status, 204);
    await out.sent;
    assert.equal(n, 1);
    assert.equal(calls.wake, 1);
  }
});

test("database failure, malformed wake or unsafe origin: closed, nothing sent", async () => {
  for (const over of [{ wake: async () => { throw Error("database"); } }, { wake: async () => "not-a-token" },
    { wake: async () => ({ token }) }, { wake: async () => true },
    { origin: "" }, { origin: "http://synthetic-project.example" }, { origin: "https://u:p@synthetic-project.example" },
    { origin: "https://synthetic-project.example/other" }, { origin: "https://synthetic-project.example?x=1" }]) {
    const { d, calls } = deps(over);
    const out = await tick(post(auth), d);
    assert.equal(out.status, 503);
    assert.equal(out.sent, undefined);
    assert.equal(calls.http.length, 0);
  }
});
