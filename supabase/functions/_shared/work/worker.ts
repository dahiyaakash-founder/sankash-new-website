// Read-only source synchronisation and in-app reminders. No send, assignment, template, forwarding or attachment API.
// Off until work_settings.workers_enabled AND the individual work_source is connected/enabled with an activation time.
import { ingest, mailEventId, tick, reconcile, replayMissing, type Incoming } from "./engine.ts";
import { DEFAULT_HOURS, type Hours } from "./sla.ts";
import { DatabaseStore } from "./store.ts";
import { reader, syncMailbox, type Http } from "./gmail.ts";
import { helloListUrl, helloEvents } from "./feeds.ts";
import { WHATSAPP, fixedSource, whatsappBinding } from "./scope.ts";
// Strict zoned ISO or epoch time only. Never guess a timezone for provider timestamps.
function instant(value: unknown): number | null {
  if (typeof value === "number" || (typeof value === "string" && /^\d{10}(?:\d{3})?$/.test(value))) {
    const n = Number(value); return Number.isSafeInteger(n) ? n >= 1e12 && n < 1e13 ? n : n >= 1e9 && n < 1e10 ? n * 1000 : null : null;
  }
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
    const t = Date.parse(value); return Number.isFinite(t) ? t : null;
  }
  return null;
}
import { refreshSummary } from "./ai.ts";
import type { Summarise } from "./ai.ts";

export type Dependencies = {
  http: Http; emailCredentials: () => { lovableKey: string; connectionKey: string } | null;
  helloKey: () => string | null; summarise: Summarise; now: () => Date;
};
const safe = (error: unknown) => {
  const message = error instanceof Error ? error.message : "source_failed";
  return /^([a-z_]+)(_[0-9]{3})?$/.test(message) ? message.slice(0, 60) : "source_failed";
};
async function check<T>(q: PromiseLike<{ data: T; error: unknown }>): Promise<T> { const { data, error } = await q; if (error) throw new Error("work_store_failed"); return data; }

// Uses the project's documented ticket-list endpoint only. It requires full messages, not only last_message; if unavailable it fails closed and marks a gap.
export async function readHello(http: Http, key: string, since: Date, ownerOf: (agent:number)=>Promise<string|null> = async()=>null): Promise<{ events: Incoming[]; seen: { id: string; at: string }[]; excluded: { id: string; reason: string }[]; review: number }> {
  const all: Incoming[] = [], excluded: { id: string; reason: string }[] = []; let review = 0;
  for (const type of ["open", "snooze", "close"]) {
    for (let page = 0; page < 5; page++) {
      const url = helloListUrl(String(WHATSAPP.inbox), page * 50).replace("type=open", "type=" + type); // only inbox 8102; the list filter is not trusted, every record is checked below
      const r = await http(url, { method: "GET", headers: { authkey: key, Accept: "application/json" }, redirect: "error" });
      if (!r.ok) throw new Error("hello_read_" + r.status);
      const body = await r.json();
      if (!Array.isArray(body.chat_channels) || body.success === false) throw new Error("hello_format_unverified");
      for (const c of body.chat_channels) {
        // Only inbox 8102 on the SanKash number. Another number, channel or inbox, or a binding that is missing or contradictory, is left out by ticket id alone.
        const binding = whatsappBinding(c);
        if (binding !== "ok") { excluded.push({ id: "wa-ticket:" + (Number.isSafeInteger(Number(c.id)) ? Number(c.id) : "unknown"), reason: binding }); if (binding.startsWith("binding_")) review++; continue; }
        if (c.is_deleted || c.is_blocked) continue;
        if (!Array.isArray(c.messages)) throw new Error("hello_full_history_unavailable");
        const owner = c.assignee_type === "agent" && Number.isInteger(Number(c.assignee_id)) ? await ownerOf(Number(c.assignee_id)) : null;
        for (const m of c.messages) {
          const at = instant(m.created_at ?? m.timestamp), id = m.id ?? m.message_id;
          if (at == null || id == null || !["client", "agent", "system"].includes(m.by ?? m.sender_type)) throw new Error("hello_message_unverified");
          if (at < since.getTime()) continue;
          // A campaign, an internal note or a delivery/read status is never a customer reply or a human response.
          const sort = String(m.type ?? m.message_type ?? "").toLowerCase(), campaign = m.campaign_id != null || /campaign|broadcast|template/.test(sort);
          const skip = m.is_note === true || /note/.test(sort) ? "internal_note" : /status|receipt|deliver/.test(sort) ? "delivery_status" : campaign && (m.by ?? m.sender_type) === "client" ? "campaign_not_reply" : null;
          if (skip) { excluded.push({ id: "wa:" + id, reason: skip }); continue; }
          const text = typeof m.message?.text === "string" ? m.message.text : typeof m.text === "string" ? m.text : "";
          const ev = helloEvents({ id: String(id), ticket: Number(c.id), at: new Date(at).toISOString(), direction: (m.by ?? m.sender_type) === "client" ? "in" : "out",
            automated: (m.by ?? m.sender_type) === "system" || m.automated === true || campaign, phone: c.customer_number, name: c.customer_name, text, agent_user: (m.by ?? m.sender_type)==="agent" && Number.isInteger(Number(m.agent_id)) ? await ownerOf(Number(m.agent_id)) ?? undefined : undefined });
          if(ev.kind==="message")ev.owner_id=owner;
          all.push(ev);
        }
      }
      if (body.chat_channels.length < 50) break;
      if (page === 4 && Number(body.total_ticket_count) > 250) throw new Error("hello_page_gap");
    }
  }
  all.sort((a, b) => a.at.localeCompare(b.at));
  return { events: all, excluded, review, seen: [...all.map((e) => ({ id: e.id, at: e.at })), ...excluded.map((x) => ({ id: x.id, at: since.toISOString() }))] };
}

export async function runWork(db: any, dep: Dependencies): Promise<{ result: string; sources?: Record<string, { ok: boolean; new: number; duplicates: number; excluded: number; error?: string }>; alerts?: number }> {
  const setting = await check<any>(db.from("work_settings").select("*").eq("id", true).single());
  if (!setting?.workers_enabled) return { result: "off" }; // BEFORE any credential lookup or provider call
  const lease = await check<string | null>(db.rpc("work_claim_worker"));
  if (!lease) return { result: "busy_or_off" };
  const store = new DatabaseStore(db), now = dep.now();
  const hours: Hours = { start: setting.work_start?.slice(0, 5) ?? DEFAULT_HOURS.start, end: setting.work_end?.slice(0, 5) ?? DEFAULT_HOURS.end,
    days: setting.work_days ?? DEFAULT_HOURS.days, sla: setting.sla ?? DEFAULT_HOURS.sla };
  const result: Record<string, { ok: boolean; new: number; duplicates: number; excluded: number; error?: string }> = {};
  try {
    const sources = await check<any[]>(db.from("work_sources").select("*").eq("enabled", true));
    for (const src of sources) {
      // Exactly the two fixed readers, with the identity the server expects. Anything else is never read, whatever the row says.
      if (!fixedSource(src.key, src.kind, src.address)) { result[src.key] = { ok: false, new: 0, duplicates: 0, excluded: 0, error: "out_of_scope_source" }; continue; }
      if (!src.connected || !src.activation_at) { result[src.key] = { ok: false, new: 0, duplicates: 0, excluded: 0, error: "not_connected" }; continue; }
      const start = dep.now();
      const eventById = new Map<string, Incoming>();
      await check(db.from("work_sources").update({ last_attempt_at: start.toISOString() }).eq("key", src.key));
      let events: Incoming[] = [], excluded: { id: string; reason: string }[] = [], cursor = src.sync_cursor, gap: string | null = null, seen: { id: string; at: string }[] = [];
      let made = 0, duplicates = 0, excludedCount = 0, review = 0, pending = false, partial = false, note: string | null = null;
      try {
        if (src.kind === "gmail") {
          const keys = dep.emailCredentials(); if (!keys) throw new Error("not_connected");
          // Without one verified owner account nobody could see private work, so the mailbox is not even opened.
          if (!(await store.privateOwner())) throw new Error("owner_unverified");
          const out = await syncMailbox(reader(dep.http, keys.lovableKey, keys.connectionKey), { cursor: src.sync_cursor, activation_at: src.activation_at }, now);
          events = out.events; review = out.gone; cursor = out.cursor; pending = !out.complete; partial = out.failed > 0;
          // What was read in full is filed now; the unread part is repeated from the same position next time.
          note = partial ? "gmail_partial_read" : out.older === "paused" ? "older_mail_paused" : null;
        } else {
          const key = dep.helloKey(); if (!key) throw new Error("not_connected");
          const since = new Date(Math.max(new Date(src.activation_at).getTime(), new Date(src.last_good_sync_at ?? src.activation_at).getTime() - 120000));
          const out = await readHello(dep.http, key, since, agent=>check<string|null>(db.rpc("work_hello_owner",{_agent:agent}))); events = out.events; seen = out.seen; excluded = out.excluded; review = out.review; cursor = now.toISOString();
        }
        // Incoming events are in time order, and sources are processed serially under one lease (no double queues).
        // Claims restriction happens inside ingest before any routing, summary or alert and propagates to linked cases.
        for (const ev of events) {
          const out = await ingest(store, hours, ev, now);
          // Mail that is not business is counted and forgotten: no id, no reason, no row. Only stored messages are checked back below.
          if (src.kind === "gmail" && out.result !== "excluded" && out.case_id && !ev.historic) {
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
        let recon = reconcile(seen, captured, leftOut), recovered = 0;
        if (recon.missing.length) {
          const missing = [...recon.missing];
          await replayMissing(store,hours,missing.map(id=>eventById.get(id)).filter((e): e is Incoming=>!!e),now); // one bounded pass through the deduped normal path
          const checked = await check<any[]>(db.from("work_events").select("source_event_id,recorded_at,excluded_reason").eq("source",eventSource).in("source_event_id",missing));
          for (const r of checked) { if(r.excluded_reason)leftOut.add(r.source_event_id); else captured.set(r.source_event_id,r.recorded_at); }
          recovered=checked.length; // verified durable rows only, never an in-memory success count
          recon=reconcile(seen,captured,leftOut);
        }
        if (recon.missing.length) gap = src.last_good_sync_at ?? src.activation_at;
        await check(db.from("work_sync_runs").insert({ source: src.key, started_at: start.toISOString(), finished_at: dep.now().toISOString(), ok: !gap && !pending && !partial, note: pending ? "more_pages_pending" : note,
          seen: recon.seen, new_events: made, duplicates, excluded: excludedCount, unexplained_missing: recon.missing.length, recovered, max_delay_seconds: recon.max_delay_seconds }));
        await check(db.from("work_sources").update({ sync_cursor: gap ? src.sync_cursor : cursor, last_good_sync_at: gap || pending || partial ? src.last_good_sync_at : now.toISOString(),
          last_error: gap ? "gap_needs_review" : review ? src.kind === "gmail" ? "mail_gone_review" : "binding_needs_review" : pending ? "more_pages_pending" : note, gap_from: gap,
          // Coverage is per source. WhatsApp conversations carry their own replies; email replies from colleagues who left the connected mailbox out stay unknown.
          inbound_coverage: gap || review || pending || partial ? "partial" : "verified", ...(src.kind === "whatsapp" ? { reply_coverage: gap || review ? "partial" : "verified" } : {}) }).eq("key", src.key));
        result[src.key] = { ok: !gap && !pending && !partial, new: made, duplicates, excluded: excludedCount, ...(partial ? { error: note! } : {}) };
      } catch (e) {
        const category = safe(e);
        await check(db.from("work_sources").update({ last_error: category, gap_from: src.gap_from ?? src.last_good_sync_at ?? src.activation_at }).eq("key", src.key));
        await check(db.from("work_sync_runs").insert({ source: src.key, started_at: start.toISOString(), finished_at: dep.now().toISOString(), ok: false, note: category }));
        const who = await store.privateOwner();
        if (who) await store.addAlert({ case_id: null, recipient_id: who, audience: "management", kind: "sync_problem", body: "A work source could not be checked. Coverage is unknown; see Source status.", dedupe_key: `sync:${src.key}:${src.last_good_sync_at ?? "never"}` });
        result[src.key] = { ok: false, new: made, duplicates, excluded: excludedCount, error: category };
      }
    }
    // Model summaries are optional. AI-off still refreshes deterministic summaries. No duplicate processing of unchanged cases.
    for (const c of await store.openCases()) await refreshSummary(store, c, setting.ai_enabled ? dep.summarise : null, now);
    const reminders = await tick(store, hours, now);
    return { result: "checked", sources: result, alerts: reminders.alerts };
  } finally { await check(db.rpc("work_release_worker", { _token: lease })); }
}
