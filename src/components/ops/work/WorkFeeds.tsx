import WorkHours from "./WorkHours";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, Radio } from "lucide-react";
import { workRpc, workSources } from "@/lib/work-service";
import { feedHealth } from "../../../../supabase/functions/_shared/work/engine";
import { formatIST } from "../../../../supabase/functions/_shared/work/sla";
import { useAuth } from "@/hooks/use-auth";
const labels = { not_connected: "Not connected", off: "Off", never_synced: "Not synced", gap: "Gap needs review", stale: "Stale", ok: "Up to date" };
export default function WorkFeeds() {
  const { role } = useAuth();
  const manager = ["super_admin", "admin", "team_supervisor"].includes(role ?? "");
  const q = useQuery({ queryKey: ["work", "sources"], queryFn: workSources, refetchInterval: 30000 });
  const runs = useQuery({ queryKey: ["work", "sync"], queryFn: async () => {
    const { supabase } = await import("@/integrations/supabase/client");
    const { data, error } = await supabase.from("work_sync_runs").select("*").order("started_at", { ascending: false }).limit(5);
    if (error) throw new Error("No sync history"); return data;
  }, enabled: manager });
  return <div className="space-y-4"><WorkHours/><section aria-label="Source health" className="rounded-xl border bg-card p-4 space-y-4">
    <div className="flex justify-between gap-2"><h2 className="font-heading text-lg font-semibold">Sources & reconciliation</h2><ShieldCheck size={20} className="text-primary"/></div>
    <p className="text-sm text-muted-foreground">All readers and background workers are off. Target after authorised connection: 30–60 seconds. No messages or alerts leave Ops.</p>
    {q.isError ? <p role="alert">Source status unavailable — not assumed healthy.</p> : <div className="divide-y">{q.data?.map((s) => <div key={s.key} className="py-3 flex flex-wrap justify-between gap-2 text-sm"><div><strong>{s.address ?? s.label}</strong><p className="text-xs text-muted-foreground">{s.last_good_sync_at ? `Last good sync: ${formatIST(s.last_good_sync_at)}` : "Last good sync: unknown"}{s.gap_from ? ` · Gap from ${formatIST(s.gap_from)}` : ""}</p></div><span className="rounded-full bg-muted px-3 py-1 text-xs h-fit flex items-center gap-1"><Radio size={12}/>{labels[feedHealth(s, new Date())]}</span></div>)}</div>}
    {manager && <div className="text-xs text-muted-foreground space-y-2"><p>Independent checks compare source IDs and times with captured events. Missing or unreadable feeds are unknown, never zero.</p>{runs.data?.length ? runs.data.map((r) => <p key={r.id}>{r.source} · {formatIST(r.started_at)} · {r.ok ? `${r.seen ?? "?"} seen, ${r.new_events ?? "?"} new, ${r.duplicates ?? "?"} duplicates, ${r.excluded ?? "?"} excluded, ${r.unexplained_missing ?? "?"} missing, ${r.recovered ?? "?"} recovered` : `Read failed: ${r.note ?? "unknown"}`}</p>) : <p>No sync runs yet.</p>}</div>}
    <p className="text-xs text-muted-foreground">Gmail requires an approved read-only SanKash Ops – Email intake connection, verified delivery to each group address and authorised claims staff. A group address is not necessarily a login. MSG91 Hello 8102 needs its inbound format and mailbox access verified separately.</p>
  </section></div>;
}
