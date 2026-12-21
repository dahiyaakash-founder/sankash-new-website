// Run with Node 24: node --test supabase/tests/trip-handlers.test.mjs
// Load the actual Deno handlers. Substitute external modules and all I/O.
// Synthetic users and records only. No network, credentials, or live database.
import { registerHooks } from "node:module";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const id = "aaaa0000-0000-4000-8000-000000000001";
const other = "aaaa0000-0000-4000-8000-000000000002";
const token = "aaaa0000-0000-4000-8000-000000000003";
const guest = { lead_id: id, review_token: token };
const project = "https://local.example.invalid";
const files = ["stay.pdf", "flights.png"].map((file_name,i) => ({
  file_name, file_url: "attachment:" + (i ? other : id),
}));
const env = { SUPABASE_URL: project, SUPABASE_ANON_KEY: "public", SUPABASE_SERVICE_ROLE_KEY: "internal" };
const handlers = {};
let current, lead, writes, reads, downloads, refreshes;
beforeEach(() => {
  lead = { id, lead_source_page: "for-travelers", lead_source_type: "itinerary_upload",
    audience_type: "traveler", mobile_number: null, email: null, metadata_json: {} };
  writes = []; reads = []; downloads = []; refreshes = [];
});

function query(table, caller) {
  const filter = {};
  let write;
  function finish(single) {
    if (write) {
      if (table === "leads") {
        assert.equal(filter.id, id);
        if (Object.keys(filter).some(k => lead[k] !== filter[k])) return { data: null };
        Object.assign(lead, write);
      }
      writes.push({ table, write, filter });
      return { data: table === "leads" ? { id } : write };
    }
    reads.push({ table, caller });
    if (!single && table !== "user_roles" && table !== "lead_attachments") return { data: [] };
    if (table === "leads") return { data: filter.id === id ? lead : null };
    if (table === "profiles") return { data: { status: caller === "inactive" ? "inactive" : "active" } };
    if (table === "user_roles") return { data: caller === "unassigned" ? [] :
      [{ user_id: caller, role: caller === "manager" ? "admin" : "team_member" }] };
    if (table === "lead_attachments") return { data: files.map((f,i) => ({ id: i ? other : id, storage_path: id + "/" + f.file_name })) };
    return { data: null };
  }
  return {
    select() { return this; }, order() { return this; }, lte() { return this; }, limit() { return this; },
    eq(k, v) { filter[k] = v; return this; }, is(k, v) { filter[k] = v; return this; },
    update(v) { write = v; return this; }, insert(v) { write = v; return this; },
    maybeSingle() { return finish(true); }, single() { return finish(true); },
    then(resolve) { return Promise.resolve(finish(false)).then(resolve); },
  };
}

globalThis.mockClient = (url, key, options) => {
  assert.equal(url, project);
  const caller = options?.global.headers.Authorization.split(" ")[1] ?? key;
  return {
    auth: { getUser: async jwt => {
      assert.equal(jwt, caller);
      assert.equal(key, "public");
      return { data: { user: jwt === "unknown" ? null : { id: jwt } } };
    } },
    from: table => query(table, caller),
    storage: { from: bucket => ({ download: async path => {
      assert.equal(bucket, "lead-attachments");
      assert.ok(files.some(file => id + "/" + file.file_name === path));
      downloads.push(path);
      return { data: new Blob(["fixture"]) };
    } }) },
    rpc: async (name, args) => {
      assert.equal(key, "internal");
      assert.equal(name, "resolve_trip_access");
      const allowed = ["analyze", "refresh", "contact"].includes(args._action);
      return { data: allowed && args._token === token && args._lead_id === id ? id : null };
    },
  };
};
globalThis.mockRefresh = async ({ leadId }) => {
  refreshes.push(leadId);
  return { ops_summary: { private: true }, traveler_output: { ready: true } };
};
globalThis.Deno = { env: { get: name => env[name] }, serve: handler => { handlers[current] = handler; } };
globalThis.fetch = async (url, init) => {
  if (url === "https://ai.gateway.lovable.dev/v1/chat/completions") {
    const supplied = JSON.parse(init.body).messages[1].content.filter(x => x.type === "image_url");
    assert.deepEqual(supplied.map(x => x.image_url.url.split(",")[0]),
      ["data:application/pdf;base64", "data:image/png;base64"]);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ destination_country: "Maldives" }) } }] });
  }
  if (url.startsWith(project + "/functions/v1/")) {
    assert.equal(init.headers.Authorization, "Bearer internal");
    assert.deepEqual(JSON.parse(init.body), { lead_id: id });
    return Response.json({});
  }
  throw new Error("Unexpected external call");
};
const mocks = registerHooks({
  resolve(spec, context, next) {
    let code;
    if (spec.startsWith("https://esm.sh/@supabase/")) code = "export const createClient=globalThis.mockClient";
    if (spec.startsWith("https://esm.sh/fflate")) code = "export const unzipSync=()=>({})";
    if (spec.endsWith("/lead-trip-intelligence.ts")) {
      code = "export const refreshLeadTripIntelligence=globalThis.mockRefresh;" +
        "export let buildBenchmarkSummary,buildOpsCopilot,buildProductFitFlags,buildSimilarSummary," +
        "buildTravelerOutput,deriveLeadClassification,mergeLeadAnalysisRows,OPS_COPILOT_VERSION";
    }
    return code ? { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(code) } : next(spec, context);
  },
});
const names = ["analyze-itinerary", "capture-traveler-contact", "refresh-trip-intelligence",
  "process-trip-outcome-learning", "process-trip-post-analysis", "daily-report"];
for (current of names) await import("../functions/" + current + "/index.ts");
mocks.deregister();

function call(name, body, user = "public") {
  return handlers[name](new Request(project, { method: "POST", headers: { authorization: "Bearer " + user },
    body: JSON.stringify(body) }));
}

test("all six handlers deny unverified calls without processing records", async () => {
  for (const name of names) {
    for (const user of ["public", "unknown", "inactive", "unassigned"]) {
      const response = await call(name, { lead_id: id, files }, user);
      assert.equal(response.status, 403, name + " " + user);
    }
  }
  assert.ok(!reads.some(r => r.caller === "internal"));
  assert.deepEqual([writes, downloads, refreshes], [[], [], []]);
});

test("a guest can review two files, with no Ops details returned", async () => {
  const response = await call("analyze-itinerary", { ...guest, files, audience_type: "traveler" });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.ops_summary, undefined);
  assert.equal(result.analysis.file_count, 2);
  assert.equal(result.analysis.lead_id, id);
  assert.deepEqual(downloads, files.map(f => id + "/" + f.file_name));
  assert.deepEqual(refreshes, [id]);
});

test("a guest receipt cannot authorize analysis of a supplied quote URL", async () => {
  lead.quote_file_url = "quote:known.pdf";
  const response = await call("analyze-itinerary", { ...guest, file_url: lead.quote_file_url, file_name: "stay.pdf" });
  assert.equal(response.status, 403);
  assert.deepEqual(downloads, []);
});

test("callback updates the original trip once and never returns the private row", async () => {
  const form = { ...guest, full_name: "Example", mobile_number: "9876543210" };
  const result = await call("capture-traveler-contact", form);
  assert.deepEqual(await result.json(), { success: true, lead: { id } });
  assert.equal(lead.lead_source_type, "traveler_quote_unlock");
  assert.equal((await call("capture-traveler-contact", form)).status, 200);
  assert.notEqual((await call("capture-traveler-contact", { ...form, full_name: "Changed" })).status, 200);
  assert.deepEqual(refreshes, [id]);
  const updates = writes.filter(w => w.table === "leads");
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].filter, { id, lead_source_type: "itinerary_upload", email: null, mobile_number: null });
});

test("staff rely on their scoped lead query and guest refresh returns no private output", async () => {
  const name = "refresh-trip-intelligence";
  assert.equal((await call(name, { lead_id: other }, "staff")).status, 403);
  assert.equal((await call(name, { lead_id: id }, "staff")).status, 200);
  assert.ok(reads.some(r => r.table === "leads" && r.caller === "staff"));
  const result = await call(name, guest);
  assert.deepEqual(await result.json(), { success: true, mode: "single" });
  assert.deepEqual(refreshes, [id, id]);
});

test("only workers run batch jobs, and admin reports stay private", async () => {
  for (const name of names.slice(2, 5)) {
    assert.equal((await call(name, {}, "staff")).status, 403);
    assert.equal((await call(name, {}, "internal")).status, 200);
  }
  assert.equal((await call("daily-report", {}, "staff")).status, 403);
  assert.equal((await call("daily-report", {}, "manager")).status, 200);
  assert.equal((await call("daily-report", {}, "internal")).status, 200);
});

test("anonymous intent metadata cannot grant consent for a later callback", async () => {
  const consent = {version:"website_enquiry_v1",granted:true};
  lead.metadata_json = {website_whatsapp:consent};
  const result = await call("capture-traveler-contact", { ...guest, full_name:"Fixture", mobile_number:"9000000000",
    intent_snapshot: { website_whatsapp:consent } });
  assert.equal(result.status,200);
  assert.equal(lead.metadata_json.website_whatsapp.granted,false);
});

test("explicit consent is captured exactly once alongside the existing trip", async () => {
  const consent = {version:"website_enquiry_v1",granted:true};
  const form = { ...guest, full_name:"Fixture", mobile_number:"9000000000", website_whatsapp:consent };
  assert.equal((await call("capture-traveler-contact",form)).status,200);
  assert.equal((await call("capture-traveler-contact",{...form,website_whatsapp:undefined})).status,200);
  assert.deepEqual(lead.metadata_json.website_whatsapp,consent);
  assert.equal(writes.filter(w=>w.table==="leads").length,1);
});
