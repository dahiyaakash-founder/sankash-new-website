import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { ALERT_LEVEL, workRpc, type AlertGroup, type WorkRow } from "@/lib/work-service";
import { formatIST } from "../../../../supabase/functions/_shared/work/sla";

// One card per reminder to act on. Case facts come only from the person's own queue, so a case they may not see stays a plain reminder without a link.
export default function WorkAlerts({ groups, failed, loading, open }: { groups: AlertGroup[]; failed: boolean; loading: boolean; open: (row: WorkRow) => void }) {
  const qc = useQueryClient(), ids = [...new Set(groups.flatMap((g) => g.case_id ? [g.case_id] : []))].sort();
  const cases = useQuery({ queryKey: ["work", "alert-cases", ids], enabled: ids.length > 0, queryFn: async () => {
    const { data, error } = await (supabase as any).from("work_queue").select("*").in("id", ids).is("merged_into", null);
    if (error) throw new Error("Cases unavailable"); return (data ?? []) as WorkRow[];
  } });
  const read = useMutation({ mutationFn: async (all: string[]) => {
    const done = await Promise.allSettled(all.map((id) => workRpc("work_alert_read", { _id: id })));
    if (done.some((r) => r.status === "rejected")) throw new Error("Couldn’t mark this reminder as read. Please try again.");
  }, onSettled: () => qc.invalidateQueries({ queryKey: ["work", "alerts"] }) });
  return <section aria-label="In-app alerts" className="space-y-3"><h2 className="font-heading font-semibold text-lg">In-app alerts</h2><p className="text-sm text-muted-foreground">Reminders stay here until you mark them read. Marking one read changes only your own list. Nothing is sent outside Ops.</p>
    {read.error && <p role="alert" className="text-sm">{read.error.message}</p>}
    {failed ? <p role="alert">Alerts unavailable.</p> : loading ? <p role="status">Loading alerts…</p> : !groups.length ? <div className="border rounded-xl p-8 text-center"><Bell className="mx-auto text-primary mb-3"/><p>No unread alerts.</p></div> : groups.map((g) => {
      const row = cases.data?.find((c) => c.id === g.case_id), first = g.kind === "first_response";
      const title = first && row?.classification === "claims" ? `Review claim · ${row.reason.replace(/^Claim — /, "")}` : g.body;
      return <article key={g.key} aria-label={title} className="rounded-lg border bg-card p-4 text-sm flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3"><div className="min-w-0"><p className="font-medium break-words">{title}</p>
        <p className="text-xs text-muted-foreground mt-1">{row && title !== g.body ? `${row.reference} · ` : ""}{first && ALERT_LEVEL[g.audience] ? ALERT_LEVEL[g.audience] : g.kind.replace(/_/g, " ")} · {g.ids.length > 1 ? "latest " : ""}{formatIST(g.created_at)}</p>
        {first && row && !row.owner_id && <p className="text-xs mt-1">Nobody has taken this yet.</p>}</div>
        <div className="flex flex-wrap gap-2 shrink-0">{row && <Button variant="outline" className="min-h-11" aria-label={`Open case ${row.reference}`} onClick={() => open(row)}>Open case</Button>}<Button variant="ghost" className="min-h-11" disabled={read.isPending} onClick={() => read.mutate(g.ids)}>Mark read</Button></div></article>; })}
  </section>;
}
