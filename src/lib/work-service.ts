import { supabase } from "@/integrations/supabase/client";
import type { WorkCase } from "../../supabase/functions/_shared/work/engine";
import { ORIGINS, SOURCES, START } from "../../supabase/functions/_shared/work/scope";
import { formatIST } from "../../supabase/functions/_shared/work/sla";
export const sourceLabel = (key: string | null | undefined) => ORIGINS.find((s) => s.key === key)?.label ?? "Source not verified";
const DONE = ["resolved", "lost", "suppressed"];
export const waitingOn = (r: { state: string; owner_id: string | null; classification?: string }, owner: string) => DONE.includes(r.state) ? "Nobody — closed" : r.state === "waiting_customer" ? "Customer" : r.owner_id ? owner : r.classification === "claims" ? "Claims team to take" : "A manager to assign";
// A reply sent directly to the customer, outside the group, cannot be seen here: that is unknown, not a missed response.
export const humanReply = (r: { last_human_response_at: string | null; origin: string }) => r.last_human_response_at ? formatIST(r.last_human_response_at)
  : r.origin === "email" ? "No verified reply seen — coverage unknown" : "Unknown — check replies in Hello";
// WhatsApp replies cannot be confirmed here, so every open WhatsApp case says so. Closed cases need no follow-up.
export const checkHello = (r: { state: string; origin: string; channels?: string[] | null }) => !DONE.includes(r.state) && (r.origin === "whatsapp" || !!r.channels?.includes("whatsapp"));
export const PRIORITY: Record<string, string> = { critical: "Critical", urgent: "Urgent", callback: "Call back", regular: "Regular", support: "Support", info: "Info" };
export const NEXT: Record<string, string> = { call: "Call", open_chat: "Reply in chat", reply_email: "Reply by email", review: "Review" };
export const ESCALATION = ["", "Owner alerted", "Escalated to supervisor", "Escalated to management"];
export const ALERT_LEVEL: Record<string, string> = { owner: "First reminder", supervisor: "Second reminder", management: "Final reminder" };
export type WorkAlert = { id: string; case_id: string | null; kind: string; audience: string; body: string; created_at: string };
export type AlertGroup = WorkAlert & { key: string; ids: string[] };
// Display only: the first-response levels of one case become one reminder with the highest level and the latest time. Every other alert stays separate.
export function groupAlerts(alerts: WorkAlert[]): AlertGroup[] {
  const groups = new Map<string, AlertGroup>(), rank = (a: WorkAlert) => ["owner", "supervisor", "management"].indexOf(a.audience);
  for (const a of alerts) {
    const key = a.kind === "first_response" && a.case_id ? `${a.kind}:${a.case_id}` : a.id, have = groups.get(key);
    if (!have) { groups.set(key, { ...a, key, ids: [a.id] }); continue; }
    groups.set(key, { ...(rank(a) > rank(have) ? a : have), key, ids: [...have.ids, a.id], created_at: Date.parse(a.created_at) > Date.parse(have.created_at) ? a.created_at : have.created_at });
  }
  return [...groups.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}
export type WorkRow = WorkCase & { last_human_response_at: string | null; due_at: string | null; overdue: boolean; bucket: "now" | "today" | "later" | "done" | "older"; is_escalated: boolean; sort_rank: number };
export const workRpc = async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await (supabase as any).rpc(name, args);
  if (error) throw new Error(({ already_taken: "Someone has already taken this claim.", owner_only: "Only the owner can do this.", owner_not_authorised: "That person is not on the claims team.", not_allowed: "You don’t have access to do this." } as Record<string, string>)[error.message] ?? (error.message || "Unable to load work"));
  return data as T;
};
// The overview and the lists behind its numbers use the same rules: from 1 December 2026 in India, merged copies and opted-out requests left out.
type Count = { total: number; pending: number; completed: number };
export type OperationsOverview = Count & { lost: number; new: number; in_progress: number; waiting_customer: number; review: number; older_pending: number; opted_out: number; unassigned: number;
  ages: Record<"day" | "three" | "week" | "over", number>; sources: Record<string, Count>; queues: Record<string, Count>; owners: { owner_id: string; name: string | null; pending: number }[] };
export type Coverage = { on: boolean; last_read: string | null; partial: boolean | null; failed: boolean; earlier: "waiting" | "reading" | "blocked" | "done"; read_to: string | null; first_found: string | null; missing: boolean };
export const AGES = [{ key: "day", label: "Less than 1 day", from: 0, to: 1 }, { key: "three", label: "1 to 3 days", from: 1, to: 3 }, { key: "week", label: "3 to 7 days", from: 3, to: 7 }, { key: "over", label: "More than 7 days", from: 7, to: 0 }] as const;
export const QUEUES = [{ key: "claims", label: "Claims" }, { key: "issuance", label: "Issuance" }, { key: "onboarding", label: "Onboarding" }, { key: "payments", label: "Payments" }, { key: "sales", label: "Sales" }, { key: "support", label: "Support" }, { key: "general", label: "Not sorted yet" }] as const;
export const STATUS: Record<string, string> = { all: "All requests", pending: "Pending", new: "New", in_progress: "In progress", waiting_customer: "Waiting for customer", completed: "Completed", lost: "Closed, not completed" };
export type Focus = { status?: string | null; source?: string | null; queue?: string | null; age?: string | null; review?: string | null; owner?: string | null };
export const FOCUS = ["status", "source", "queue", "age", "review", "owner"] as const;
export const listLink = (f: Focus) => "/ops/work?" + new URLSearchParams({ view: "work", scope: "team", bucket: "all", ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) as Record<string, string> });
export const focusText = (f: Focus) => [STATUS[f.status ?? ""], f.source && sourceLabel(f.source), QUEUES.find((q) => q.key === f.queue)?.label, AGES.find((a) => a.key === f.age)?.label, f.review && "needs checking", f.owner === "none" && "unassigned"].filter(Boolean).join(" · ");
export type WorkFilters = Focus & { search: string; bucket: string; scope: string; page: number };
export async function workList(f: WorkFilters, user: string) {
  let q = (supabase as any).from("work_queue").select("*", { count: "exact" }).is("merged_into", null);
  if (f.scope === "mine") q = q.eq("owner_id", user);
  if (f.scope === "unassigned") q = q.is("owner_id", null).neq("bucket", "done");
  if (f.scope === "overdue") q = q.eq("overdue", true);
  if (f.scope === "escalated") q = q.eq("is_escalated", true);
  if (["claims", "support", "issuance"].includes(f.scope)) q = q.eq("queue", f.scope);
  if (f.scope === "review") q = q.eq("classification", "private");
  if (f.owner) q = f.owner === "none" ? q.is("owner_id", null) : q.eq("owner_id", f.owner);
  if (f.status && STATUS[f.status]) {
    q = q.gte("received_at", new Date(START).toISOString()).neq("state", "suppressed");
    if (f.status === "pending") q = q.in("state", ["new", "in_progress", "waiting_customer"]);
    else if (f.status !== "all") q = q.eq("state", f.status === "completed" ? "resolved" : f.status);
    if (f.source) q = q.eq("source_key", f.source);
    if (f.queue) q = q.eq("queue", f.queue);
    if (f.review) q = q.or("ambiguous.eq.true,queue.eq.general");
    const age = AGES.find((a) => a.key === f.age), ago = (days: number) => new Date(Date.now() - days * 86400000).toISOString();
    if (age?.from) q = q.lte("received_at", ago(age.from));
    if (age?.to) q = q.gt("received_at", ago(age.to));
  }
  if (f.bucket !== "all") q = q.eq("bucket", f.bucket);
  const s = f.search.trim().replace(/[%_,().]/g, "").slice(0, 80);
  if (s) q = q.or(`display_name.ilike.%${s}%,reference.ilike.%${s}%,reason.ilike.%${s}%`);
  const { data, count, error } = await q.order("sort_rank").order("due_at", { nullsFirst: false }).order("received_at", { ascending: false }).order("id").range(f.page * 25, f.page * 25 + 24);
  if (error) throw new Error("Couldn’t load work. Please refresh.");
  return { rows: (data ?? []) as WorkRow[], count: count ?? 0 };
}
export async function workDetail(id: string, claim = false) {
  // Claims come through one checked call: the handler and the owner get history and promises, other claims staff get none.
  if (claim) { const d = await workRpc<any>("work_claim_detail", { _case: id }); return { events: d?.events ?? [], commitments: d?.commitments ?? [] }; }
  const [events, commitments] = await Promise.all([
    (supabase as any).from("work_events").select("*").eq("case_id", id).order("occurred_at", { ascending: false }).limit(100),
    (supabase as any).from("work_commitments").select("*").eq("case_id", id).order("due_at"),
  ]);
  if (events.error || commitments.error) throw new Error("Couldn’t load the case history.");
  return { events: events.data ?? [], commitments: commitments.data ?? [] };
}
export async function workSources() {
  const { data, error } = await supabase.from("work_sources").select("*").order("key");
  if (error) throw new Error("Couldn’t load source status.");
  return data ?? [];
}
export type SyncResult = { result: string; sources?: Record<string, { ok: boolean; new: number; error?: string }> };
const SYNC_PROBLEM: Record<string, string> = { hello_permission_missing: "MSG91 read permission is missing", connection_unverified: "the connected mailbox is not the approved one", owner_unverified: "the owner account is not verified", not_connected: "not connected", whatsapp_report_refused: "MSG91 refused the message report", gmail_partial_read: "some messages could not be read yet" };
export const PARTIAL = "whatsapp_report_incomplete", PARTIAL_TEXT = "Some messages may be missing. Check Hello.";
const cases = (n: number) => `${n} ${n === 1 ? "case" : "cases"} added`;
type SyncRun = { ok: boolean; note: string | null; seen: number | null; new_events: number | null; duplicates: number | null; excluded: number | null; unexplained_missing: number | null };
// "new_events" counts cases created, older ones included; "seen" counts messages.
export function lastCheck(r: SyncRun): string {
  const counts = `${r.seen ?? "?"} messages checked, ${r.new_events == null ? "cases added unknown" : cases(r.new_events)} (may include older messages)`;
  if (r.note === PARTIAL) return `Partial sync · ${counts}. ${PARTIAL_TEXT}`;
  if (r.ok) return `${counts}, ${r.duplicates ?? "?"} already saved, ${r.excluded ?? "?"} left out, ${r.unexplained_missing ?? "?"} unexplained`;
  if (["more_pages_pending", "older_mail_paused"].includes(r.note ?? "")) return "still catching up, counts are not complete";
  return `Read failed${SYNC_PROBLEM[r.note ?? ""] ? `: ${SYNC_PROBLEM[r.note!]}` : ". Some messages may be missing."}`;
}
// Plain words for each feed after a sync. A feed that did not finish is never described as up to date.
export function syncLines(r: SyncResult): string[] {
  if (r.result === "off") return ["Sync is switched off. Nothing was read."];
  if (r.result !== "checked") return ["Another sync is already running."];
  return SOURCES.map((s) => { const x = r.sources?.[s.key];
    return `${s.label}: ` + (!x ? "off, not read" : x.ok ? `up to date, ${cases(x.new)} (may include older messages)` : x.error === PARTIAL ? `partial sync, ${cases(x.new)} (may include older messages). ${PARTIAL_TEXT}` : x.error ? `needs attention, ${SYNC_PROBLEM[x.error] ?? "the last read failed"}` : `still catching up, ${cases(x.new)} so far`); });
}
export const workOutcome = async (id: string, outcome: string, note: string, due: string | null, evidence_kind: string | null, evidence_ref: string | null) => { const r = await workRpc<any>("work_record_outcome", {
  _case: id, _outcome: outcome, _note: note || null, _due: due, _evidence_kind: evidence_kind, _evidence_ref: evidence_ref,
}); if (r?.restricted) throw new Error("Moved to the protected claims queue. No outcome was saved."); return r; };
export const workTake = (id: string) => workRpc<boolean>("work_take_claim", { _case: id });
export const ageOf = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`; };
export const workReassign = (id: string, owner: string) => workRpc<boolean>("work_reassign", { _case: id, _owner: owner });
export const workContact = (id: string) => workRpc<{ phone: string | null; email: string | null; hello_channel_id: number | null }>("work_contact", { _case: id });
