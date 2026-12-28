// One-time rehearsal of the real readers. Everything stays in memory; only counts and fixed category names are printed. It writes nothing anywhere.
// Run: bun services/ops-work/rehearsal.ts   (server environment only; needs the linked connections)
import { credentials, reader, syncMailbox, type Http } from "../../supabase/functions/_shared/work/gmail";
import { helloSession, readHello } from "../../supabase/functions/_shared/work/hello";
import { ingest, ingestBatch, type Incoming } from "../../supabase/functions/_shared/work/engine";
import { DEFAULT_HOURS } from "../../supabase/functions/_shared/work/sla";
import { MemoryStore } from "../../src/test/work/memory-store";

const env = (n: string) => process.env[n], now = new Date(), DAYS = 7;
const tally = (list: (string | null | undefined)[]) => list.reduce<Record<string, number>>((o, k) => { const v = String(k ?? "none"); o[v] = (o[v] ?? 0) + 1; return o; }, {});
const code = (e: unknown) => { const m = e instanceof Error ? e.message : ""; return /^[a-z_]+(_\d{3})?$/.test(m) ? m : "failed"; };
async function file(events: Incoming[]) {
  const s = new MemoryStore(); s.owner = "owner"; s.claims = ["claims-a"];
  const results = await ingestBatch(s, DEFAULT_HOURS, events, now);
  const again = []; for (const e of events) again.push(await ingest(s, DEFAULT_HOURS, e, now));
  return { s, results, again };
}
const keys = credentials(env);
if (!keys) console.log("gmail: not_connected");
else try {
  const kinds: Record<string, number> = {}; const http: Http = (url, init) => { const k = init.method + (url.includes("/profile") ? " account" : url.includes("/batch/") ? init.body!.includes("/me/threads/") ? " batch threads" : " batch messages" : " search"); kinds[k] = (kinds[k] ?? 0) + 1; return fetch(url, init); };
  const out = await syncMailbox(reader(http, keys.lovableKey, keys.connectionKey), { cursor: null, activation_at: new Date(now.getTime() - DAYS * 86400000).toISOString() }, now, 20, 1);
  const { s, results, again } = await file(out.events), text = JSON.stringify([s.cases, s.events, s.alerts]);
  console.log("gmail:", JSON.stringify({ account: "verified", requests: kinds, read: out.events.length, complete: out.complete, failed: out.failed, gone: out.gone, older: out.older, kinds: tally(out.events.map((e) => e.kind)),
    results: tally(results.map((r) => r.result + (r.reason ? ":" + r.reason : ""))), cases: tally(s.cases.map((c) => `${c.queue}/${c.classification}${c.historic ? "/older" : ""}`)), reasons: tally(s.cases.map((c) => `${c.queue}/${c.classification}: ${c.reason}`)), older_requests_with_later_reply: s.cases.filter((c) => c.historic && c.first_human_response_at).length,
    with_verified_reply: s.cases.filter((c) => c.first_human_response_at).length, escalations: tally(s.cases.map((c) => c.escalation_reason)), second_pass_new: again.filter((r) => ["created", "appended", "updated"].includes(r.result)).length,
    address_or_text_stored: /@(?!\?)[\w-]+\.\w/.test(text.replace(/(insurance|support|insuranceclaims)@sankash\.in/g, "")) || s.events.some((e) => e.snippet && e.snippet !== "STOP") }));
} catch (e) { console.log("gmail: stopped,", code(e)); }
const session = helloSession(env);
if (!session) console.log("whatsapp: stopped, hello_permission_missing (no read identity set)");
else try {
  const out = await readHello((u, i) => fetch(u, i), session, new Date(now.getTime() - 86400000)), { s, again } = await file(out.events);
  console.log("whatsapp:", JSON.stringify({ binding: "verified", kinds: tally(out.events.map((e) => e.kind)), left_out: tally(out.excluded.map((x) => x.reason)), review: out.review, cases: tally(s.cases.map((c) => `${c.queue}/${c.classification}`)), second_pass_new: again.filter((r) => ["created", "appended", "updated"].includes(r.result)).length }));
} catch (e) { console.log("whatsapp: stopped,", code(e)); }
