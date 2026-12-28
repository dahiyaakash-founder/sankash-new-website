import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowRight, Clock, Inbox } from "lucide-react";
import { workRpc } from "@/lib/work-service";
export default function WorkSummary() {
  const q = useQuery({ queryKey: ["work", "overview"], queryFn: () => workRpc<any>("work_overview"), refetchInterval: 30000 });
  return <section aria-label="Work overview" className="rounded-xl border bg-card p-4 space-y-3">
    <div className="flex items-center justify-between gap-2"><h2 className="font-heading text-lg font-semibold flex items-center gap-2"><Inbox size={18} className="text-primary"/>My work</h2><Link className="min-h-11 inline-flex items-center gap-1 text-primary text-sm font-medium" to="/ops/work?view=work">Open queue<ArrowRight size={16}/></Link></div>
    {q.isError ? <p className="text-sm text-muted-foreground">Work counts unavailable — <Link to="/ops/work" className="underline">open the queue</Link>.</p> : !q.data ? <p className="text-sm text-muted-foreground">Loading work counts…</p> : <>
      <div className="grid grid-cols-3 gap-2">{(["now", "today", "later"] as const).map((b) => <Link key={b} to={`/ops/work?bucket=${b}`} className="rounded-lg border p-3 min-h-11"><span className="text-xs capitalize text-muted-foreground">{b}</span><strong className="block text-2xl font-heading">{q.data[b]}</strong></Link>)}</div>
      <p className="text-xs text-muted-foreground"><Clock size={12} className="inline mr-1"/>{q.data.new_unique_today} new unique requests today · {q.data.outstanding} outstanding · {q.data.possible_duplicates} possible duplicates. Counts reflect your access.</p>
    </>}
  </section>;
}
