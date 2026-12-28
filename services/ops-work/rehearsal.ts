// One-time rehearsal of the real readers. Everything stays in memory; only counts and fixed category names are printed. It writes nothing anywhere.
// Run: bun services/ops-work/rehearsal.ts   (server environment only; needs the linked connections)
import { credentials, reader, syncMailbox, syncOlder, type Http } from "../../supabase/functions/_shared/work/gmail";
import { historyOf, readHistory, readReport, reportKey } from "../../supabase/functions/_shared/work/report";
import { ingestBatch, type Incoming } from "../../supabase/functions/_shared/work/engine";
import { START } from "../../supabase/functions/_shared/work/scope";
import { DEFAULT_HOURS } from "../../supabase/functions/_shared/work/sla";
import { MemoryStore } from "../../src/test/work/memory-store";

const env = (n: string) => process.env[n], now = new Date(), activation = new Date(now.getTime() - 3600000), STEPS = Number(process.argv[2] ?? 4);
const tally = (list: (string | null | undefined)[]) => list.reduce<Record<string, number>>((o, k) => { const v = String(k ?? "none"); o[v] = (o[v] ?? 0) + 1; return o; }, {});
const code = (e: unknown) => { const m = e instanceof Error ? e.message : ""; return /^[a-z_]+(_\d{3})?$/.test(m) ? m : "failed"; };
const store = () => { const s = new MemoryStore(); s.owner = "owner"; s.claims = ["claims-a"]; return s; };
const report = (s: MemoryStore) => ({ cases: s.cases.length, by_source: tally(s.cases.map((c) => c.source_key)), by_type: tally(s.cases.map((c) => `${c.queue}/${c.classification}`)), with_deadline: s.cases.filter((c) => c.first_response_due_at || c.next_action_due_at).length,
  too_early: s.cases.filter((c) => Date.parse(c.received_at) < START).length, alerts: s.alerts.length, days: s.events.length ? [s.events.map((e) => e.occurred_at).sort()[0].slice(0, 10), s.events.map((e) => e.occurred_at).sort().pop()!.slice(0, 10)] : [] });
const keys = credentials(env);
if (!keys) console.log("group mail: not_connected");
else try {
  const http: Http = (url, init) => fetch(url, init), box = reader(http, keys.lovableKey, keys.connectionKey), s = store();
  const first = await syncMailbox(box, { cursor: null, activation_at: activation.toISOString() }, now); await ingestBatch(s, DEFAULT_HOURS, first.events, now);
  let cursor = first.cursor, runs = 0, slowest = 0, state = "reading"; const all: Incoming[] = [], results: string[] = [];
  while (state === "reading" && runs < 60) { const t = Date.now(), out = await syncOlder(box, { cursor, activation_at: activation.toISOString() }, now); runs++; state = out.older; cursor = out.cursor; all.push(...out.events);
    results.push(...(await ingestBatch(s, DEFAULT_HOURS, out.events, now)).map((r) => r.result + (r.reason ? ":" + r.reason : ""))); slowest = Math.max(slowest, Date.now() - t); }
  const before = JSON.stringify([s.cases, s.events]); await ingestBatch(s, DEFAULT_HOURS, all, now);
  console.log("group mail:", JSON.stringify({ new_mail: first.events.length, state, runs, slowest_ms: slowest, read: all.length, results: tally(results), ...report(s), with_verified_reply: s.cases.filter((c) => c.first_human_response_at).length, second_pass_changed_nothing: before === JSON.stringify([s.cases, s.events]),
    address_or_text_stored: /@[\w-]+\.\w/.test(JSON.stringify([s.cases, s.events, s.alerts]).replace(/(insurance|support|insuranceclaims)@sankash\.in/g, "")) || s.events.some((e) => e.snippet && e.snippet !== "STOP") }));
} catch (e) { console.log("group mail: stopped,", code(e)); }
const key = reportKey(env);
if (key) try {
  const s = store(), http = (u: string, i: any) => fetch(u, i), known = async (ids: string[]) => new Set(ids.filter((id) => s.events.some((e) => e.source_event_id === id)));
  const live = await readReport(http, key, { activation, since: activation, now }, known);
  console.log("whatsapp now:", JSON.stringify({ messages: live.events.length, not_matched: live.unmatched, missing_from_report: live.missed, cut_short: live.capped }));
  let history = historyOf(null), slowest = 0;
  for (let i = 0; i < STEPS; i++) { const t = Date.now(), out = await readHistory(http, key, { history, activation, now }, known); if (!out) break; await ingestBatch(s, DEFAULT_HOURS, out.events, now);
    for (const x of out.excluded) await s.addEvent({ case_id: null, source: "whatsapp", source_event_id: x.id, kind: "message", actor: "system", occurred_at: now.toISOString(), snippet: null, excluded_reason: x.reason, meta: {} }); history = out.next; slowest = Math.max(slowest, Date.now() - t); }
  console.log("whatsapp earlier days:", JSON.stringify({ steps: STEPS, slowest_ms: slowest, position: history, left_out: tally(s.events.map((e) => e.excluded_reason).filter(Boolean)), ...report(s) }));
} catch (e) { console.log("whatsapp: stopped,", code(e)); }
