import { supabase } from "@/integrations/supabase/client";
import type { WorkCase } from "../../supabase/functions/_shared/work/engine";
export type WorkRow = WorkCase & { due_at: string | null; overdue: boolean; bucket: "now" | "today" | "later" | "done"; sort_rank: number };
export const workRpc = async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await (supabase as any).rpc(name, args);
  if (error) throw new Error(error.message || "Unable to load work");
  return data as T;
};
export type WorkFilters = { search: string; bucket: string; scope: string; owner?: string | null; page: number };
export async function workList(f: WorkFilters, user: string) {
  let q = (supabase as any).from("work_queue").select("*", { count: "exact" }).is("merged_into", null);
  if (f.scope === "mine") q = q.eq("owner_id", user);
  if (f.scope === "unassigned") q = q.is("owner_id", null).neq("bucket", "done");
  if (f.scope === "overdue") q = q.eq("overdue", true);
  if (f.scope === "escalated") q = q.gt("escalation_level", 0).neq("bucket", "done");
  if (f.owner) q = q.eq("owner_id", f.owner);
  if (f.bucket !== "all") q = q.eq("bucket", f.bucket);
  const s = f.search.trim().replace(/[%_,().]/g, "").slice(0, 80);
  if (s) q = q.or(`display_name.ilike.%${s}%,reference.ilike.%${s}%,reason.ilike.%${s}%`);
  const { data, count, error } = await q.order("sort_rank").order("due_at", { nullsFirst: false }).order("received_at", { ascending: false }).order("id").range(f.page * 25, f.page * 25 + 24);
  if (error) throw new Error("Couldn’t load work. Please refresh.");
  return { rows: (data ?? []) as WorkRow[], count: count ?? 0 };
}
export async function workDetail(id: string) {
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
export const workOutcome = async (id: string, outcome: string, note: string, due: string | null, evidence_kind: string | null, evidence_ref: string | null) => { const r = await workRpc<any>("work_record_outcome", {
  _case: id, _outcome: outcome, _note: note || null, _due: due, _evidence_kind: evidence_kind, _evidence_ref: evidence_ref,
}); if (r?.restricted) throw new Error("Moved to the protected claims queue. No outcome was saved."); return r; };
export const workReassign = (id: string, owner: string) => workRpc<boolean>("work_reassign", { _case: id, _owner: owner });
export const workContact = (id: string) => workRpc<{ phone: string | null; email: string | null; hello_channel_id: number | null }>("work_contact", { _case: id });
