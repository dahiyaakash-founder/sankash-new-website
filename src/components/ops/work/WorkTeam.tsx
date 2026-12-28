import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { workRpc } from "@/lib/work-service";
import { useAuth } from "@/hooks/use-auth";
export default function WorkTeam() {
  const { role } = useAuth();
  const can = ["super_admin", "admin", "team_supervisor"].includes(role ?? "");
  const q = useQuery({ queryKey: ["work", "team"], queryFn: () => workRpc<any>("work_team_summary"), enabled: can, refetchInterval: 30000 });
  if (!can) return null;
  const d = q.data;
  return <section aria-label="Team work" className="rounded-xl border bg-card p-4 space-y-4">
    <div className="flex flex-wrap justify-between gap-2"><h2 className="font-heading text-lg font-semibold">Team work</h2><Link to="/ops/work?scope=team&bucket=all" className="text-sm text-primary min-h-11 inline-flex items-center">All accessible work →</Link></div>
    {q.isError ? <p role="alert">Team counts unavailable.</p> : !d ? <p>Loading team work…</p> : <>
      <div className="grid grid-cols-3 gap-2">{["unassigned", "overdue", "escalated"].map((k) => <Link key={k} to={`/ops/work?scope=${k}&bucket=all`} className="rounded-lg border p-3 min-h-11"><span className="text-xs capitalize text-muted-foreground">{k}</span><strong className={`block text-2xl font-heading ${k === "overdue" && d[k] ? "text-destructive" : ""}`}>{d[k]}</strong></Link>)}</div>
      <p className="text-xs text-muted-foreground">Last 7 days · First human response: {d.first_response_sample ? `${d.first_response_minutes} min (${d.first_response_sample} cases)` : "not measured yet"} · Proven resolution: {d.resolution_sample ? `${d.resolution_minutes} min (${d.resolution_sample} cases)` : "not measured yet"}.</p>
      {d.coverage_gaps > 0 && <p className="text-sm">{d.coverage_gaps} critical arrivals outside staffed hours — missing coverage.</p>}
      <div className="divide-y">{d.owners?.map((o: any) => <Link key={o.owner_id} to={`/ops/work?scope=team&bucket=all&owner=${o.owner_id}`} className="flex items-center justify-between min-h-11 py-3 gap-2 text-sm"><strong>{o.name}</strong><span className="text-muted-foreground">{o.open} pending · {o.overdue} overdue</span></Link>)}</div>
      {d.restricted?.open > 0 && <p className="text-sm rounded-lg border p-3">Restricted queue: {d.restricted.open} open, {d.restricted.unowned} unowned. {d.restricted.authorised_staff ? "Only the owner and authorised claims staff can open them." : "Owner-only triage; no additional claims staff authorised."}</p>}
    </>}
  </section>;
}
