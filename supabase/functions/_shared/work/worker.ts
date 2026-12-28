// Read-only source synchronisation and in-app reminders. No send, assignment, template, forwarding or attachment API.
// Off until work_settings.workers_enabled AND the individual work_source is connected/enabled with an activation time.
import { ingestBatch, mailEventId, tick, reconcile, replayMissing, type Incoming } from "./engine.ts";
import { DEFAULT_HOURS, type Hours } from "./sla.ts";
import { DatabaseStore } from "./store.ts";
import { reader, syncMailbox, syncOlder, type Http } from "./gmail.ts";
import { readHello } from "./hello.ts";
import { historyOf, readHistory, readReport } from "./report.ts";
import { fixedSource } from "./scope.ts";
import { refreshSummary } from "./ai.ts";
import type { Summarise } from "./ai.ts";

export type Dependencies = {
  http: Http; emailCredentials: () => { lovableKey: string; connectionKey: string } | null;
  helloKey: () => string | null; reportKey?: () => string | null; summarise: Summarise; now: () => Date;
};
// One run every five minutes, so each stays far below that and below the platform's limits. Live messages first; earlier mail and chats only in the time that is left.
const LIVE_LIMIT = 60000, OLDER_START = 25000, OLDER_LIMIT = 45000, CHATS_START = 40000, CHATS_LIMIT = 65000, SUMMARIES = 20;
const safe = (error: unknown) => {
  const message = error instanceof Error ? error.message : "source_failed";
  return /^([a-z_]+)(_[0-9]{3})?$/.test(message) ? message.slice(0, 60) : "source_failed";
};
async function check<T>(q: PromiseLike<{ data: T; error: unknown }>): Promise<T> { const { data, error } = await q; if (error) throw new Error("work_store_failed"); return data; }

// Hello history and the message report give the same message different ids. Whichever read this inbox first keeps it, so nothing is ever filed twice.
// Changing over is an operator step: a new go-live time and an empty position.
export type WhatsappReader = "history" | "report";
export function whatsappReader(cursor: string | null, history: boolean, report: boolean): WhatsappReader | null {
  let used: unknown = null; try { used = JSON.parse(cursor ?? "null")?.reader; } catch { /* no reader chosen yet */ }
  if (used === "history") return history ? "history" : null;
  if (used === "report") return report ? "report" : null;
  return history ? "history" : report ? "report" : null;
}
export async function runWork(db: any, dep: Dependencies): Promise<{ result: string; sources?: Record<string, { ok: boolean; new: number; duplicates: number; excluded: number; error?: string }>; alerts?: number }> {
  const setting = await check<any>(db.from("work_settings").select("*").eq("id", true).single());
  if (!setting?.workers_enabled) return { result: "off" }; // BEFORE any credential lookup or provider call
  const lease = await check<string | null>(db.rpc("work_claim_worker"));
  if (!lease) return { result: "busy_or_off" };
  const store = new DatabaseStore(db), now = dep.now(), spent = () => dep.now().getTime() - now.getTime();
  let olderMail: { read: () => ReturnType<typeof syncOlder>; run: any; made: number; duplicates: number; excluded: number } | null = null;
  let olderChats: { key: string; activation: Date; cursor: string; run: string | null; known: (ids: string[]) => Promise<Set<string>>; ownerOf: (agent: number) => Promise<string | null> } | null = null;
  const hours: Hours = { start: setting.work_start?.slice(0, 5) ?? DEFAULT_HOURS.start, end: setting.work_end?.slice(0, 5) ?? DEFAULT_HOURS.end,
    days: setting.work_days ?? DEFAULT_HOURS.days, sla: setting.sla ?? DEFAULT_HOURS.sla };
  const result: Record<string, { ok: boolean; new: number; duplicates: number; excluded: number; error?: string }> = {};
  try {
    const sources = await check<any[]>(db.from("work_sources").select("*").eq("enabled", true));
    sources.sort((a, b) => Number(b.kind === "whatsapp") - Number(a.kind === "whatsapp"));
    for (const src of sources) {
      // Exactly the two fixed readers, with the identity the server expects. Anything else is never read, whatever the row says.
      if (!fixedSource(src.key, src.kind, src.address)) { result[src.key] = { ok: false, new: 0, duplicates: 0, excluded: 0, error: "out_of_scope_source" }; continue; }
      if (!src.connected || !src.activation_at) { result[src.key] = { ok: false, new: 0, duplicates: 0, excluded: 0, error: "not_connected" }; continue; }
      const start = dep.now();
      const eventById = new Map<string, Incoming>();
      await check(db.from("work_sources").update({ last_attempt_at: start.toISOString() }).eq("key", src.key));
      let events: Incoming[] = [], excluded: { id: string; reason: string }[] = [], cursor = src.sync_cursor, gap: string | null = null, seen: { id: string; at: string }[] = [];
      let made = 0, duplicates = 0, excludedCount = 0, review = 0, pending = false, partial = false, note: string | null = null, viaReport = false, incomplete = false;
      try {
        if (src.kind === "gmail") {
          const keys = dep.emailCredentials(); if (!keys) throw new Error("not_connected");
          // Without one verified owner account nobody could see private work, so the mailbox is not even opened.
          if (!(await store.privateOwner())) throw new Error("owner_unverified");
          const box = reader(dep.http, keys.lovableKey, keys.connectionKey), out = await syncMailbox(box, { cursor: src.sync_cursor, activation_at: src.activation_at }, now);
          events = out.events; review = out.gone; cursor = out.cursor; pending = !out.complete; partial = out.failed > 0;
          // What was read in full is filed now; the unread part is repeated from the same position next time.
          note = partial ? "gmail_partial_read" : null;
          if (out.complete) olderMail = { read: () => syncOlder(box, { cursor: out.cursor, activation_at: src.activation_at }, now), run: null, made: 0, duplicates: 0, excluded: 0 };
        } else {
          const key = dep.helloKey(), report = dep.reportKey?.() ?? null, reader = whatsappReader(src.sync_cursor, !!key, !!report);
          if (!reader) throw new Error("hello_permission_missing");
          viaReport = reader === "report";
          const since = new Date(Math.max(new Date(src.activation_at).getTime(), new Date(src.last_good_sync_at ?? src.activation_at).getTime() - 120000));
          const ownerOf = (agent: number) => check<string|null>(db.rpc("work_hello_owner",{_agent:agent}));
          const known = async (ids: string[]) => { const have = new Set<string>(); for (let i = 0; i < ids.length; i += 200) (await check<any[]>(db.from("work_events").select("source_event_id").eq("source","whatsapp").in("source_event_id", ids.slice(i, i + 200)))).forEach((r) => have.add(r.source_event_id)); return have; };
          if (viaReport) {
            const out = await readReport(dep.http, report!, { activation: new Date(src.activation_at), since, now }, known, ownerOf); events = out.events; seen = out.seen; excluded = out.excluded; review = out.unmatched;
            incomplete = out.capped || out.missed > 0 || out.unmatched > 0; if (incomplete) note = "whatsapp_report_incomplete";
          } else { const out = await readHello(dep.http, key!, since, ownerOf); events = out.events; seen = out.seen; excluded = out.excluded; review = out.review; }
          cursor = JSON.stringify({ reader, ...(viaReport ? { history: historyOf(src.sync_cursor) } : {}) });
          if (viaReport) olderChats = { key: report!, activation: new Date(src.activation_at), cursor, run: null, known, ownerOf };
        }
        // Incoming events are in time order, and sources are processed serially under one lease (no double queues).
        // Claims restriction happens inside ingest before any routing, summary or alert and propagates to linked cases.
        const filed = await ingestBatch(store, hours, events, now, () => spent() > LIVE_LIMIT);
        if (filed.length < events.length) {
          // Out of time between two messages. What is filed stays; the position does not move, so the rest is read again and nothing is passed over.
          const left = new Set(events.slice(filed.length).map((e) => e.id)); seen = seen.filter((x) => !left.has(x.id)); pending = true; cursor = src.sync_cursor; olderMail = null; olderChats = null;
        }
        for (const [i, ev] of events.slice(0, filed.length).entries()) {
          const out = filed[i];
          // Mail that is not business is counted and forgotten: no id, no reason, no row. Only stored messages are checked back below.
          if (src.kind === "gmail" && out.result !== "excluded" && out.case_id) {
            const id = await mailEventId(ev.id); seen.push({ id, at: ev.at }); eventById.set(id, ev);
          } else if (src.kind === "whatsapp") eventById.set(ev.id, ev);
          if (out.result === "created") made++; else if (out.result === "duplicate") duplicates++; else if (out.result === "excluded" || out.result === "suppressed") excludedCount++;
        }
        const eventSource = src.kind === "gmail" ? "gmail" : src.kind;
        for (const x of excluded) { if (await store.addEvent({ case_id: null, source: eventSource, source_event_id: x.id, kind: "message", actor: "system", occurred_at: now.toISOString(), snippet: null, excluded_reason: x.reason, meta: {} })) excludedCount++; else duplicates++; }
        // Independent read-back: compare source IDs with durable event IDs, not with an in-memory success counter.
        const unique = [...new Set(seen.map((x) => x.id))], captured = new Map<string, string>(), leftOut = new Set<string>();
        for (let i = 0; i < unique.length; i += 200) {
          const records = await check<any[]>(db.from("work_events").select("source_event_id,recorded_at,excluded_reason").eq("source", eventSource).in("source_event_id", unique.slice(i, i + 200)));
          records.forEach((r) => r.excluded_reason ? leftOut.add(r.source_event_id) : captured.set(r.source_event_id, r.recorded_at));
        }
        const golive = new Date(src.activation_at).toISOString();
        let recon = reconcile(seen, captured, leftOut, golive), recovered = 0;
        if (recon.missing.length) {
          const missing = [...recon.missing];
          await replayMissing(store,hours,missing.map(id=>eventById.get(id)).filter((e): e is Incoming=>!!e),now); // one bounded pass through the deduped normal path
          const checked = await check<any[]>(db.from("work_events").select("source_event_id,recorded_at,excluded_reason").eq("source",eventSource).in("source_event_id",missing));
          for (const r of checked) { if(r.excluded_reason)leftOut.add(r.source_event_id); else captured.set(r.source_event_id,r.recorded_at); }
          recovered=checked.length; // verified durable rows only, never an in-memory success count
          recon=reconcile(seen,captured,leftOut,golive);
        }
        if (recon.missing.length) gap = src.last_good_sync_at ?? src.activation_at;
        const run = await check<any>(db.from("work_sync_runs").insert({ source: src.key, started_at: start.toISOString(), finished_at: dep.now().toISOString(), ok: !gap && !pending && !partial && !incomplete, note: pending ? "more_pages_pending" : note,
          seen: recon.seen, new_events: made, duplicates, excluded: excludedCount, unexplained_missing: recon.missing.length, recovered, max_delay_seconds: recon.max_delay_seconds }).select("id").single());
        if (src.kind === "gmail" && olderMail) { if (gap) olderMail = null; else Object.assign(olderMail, { run: run?.id ?? null, made, duplicates, excluded: excludedCount }); }
        if (src.kind === "whatsapp" && olderChats) { if (gap) olderChats = null; else olderChats.run = run?.id ?? null; }
        await check(db.from("work_sources").update({ sync_cursor: gap ? src.sync_cursor : cursor, last_good_sync_at: gap || pending || partial ? src.last_good_sync_at : now.toISOString(),
          last_error: gap ? "gap_needs_review" : incomplete ? note : review ? src.kind === "gmail" ? "mail_gone_review" : "binding_needs_review" : pending ? "more_pages_pending" : note, gap_from: gap,
          // Coverage is per source. WhatsApp conversations carry their own replies; email replies from colleagues who left the connected mailbox out stay unknown.
          inbound_coverage: gap || review || pending || partial || viaReport ? "partial" : "verified", ...(src.kind === "whatsapp" ? { reply_coverage: viaReport ? "unknown" : gap || review ? "partial" : "verified" } : {}) }).eq("key", src.key));
        result[src.key] = { ok: !gap && !pending && !partial && !incomplete, new: made, duplicates, excluded: excludedCount, ...(partial || incomplete ? { error: note! } : {}) };
      } catch (e) {
        const category = safe(e); if (src.kind === "gmail") olderMail = null; else olderChats = null;
        await check(db.from("work_sources").update({ last_error: category, gap_from: src.gap_from ?? src.last_good_sync_at ?? src.activation_at }).eq("key", src.key));
        await check(db.from("work_sync_runs").insert({ source: src.key, started_at: start.toISOString(), finished_at: dep.now().toISOString(), ok: false, note: category }));
        const who = await store.privateOwner();
        if (who) await store.addAlert({ case_id: null, recipient_id: who, audience: "management", kind: "sync_problem", body: "A work source could not be checked. Coverage is unknown; see Source status.", dedupe_key: `sync:${src.key}:${src.last_good_sync_at ?? "never"}` });
        result[src.key] = { ok: false, new: made, duplicates, excluded: excludedCount, error: category };
      }
    }
    // Model summaries are optional. AI-off still refreshes deterministic summaries. No duplicate processing of unchanged cases.
    const mine = (await store.openCases()).filter((c) => c.classification === "standard" && c.origin !== "email" && c.summary_source !== "staff"), counts = mine.length ? await store.eventCounts(mine.map((c) => c.id)) : new Map<string, number>();
    for (const c of mine.filter((c) => !c.summary || (counts.get(c.id) ?? 0) !== c.summary_event_count).slice(0, SUMMARIES)) await refreshSummary(store, c, setting.ai_enabled ? dep.summarise : null, now);
    const reminders = await tick(store, hours, now);
    // Everything current is saved by now. One small page of older mail follows; whatever happens to it, new mail, WhatsApp and reminders are already done.
    if (olderMail && spent() < OLDER_START) {
      const m = olderMail as NonNullable<typeof olderMail>; let state = "paused";
      try {
        const page = await m.read(), filed = await ingestBatch(store, hours, page.events, now, () => spent() > OLDER_LIMIT);
        for (const out of filed) { if (out.result === "created") m.made++; else if (out.result === "duplicate") m.duplicates++; else if (out.result === "excluded" || out.result === "suppressed") m.excluded++; }
        state = page.older;
        // The older position moves only when every message of the page was filed.
        if (state !== "paused" && filed.length === page.events.length) await check(db.from("work_sources").update({ sync_cursor: page.cursor }).eq("key", "gmail_stream"));
      } catch { state = "paused"; }
      const pause = state === "paused" ? { note: "older_mail_paused" } : {};
      if (m.run) await check(db.from("work_sync_runs").update({ finished_at: dep.now().toISOString(), new_events: m.made, duplicates: m.duplicates, excluded: m.excluded, ...pause }).eq("id", m.run));
      if (state === "paused") await check(db.from("work_sources").update({ last_error: "older_mail_paused" }).eq("key", "gmail_stream").is("last_error", null));
      Object.assign(result.gmail_stream, { new: m.made, duplicates: m.duplicates, excluded: m.excluded });
    }
    // Then one step of earlier WhatsApp days, filed quietly. A failure is noted beside its own position and never touches the live reader's state.
    if (olderChats && spent() < CHATS_START) {
      const m = olderChats as NonNullable<typeof olderChats>, before = historyOf(m.cursor), save = (history: unknown) => check(db.from("work_sources").update({ sync_cursor: JSON.stringify({ reader: "report", history }) }).eq("key", "whatsapp_8102"));
      try {
        const step = await readHistory(dep.http, m.key, { history: before, activation: m.activation, now }, m.known, m.ownerOf);
        if (step) {
          const filed = await ingestBatch(store, hours, step.events, now, () => spent() > CHATS_LIMIT), r = result.whatsapp_8102;
          for (const x of step.excluded) if (await store.addEvent({ case_id: null, source: "whatsapp", source_event_id: x.id, kind: "message", actor: "system", occurred_at: now.toISOString(), snippet: null, excluded_reason: x.reason, meta: {} })) r.excluded++;
          for (const out of filed) { if (out.result === "created") r.new++; else if (out.result === "duplicate") r.duplicates++; else if (out.result === "excluded" || out.result === "suppressed") r.excluded++; }
          if (filed.length === step.events.length) await save(step.next);
          if (m.run) await check(db.from("work_sync_runs").update({ finished_at: dep.now().toISOString(), new_events: r.new, duplicates: r.duplicates, excluded: r.excluded }).eq("id", m.run));
        }
      } catch (e) { await save({ ...before, blocked: safe(e) }); }
    }
    return { result: "checked", sources: result, alerts: reminders.alerts };
  } finally { await check(db.rpc("work_release_worker", { _token: lease })); }
}
