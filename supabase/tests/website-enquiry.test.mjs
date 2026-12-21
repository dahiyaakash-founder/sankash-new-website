// Node 24. These tests never make a network request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { enquiry, insuranceEnquiry, workerUrl, maxBody } from "../functions/_shared/website-enquiry.ts";

// Synthetic values only. Nothing here is a real lead, number, credential or project.
const site = "https://www.sankash.in";
const lead = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const token = "11111111-2222-4333-8444-555555555555";
const args = (over = {}) => ({
  _full_name: "Synthetic Tester", _email: "tester@example.invalid", _mobile_number: "+91 90000 00002",
  _company_name: null, _message: "Synthetic insurance question", _audience_type: "traveler",
  _lead_source_page: "contact", _lead_source_type: "contact_form",
  _quote_file_url: null, _quote_file_name: null, _quote_amount: null, _city: null, _destination_type: null,
  _detected_trip_type: "unknown", _emi_flag: false, _insurance_flag: true, _pg_flag: false, _website_url: null,
  _metadata_json: { website_whatsapp: { version: "website_enquiry_v1", granted: true },
    __submission_scope: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" },
  ...over });
const post = (body, headers = {}) => new Request("https://edge.example/functions/v1/website-enquiry", {
  method: "POST", headers: { origin: site, "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body) });
const saved = (data = { id: lead, is_duplicate: false, assigned_to: null }, status = 200) =>
  ({ status, body: JSON.stringify(data) });
function deps(over = {}) {
  const calls = { submit: [], wake: [], worker: [] };
  return { calls, d: {
    origins: [site, "https://preview.example"], stage: true,
    submit: async body => { calls.submit.push(body); return saved(); },
    wake: async id => { calls.wake.push(id); return token; },
    worker: async t => { calls.worker.push(t); },
    ...over } };
}
const idle = calls => assert.equal(calls.submit.length + calls.wake.length + calls.worker.length, 0);

test("only POST from the production site or the configured preview is accepted", async () => {
  for (const method of ["GET", "PUT", "DELETE"]) {
    const { d, calls } = deps();
    assert.equal((await enquiry(new Request("https://edge.example/x", { method, headers: { origin: site } }), d)).status, 405);
    idle(calls);
  }
  for (const origin of ["https://evil.example", "http://www.sankash.in", "https://www.sankash.in.evil.example", "null", ""]) {
    const { d, calls } = deps();
    const out = await enquiry(post(args(), origin ? { origin } : { origin: "" }), d);
    assert.equal(out.status, 403);
    assert.equal(out.headers["Access-Control-Allow-Origin"], undefined);
    idle(calls);
    assert.equal((await enquiry(new Request("https://edge.example/x", { method: "OPTIONS", headers: { origin } }), d)).status, 403);
  }
  const { d, calls } = deps();
  const pre = await enquiry(new Request("https://edge.example/x", { method: "OPTIONS", headers: { origin: "https://preview.example" } }), d);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers["Access-Control-Allow-Origin"], "https://preview.example");
  idle(calls);
});

test("malformed, oversized and non-JSON bodies are refused before any save", async () => {
  const cases = [
    [post("{"), 400], [post("[]"), 400], [post("null"), 400], [post(""), 400],
    [post(args(), { "content-type": "text/plain" }), 415],
    [post(JSON.stringify(args({ _message: "x".repeat(maxBody) }))), 413],
    [post(args(), { "content-length": String(maxBody + 1) }), 413],
  ];
  for (const [req, status] of cases) {
    const { d, calls } = deps();
    const out = await enquiry(req, d);
    assert.equal(out.status, status);
    assert.equal(out.body, '{"error":"invalid_request"}');
    assert.equal(out.after, undefined);
    idle(calls);
  }
});

test("anything other than the consented insurance enquiry is refused, including caller-chosen targets", async () => {
  const bad = [
    { _insurance_flag: false }, { _lead_source_type: "demo_request" }, { _lead_source_type: "traveler_emi_enquiry" },
    { _lead_source_page: "/for-travelers" }, { _emi_flag: true }, { _quote_amount: 1 }, { _website_url: "https://x.example" },
    { _mobile_number: null }, { _mobile_number: "12345" }, { _full_name: " " }, { _audience_type: "staff" },
    { id: lead }, { _lead_id: lead }, { lead_id: lead }, { _assigned_to: lead }, { _route: "nanci" }, { _template: "x" },
    { _metadata_json: { website_whatsapp: { version: "website_enquiry_v1", granted: false }, __submission_scope: "c".repeat(36) } },
    { _metadata_json: { website_whatsapp: { version: "website_enquiry_v1", granted: true } } },
    { _metadata_json: { website_whatsapp: { version: "website_enquiry_v1", granted: true }, __submission_scope: "c".repeat(36), website_intent: "agent_onboarding" } },
    { _metadata_json: { website_whatsapp: { version: "website_enquiry_v1", granted: true, lead_id: lead }, __submission_scope: "c".repeat(36) } },
  ];
  for (const over of bad) {
    assert.equal(insuranceEnquiry(args(over)), false);
    const { d, calls } = deps();
    const out = await enquiry(post(args(over)), d);
    assert.equal(out.status, 400);
    idle(calls);
  }
  const missing = args(); delete missing._pg_flag;
  assert.equal(insuranceEnquiry(missing), false);
  assert.equal(insuranceEnquiry(args()), true);
});

test("a new enquiry is saved once, answered unchanged, and wakes the worker once with the returned id only", async () => {
  const { d, calls } = deps();
  const sent = args();
  const out = await enquiry(post(sent), d);
  assert.equal(out.status, 200);
  assert.deepEqual(JSON.parse(out.body), { id: lead, is_duplicate: false, assigned_to: null });
  assert.equal(out.headers["Access-Control-Allow-Origin"], site);
  assert.equal(out.body.includes(token), false);
  assert.equal(JSON.stringify(out.headers).includes(token), false);
  await out.after;
  assert.equal(calls.submit.length, 1);
  assert.deepEqual(JSON.parse(calls.submit[0]), sent);
  assert.deepEqual(calls.wake, [lead]);
  assert.deepEqual(calls.worker, [token]);
});

test("duplicates, validation answers, database errors and odd answers never wake", async () => {
  const answers = [
    saved({ id: lead, is_duplicate: true, assigned_to: null }),
    saved({ error: "Invalid mobile number: must be 10 digits", id: null, is_duplicate: false }),
    saved({ id: "not-a-lead", is_duplicate: false }), saved({ id: lead }), saved([lead]),
    saved({ code: "42501", message: "permission denied", details: null, hint: null }, 403),
    saved({ id: lead, is_duplicate: false }, 201), { status: 200, body: "not json" },
  ];
  for (const answer of answers) {
    const { d, calls } = deps({ submit: async () => answer });
    const out = await enquiry(post(args()), d);
    assert.equal(out.status, answer.status);
    assert.equal(out.body, answer.body);
    assert.equal(out.after, undefined);
    assert.equal(calls.wake.length + calls.worker.length, 0);
  }
});

test("outside the delivery-only pilot stage the enquiry is still saved and nothing is woken", async () => {
  const { d, calls } = deps({ stage: false });
  const out = await enquiry(post(args()), d);
  assert.equal(out.status, 200);
  assert.equal(out.after, undefined);
  assert.equal(calls.submit.length, 1);
  assert.equal(calls.wake.length + calls.worker.length, 0);
});

test("no wake from the database means no worker call; a failing wake or worker never changes the answer or retries", async () => {
  for (const none of [null, undefined, "", "abc", 7, { token }]) {
    const { d, calls } = deps({ wake: async () => none });
    const out = await enquiry(post(args()), d);
    await out.after;
    assert.equal(out.status, 200);
    assert.equal(calls.worker.length, 0);
  }
  const a = deps({ wake: async () => { throw Error("database"); } });
  const one = await enquiry(post(args()), a.d);
  await one.after;
  assert.equal(one.status, 200);
  assert.equal(a.calls.submit.length, 1);
  assert.equal(a.calls.worker.length, 0);
  let tries = 0;
  const b = deps({ worker: async () => { tries++; throw Error("timeout"); } });
  const two = await enquiry(post(args()), b.d);
  await two.after;
  assert.equal(two.status, 200);
  assert.deepEqual(JSON.parse(two.body), { id: lead, is_duplicate: false, assigned_to: null });
  assert.equal(tries, 1);
  assert.equal(b.calls.submit.length, 1);
  assert.equal(b.calls.wake.length, 1);
});

test("a failed save is reported once and never repeated", async () => {
  let tries = 0;
  const { d, calls } = deps({ submit: async () => { tries++; throw Error("network"); } });
  const out = await enquiry(post(args()), d);
  assert.equal(out.status, 502);
  assert.equal(tries, 1);
  assert.equal(calls.wake.length + calls.worker.length, 0);
});

test("the worker address is this project's own function only", () => {
  assert.equal(workerUrl("https://synthetic-project.example"), "https://synthetic-project.example/functions/v1/website-hello");
  for (const bad of ["http://synthetic-project.example", "https://u:p@x.example", "https://x.example/path",
    "https://x.example?a=1", "ftp://x.example", "", "not a url"]) assert.equal(workerUrl(bad), null);
});
