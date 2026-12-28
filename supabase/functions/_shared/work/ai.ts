// AI summaries. Off by default. The model only ever receives the minimum redacted text of standard cases; restricted cases never reach it.
// Model output is untrusted: it is validated, length-capped and can raise urgency but never lower it or message anyone.
import { redact } from "./classify.ts";
import { ruleSummary, type Store, type WorkCase, type WorkEvent } from "./engine.ts";
import { TIERS, tierRank, type Tier } from "./sla.ts";

export type AiInput = { channel: string; current_reason: string; messages: { who: "customer" | "staff"; text: string }[] };
export type AiOutput = { summary: string; intent: string; urgency: Tier; complaint: boolean; recommended_action: string; ambiguous: boolean; commitments: { text: string; due: string }[] };
export type Summarise = (input: AiInput) => Promise<unknown>;

export function buildAiInput(c: WorkCase, events: WorkEvent[]): AiInput | null {
  if (c.classification !== "standard" || c.origin === "email") return null;
  const messages = events.filter((e) => e.snippet && (e.actor === "customer" || e.actor === "staff") && e.snippet !== "STOP")
    .slice(-6).map((e) => ({ who: e.actor as "customer" | "staff", text: redact(e.snippet!, 240).replace(new RegExp(c.display_name.split(/\W+/).filter(w => w.length >= 3 && !["Unknown","example"].includes(w)).join("|") || "(?!)", "gi"), "[name]") }));
  return messages.length ? { channel: c.origin, current_reason: c.reason, messages } : null;
}
export function validateAi(raw: unknown): AiOutput | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== "object" || typeof o.summary !== "string" || !o.summary.trim() || !TIERS.includes(o.urgency as Tier)) return null;
  const commitments = Array.isArray(o.commitments) ? o.commitments.filter((x: any) => x && typeof x.text === "string" && !Number.isNaN(Date.parse(x.due))).slice(0, 3)
    .map((x: any) => ({ text: redact(x.text, 120), due: new Date(x.due).toISOString() })) : [];
  return { summary: redact(o.summary, 300), intent: redact(String(o.intent ?? "unknown"), 40), urgency: o.urgency as Tier, complaint: o.complaint === true,
    recommended_action: redact(String(o.recommended_action ?? ""), 120), ambiguous: o.ambiguous === true, commitments };
}
// Refreshes a case summary after new messages. Skips work already done, never overwrites a staff correction, and falls back to rules on any failure.
export async function refreshSummary(store: Store, c: WorkCase, summarise: Summarise | null, now: Date): Promise<"skipped" | "ai" | "rules"> {
  if (c.classification !== "standard" || c.origin === "email" || c.summary_source === "staff") return "skipped";
  const events = (await store.caseEvents(c.id)).filter((e) => e.actor === "customer" || e.actor === "staff");
  if (events.length === c.summary_event_count && c.summary) return "skipped";
  const input = c.historic ? null : buildAiInput(c, events);
  let out: AiOutput | null = null;
  if (summarise && input) { try { out = validateAi(await summarise(input)); } catch { out = null; } }
  if (!out) {
    const last = [...events].reverse().find((e) => e.actor === "customer" && e.snippet);
    await store.patchCase(c.id, { summary: ruleSummary(c.reason, c.origin, last?.snippet ?? ""), summary_source: "rules", summary_event_count: events.length });
    return "rules";
  }
  const tier = tierRank(out.urgency) < tierRank(c.tier) ? out.urgency : c.tier;
  await store.patchCase(c.id, { summary: out.summary + (out.recommended_action ? ` Next: ${out.recommended_action}` : "") + (out.complaint ? " (complaint)" : ""),
    summary_source: "ai", summary_event_count: events.length, tier, ambiguous: c.ambiguous || out.ambiguous,
    ambiguity_note: c.ambiguity_note ?? (out.ambiguous ? "Unclear request — confirm with the customer" : null) });
  // A precise promise the model found becomes a tracked commitment only when none is already pending for this case.
  const next = out.commitments.find((k) => new Date(k.due) > now);
  if (next && !(await store.pendingCommitments()).some((m) => m.case_id === c.id))
    await store.addCommitment({ case_id: c.id, text: next.text, due_at: next.due, source: "ai", created_at: now.toISOString() });
  return "ai";
}
