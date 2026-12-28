import { supabase } from "@/integrations/supabase/client";
import type { WorkCase } from "../../supabase/functions/_shared/work/engine";
import { ORIGINS, SOURCES } from "../../supabase/functions/_shared/work/scope";
import { formatIST } from "../../supabase/functions/_shared/work/sla";
export const sourceLabel = (key: string | null | undefined) => ORIGINS.find((s) => s.key === key)?.label ?? "Source not verified";
const DONE = ["resolved", "lost", "suppressed"];
export const waitingOn = (r: { state: string; owner_id: string | null; classification?: string }, owner: string) => DONE.includes(r.state) ? "Nobody — closed" : r.state === "waiting_customer" ? "Customer" : r.owner_id ? owner : r.classification === "claims" ? "Claims team to take" : "A manager to assign";
// A reply sent directly to the customer, outside the group, cannot be seen here: that is unknown, not a missed response.
export const humanReply = (r: { last_human_response_at: string | null; origin: string }) => r.last_human_response_at ? formatIST(r.last_human_response_at)
  : r.origin === "email" ? "No verified reply seen — coverage unknown" : "No verified reply seen — check the chat";
export const PRIORITY: Record<string, string> = { critical: "Critical", urgent: "Urgent", callback: "Call back", regular: "Regular", support: "Support", info: "Info" };
export const NEXT: Record<string, string> = { call: "Call", open_chat: "Reply in chat", reply_email: "Reply by email", review: "Review" };
export const ESCALATION = ["", "Owner alerted", "Escalated to supervisor", "Escalated to management"];
export type WorkRow = WorkCase & { last_human_response_at: string | null; due_at: string | null; overdue: boolean; bucket: "now" | "today" | "later" | "done" | "older"; is_escalated: boolean; sort_rank: number };
export const workRpc = async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await (supabase as any).rpc(name, args);
  if (error) throw new Error(({ already_taken: "Someone has already taken this claim.", owner_only: "Only the owner can do this.", owner_not_authorised: "That person is not on the claims team.", not_allowed: "You don’t have access to do this." } as Record<string, string>)[error.message] ?? (error.message || "Unable to load work"));
  return data as T;
};
export type WorkFilters = { search: string; bucket: string; scope: string; owner?: string | null; page: number };
export async function workList(f: WorkFilters, user: string) {
  let q = (supabase as any).from("work_queue").select("*", { count: "exact" }).is("merged_into", null);
  if (f.scope === "mine") q = q.eq("owner_id", user);
  if (f.scope === "unassigned") q = q.is("owner_id", null).neq("bucket", "done");
  if (f.scope === "overdue") q = q.eq("overdue", true);
  if (f.scope === "escalated") q = q.eq("is_escalated", true);
  if (["claims", "support", "issuance"].includes(f.scope)) q = q.eq("queue", f.scope);
  if (f.scope === "review") q = q.eq("classification", "private");
  if (f.owner) q = q.eq("owner_id", f.owner);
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
const SYNC_PROBLEM: Record<string, string> = { hello_permission_missing: "MSG91 read permission is missing", connection_unverified: "the connected mailbox is not the approved one", owner_unverified: "the owner account is not verified", not_connected: "not connected", whatsapp_report_refused: "MSG91 refused the message report", whatsapp_report_incomplete: "read, but some messages are missing from MSG91’s report. Check the chats in Hello", gmail_partial_read: "some messages could not be read yet" };
// Plain words for each feed after a sync. A feed that did not finish is never described as up to date.
export function syncLines(r: SyncResult): string[] {
  if (r.result === "off") return ["Sync is switched off. Nothing was read."];
  if (r.result !== "checked") return ["Another sync is already running."];
  return SOURCES.map((s) => { const x = r.sources?.[s.key];
    return `${s.label}: ` + (!x ? "off, not read" : x.ok ? `up to date, ${x.new} new` : x.error ? `needs attention, ${SYNC_PROBLEM[x.error] ?? "the last read failed"}` : `still catching up, ${x.new} new so far`); });
}
export const workOutcome = async (id: string, outcome: string, note: string, due: string | null, evidence_kind: string | null, evidence_ref: string | null) => { const r = await workRpc<any>("work_record_outcome", {
  _case: id, _outcome: outcome, _note: note || null, _due: due, _evidence_kind: evidence_kind, _evidence_ref: evidence_ref,
}); if (r?.restricted) throw new Error("Moved to the protected claims queue. No outcome was saved."); return r; };
export const workTake = (id: string) => workRpc<boolean>("work_take_claim", { _case: id });
export const ageOf = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`; };
export const workReassign = (id: string, owner: string) => workRpc<boolean>("work_reassign", { _case: id, _owner: owner });
export const workContact = (id: string) => workRpc<{ phone: string | null; email: string | null; hello_channel_id: number | null }>("work_contact", { _case: id });
