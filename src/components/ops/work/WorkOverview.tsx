import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { AGES, QUEUES, listLink, sourceLabel, workRpc, type Coverage, type OperationsOverview } from "@/lib/work-service";
import { formatIST } from "../../../../supabase/functions/_shared/work/sla";
import { ORIGINS } from "../../../../supabase/functions/_shared/work/scope";

type Row = { key: string; label: string; value: number; note?: string; to: string };
const Rows = ({ title, rows }: { title: string; rows: Row[] }) => <section aria-label={title} className="min-w-0">
  <h2 className="font-heading font-semibold text-base">{title}</h2>
  <ul className="mt-2 divide-y border-y">{rows.map((r) => <li key={r.key}><Link to={r.to} className="flex min-h-12 items-center justify-between gap-3 py-2 text-sm hover:text-primary">
    <span className="min-w-0"><span className="block break-words">{r.label}</span>{r.note && <span className="block text-xs text-muted-foreground">{r.note}</span>}</span>
    <span className="flex shrink-0 items-center gap-1 font-heading text-lg font-semibold tabular-nums">{r.value}<ChevronRight size={16} className="text-muted-foreground" aria-hidden="true"/></span></Link></li>)}</ul>
</section>;

const day = (iso: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(new Date(iso));
// What the totals can and cannot include. Never "complete" for WhatsApp: its report cannot prove that.
export function coverageLines(c: Record<string, Coverage> | null | undefined): string[] {
  const mail = c?.gmail_stream, chat = c?.whatsapp_8102, seen = (s: Coverage) => s.last_read ? `Last read ${formatIST(s.last_read)}.` : "Not read yet.";
  if (!mail || !chat) return ["How much has been read is unknown right now."];
  return [
    `WhatsApp: ${!chat.on ? "reading is switched off; " : chat.failed ? "the last read failed; " : ""}${chat.earlier === "done" ? "earlier days have been checked" : chat.earlier === "blocked" ? "earlier days could not be read, retrying" : chat.earlier === "waiting" || !chat.read_to ? "earlier days not read yet" : `earlier days still being added, checked up to ${day(chat.read_to)}`}${chat.first_found && chat.first_found > "2026-12-01" ? `; MSG91 gave nothing before ${day(chat.first_found + "T12:00:00+05:30")}` : ""}. Some messages may be missing${chat.missing ? " and some could not be matched to a chat" : ""}. ${seen(chat)}`,
    `Group email: ${!mail.on ? "reading is switched off; " : mail.failed ? "the last read failed; " : ""}${mail.earlier === "done" ? "read from 1 Dec" : mail.earlier === "waiting" || !mail.read_to ? "mail since 1 Dec not fully read yet" : `mail since 1 Dec still being added, read up to ${day(mail.read_to)}`}${mail.partial ? ", new mail still catching up" : ""}. ${seen(mail)}`,
  ];
}
export default function WorkOverview({ userId }: { userId?: string }) {
  const q = useQuery({ queryKey: ["work", "operations", userId], queryFn: () => workRpc<OperationsOverview>("work_operations_overview"), refetchInterval: 60000 });
  const cover = useQuery({ queryKey: ["work", "coverage", userId], queryFn: () => workRpc<Record<string, Coverage> | null>("work_coverage"), refetchInterval: 60000 });
  if (q.isError) return <p role="alert" className="rounded-xl border p-5">Counts are unavailable. Please refresh.</p>;
  if (!q.data) return <p role="status" className="rounded-xl border p-5">Loading counts…</p>;
  const d = q.data, part = (x?: { total: number; pending: number; completed: number }) => `${x?.pending ?? 0} pending · ${x?.completed ?? 0} completed`;
  const still = cover.isError || !cover.data || Object.values(cover.data).some((c) => c.earlier !== "done" || !c.on);
  return <div className="space-y-8">
    <section aria-label="Totals" className="space-y-3">
      <Link to={listLink({ status: "all" })} className="block rounded-xl border bg-card p-4 hover:border-primary/50"><span className="text-sm text-muted-foreground">Requests received from 1 Dec 2026</span><strong className="block font-heading text-4xl tabular-nums">{d.total}</strong>{still && <span className="text-xs text-muted-foreground">Still incomplete. See “What is included”.</span>}</Link>
      <div className="grid grid-cols-2 gap-3">{([["pending", "Pending"], ["completed", "Completed"]] as const).map(([k, label]) => <Link key={k} to={listLink({ status: k })} className="rounded-xl border bg-card p-4 hover:border-primary/50"><span className="text-sm text-muted-foreground">{label}</span><strong className="block font-heading text-3xl tabular-nums">{d[k]}</strong></Link>)}</div>
      {d.older_pending > 0 && <p className="text-sm text-muted-foreground">{d.older_pending} of the pending requests were added from past messages. They show only the status recorded here and may already have been answered in Hello or by email.</p>}
    </section>
    <div className="grid gap-8 md:grid-cols-2">
      <Rows title="Where they came from" rows={ORIGINS.map((o) => ({ key: o.key, label: sourceLabel(o.key), value: d.sources[o.key]?.total ?? 0, note: part(d.sources[o.key]), to: listLink({ status: "all", source: o.key }) }))}/>
      <Rows title="Status" rows={[["new", "New"], ["in_progress", "In progress"], ["waiting_customer", "Waiting for customer"], ["completed", "Completed"], ["lost", "Closed, not completed"]].map(([k, label]) => ({ key: k, label, value: d[k as "new"], to: listLink({ status: k }) }))}/>
      <Rows title="How long pending" rows={AGES.map((a) => ({ key: a.key, label: a.label, value: d.ages[a.key], to: listLink({ status: "pending", age: a.key }) }))}/>
      <Rows title="Who is handling pending" rows={[{ key: "none", label: "Unassigned", value: d.unassigned, to: listLink({ status: "pending", owner: "none" }) }, ...d.owners.map((o) => ({ key: o.owner_id, label: o.owner_id === userId ? "You" : o.name ?? "Team member", value: o.pending, to: listLink({ status: "pending", owner: o.owner_id }) }))]}/>
      <Rows title="Type of request" rows={QUEUES.filter((x) => x.key !== "general" || d.queues.general).map((x) => ({ key: x.key, label: x.label, value: d.queues[x.key]?.total ?? 0, note: part(d.queues[x.key]), to: listLink({ status: "all", queue: x.key }) }))}/>
      <section aria-label="What is included" className="min-w-0 space-y-2 text-sm"><h2 className="font-heading font-semibold text-base">What is included</h2>
        {coverageLines(cover.isError ? null : cover.data).map((l) => <p key={l}>{l}</p>)}
        <p className="text-muted-foreground">Only requests you can open are counted, each one once, even if it reached several groups. Staff replies on WhatsApp, and email replies not copied to a group, are not seen here.</p>
        {d.review > 0 && <Link to={listLink({ status: "pending", review: "1" })} className="inline-flex min-h-11 items-center text-primary underline underline-offset-4">{d.review} pending need checking: unclear or a possible duplicate</Link>}
        {d.opted_out > 0 && <p className="text-muted-foreground">{d.opted_out} where the customer asked us to stop are not counted.</p>}
      </section>
    </div>
  </div>;
}
