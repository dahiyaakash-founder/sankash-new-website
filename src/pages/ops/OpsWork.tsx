import { useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Clock, Phone, MessageSquare, Search, RefreshCw, Inbox, Bell, ChevronRight } from "lucide-react";
import OpsLayout from "@/components/ops/OpsLayout";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { workList, workRpc, workContact, workTake, groupAlerts, checkHello, ageOf, sourceLabel, waitingOn, humanReply, PRIORITY, NEXT, ESCALATION, type WorkRow } from "@/lib/work-service";
import { fetchTeamMembers } from "@/lib/leads-service";
import { supabase } from "@/integrations/supabase/client";
import WorkDetail from "@/components/ops/work/WorkDetail";
import WorkTeam from "@/components/ops/work/WorkTeam";
import WorkAlerts from "@/components/ops/work/WorkAlerts";
import WorkFeeds from "@/components/ops/work/WorkFeeds";
import { formatIST } from "../../../supabase/functions/_shared/work/sla";

const scopes = ["mine", "team", "unassigned", "overdue", "escalated", "claims", "support", "issuance", "review"];
export default function OpsWork() {
  const { user, role } = useAuth(), qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const manager = ["super_admin", "admin", "team_supervisor"].includes(role ?? "");
  const admin = ["super_admin", "admin"].includes(role ?? "");
  const scope = scopes.includes(params.get("scope") ?? "") ? params.get("scope")! : "mine";
  const bucket = ["now", "today", "later", "all", "done", "older"].includes(params.get("bucket") ?? "") ? params.get("bucket")! : "now";
  const panel = params.get("view") ?? "work", search = params.get("search") ?? "", page = Math.max(0, Number(params.get("page") ?? 0) || 0);
  const [selected, setSelected] = useState<WorkRow | null>(null);
  const [call, setCall] = useState<{ id: string; phone: string | null } | null>(null);
  const change = (key: string, value: string) => setParams((p) => { p.set(key, value); if (key !== "page") p.delete("page"); return p; });
  const q = useQuery({ queryKey: ["work", "list", scope, bucket, search, params.get("owner"), page, user?.id], queryFn: () => workList({ search, scope, bucket, owner: params.get("owner"), page }, user!.id), enabled: !!user, refetchInterval: 30000 });
  const privacy = useQuery({ queryKey: ["work", "private-owner"], queryFn: () => workRpc<boolean>("work_is_private_owner") });
  const stats = useQuery({ queryKey: ["work", "overview"], queryFn: () => workRpc<any>("work_overview"), refetchInterval: 30000 });
  const recovery = useQuery({ queryKey: ["work", "recovery"], queryFn: () => workRpc<any>("work_recovery"), enabled: panel === "recovery" });
  const alerts = useQuery({ queryKey: ["work", "alerts", user?.id], queryFn: async () => {
    const { data, error } = await supabase.from("work_alerts").select("*").is("read_at", null).order("created_at", { ascending: false }).limit(100);
    if (error) throw new Error("Alerts unavailable"); return data ?? [];
  }, enabled: !!user, refetchInterval: 30000 });
  const team = useQuery({ queryKey: ["work", "members"], queryFn: fetchTeamMembers, enabled: manager });
  const ownerName = (id: string | null) => !id ? "Unassigned" : id === user?.id ? "You" : team.data?.find((m) => m.user_id === id)?.full_name ?? "Team member";
  const contact = useMutation({ mutationFn: (id: string) => workContact(id), onSuccess: (k, id) => setCall({ id, phone: k.phone }) });
  const take = useMutation({ mutationFn: (id: string) => workTake(id), onSettled: () => qc.invalidateQueries({ queryKey: ["work"] }) });
  const reminders = groupAlerts(alerts.data ?? []);
  return <OpsLayout><div className="max-w-5xl mx-auto space-y-4">
    <header className="flex items-center justify-between gap-3"><div><p className="hidden sm:block text-xs text-muted-foreground mb-1">YOUR NEXT ACTION, NOT ANOTHER DASHBOARD</p><h1 className="font-heading font-semibold text-2xl sm:text-3xl">My work</h1><p className="text-sm text-muted-foreground mt-1">Urgent and overdue first. All times are IST.</p></div><Button variant="outline" className="min-h-11 px-3" aria-label="Refresh work" onClick={() => qc.invalidateQueries({ queryKey: ["work"] })}><RefreshCw size={18}/><span className="hidden sm:inline">Refresh</span></Button></header>
    <div className="sm:hidden"><Select value={panel} onValueChange={(v) => change("view",v)}><SelectTrigger aria-label="Work view" className="min-h-11 bg-card"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="work">Inbox</SelectItem><SelectItem value="recovery">Morning recovery</SelectItem>{admin && <SelectItem value="sources">Source status</SelectItem>}<SelectItem value="alerts">Alerts ({alerts.data ? reminders.length : "—"})</SelectItem>{manager && <SelectItem value="team">Team work</SelectItem>}</SelectContent></Select></div>
    <nav aria-label="Work views" className="hidden sm:flex flex-wrap gap-1 border-b pb-2">{[["work", "Inbox"], ["recovery", "Morning recovery"], ...(admin ? [["sources", "Source status"]] : []), ["alerts", `Alerts${reminders.length ? " (" + reminders.length + ")" : ""}`], ...(manager ? [["team", "Team work"]] : [])].map(([k, label]) => <Button key={k} variant={panel === k ? "secondary" : "ghost"} className="min-h-11" onClick={() => change("view", k)}>{label}</Button>)}</nav>
    {panel === "sources" ? <WorkFeeds/> : panel === "team" ? <WorkTeam/> : panel === "alerts" ? <WorkAlerts groups={reminders} failed={alerts.isError} loading={alerts.isLoading} open={setSelected}/>
    : panel === "recovery" ? <section aria-label="Morning recovery" className="space-y-3"><h2 className="font-heading text-lg font-semibold">Morning recovery</h2><p className="text-sm text-muted-foreground">Travel within 48h, missed follow-ups, quiet promises and unsold quotes. In-app suggestions only, never automatic outreach or historical reactivation. STOP and restricted cases excluded.</p>{recovery.isError ? <p role="alert">Recovery list unavailable.</p> : recovery.data?.items.length ? recovery.data.items.map((r: any) => <Link key={r.id + r.kind} to={`/ops/work?bucket=all&search=${encodeURIComponent(r.reference)}`} className="min-h-11 border rounded-lg p-4 flex justify-between gap-2 text-sm"><div><strong>{r.name}</strong><p className="text-muted-foreground">{r.kind.replace(/_/g, " ")} · {r.reason}</p></div><ChevronRight size={20}/></Link>) : <p className="rounded-xl border p-6">No supported recovery items in your accessible queue.</p>}<p className="rounded-lg bg-muted p-3 text-sm">{recovery.data?.unsupported_reason ?? "Past purchase, policy delivery and payment evidence feeds are not connected. Inactive one-time purchasers are unknown, not zero."}</p></section>
    : <>
      <nav aria-label="Work queues" className="flex flex-wrap gap-2">{[["claims","Claims"],["support","Support"],["issuance","Issuance"],["escalated","Escalations"],...(privacy.data ? [["review","Owner review"]] : [])].map(([k,label]) => <Button key={k} variant={scope === k ? "default" : "outline"} className="min-h-11" onClick={() => setParams(p => { p.set("scope", k); p.set("bucket", "all"); p.delete("page"); return p; })}>{label}</Button>)}</nav>
      <div className="relative"><Search size={18} className="absolute left-3 top-3.5 text-muted-foreground"/><Input aria-label="Search work" value={search} onChange={(e) => change("search", e.target.value)} placeholder="Search name, reason or reference" className="h-12 pl-10 bg-card"/></div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="When work is due">{(["now", "today", "later"] as const).map((b) => <Button key={b} onClick={() => change("bucket", b)} variant={bucket === b ? "default" : "outline"} className="min-h-11 gap-2 capitalize">{b}<span className={`rounded px-1.5 text-xs ${bucket === b ? "bg-primary-foreground/15" : "bg-muted"}`}>{stats.isError || !stats.data ? "—" : stats.data[b]}</span></Button>)}<Button onClick={() => change("bucket", "all")} variant={bucket === "all" ? "secondary" : "ghost"} className="min-h-11">All</Button><Button onClick={() => change("bucket", "older")} variant={bucket === "older" ? "secondary" : "ghost"} className="min-h-11">Older messages</Button></div>
      {manager && ["mine","team","unassigned","overdue","escalated"].includes(scope) && <div className="sm:hidden"><Select value={scope} onValueChange={(v) => change("scope",v)}><SelectTrigger aria-label="Work ownership" className="min-h-11 bg-card"><SelectValue/></SelectTrigger><SelectContent>{[["mine","Mine"],["team","Team"],["unassigned","Unassigned"],["overdue","Overdue"],["escalated","Escalated"]].map(([k,v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select></div>}
      {manager && <div className="hidden sm:flex flex-wrap gap-1" role="group" aria-label="Work ownership">{[["mine", "Mine"], ["team", "Team"], ["unassigned", "Unassigned"], ["overdue", "Overdue"], ["escalated", "Escalated"]].map(([v, label]) => <Button key={v} size="sm" variant={scope === v ? "secondary" : "ghost"} className="min-h-11" onClick={() => change("scope", v)}>{label}</Button>)}</div>}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">{stats.data ? <><span>{stats.data.new_unique_today} new cases today</span><span>Older messages not included</span><span>{stats.data.outstanding} outstanding</span>{stats.data.possible_duplicates > 0 && <span>{stats.data.possible_duplicates} possible duplicates — not counted as new</span>}</> : <span>Counts {stats.isError ? "unavailable" : "loading"}…</span>}<span>Scoped to your access</span></div>
      {params.get("owner") && <Button variant="ghost" className="min-h-11" onClick={() => setParams((p) => { p.delete("owner"); return p; })}>Clear owner filter</Button>}
      {q.isError ? <p role="alert" className="border rounded-xl p-5">{(q.error as Error).message}</p> : q.isLoading ? <p role="status" className="border rounded-xl p-5">Loading your work…</p> : !q.data?.rows.length ? <section className="rounded-xl border bg-card p-10 text-center"><Inbox size={28} className="text-primary mx-auto mb-3"/><h2 className="font-heading font-semibold">You’re clear here</h2><p className="text-sm text-muted-foreground mt-1">No work matches this view. Try Today, Later or All.</p></section> : <section aria-label="Work list" className="rounded-xl border bg-card divide-y">{q.data.rows.map((r) => <article key={r.id} className="p-4 flex gap-3 sm:gap-5 items-start">
        <div className={`mt-1 h-2 w-2 shrink-0 rounded-full ${r.overdue || ["critical", "urgent"].includes(r.tier) ? "bg-destructive" : "bg-primary/30"}`} aria-hidden="true"/>
        <div className="min-w-0 flex-1"><button className="text-left min-h-11 flex flex-col justify-center w-full" onClick={() => setSelected(r)}><span className="font-semibold text-base truncate w-full">{r.display_name}</span><span className="text-sm text-muted-foreground mt-0.5 break-words">{r.reason}</span></button>
          {checkHello(r) && <p className="mt-2 text-sm font-semibold text-primary">Check replies in Hello before you follow up</p>}
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs mt-2 text-muted-foreground"><span>{sourceLabel(r.source_key)}</span><span>{r.queue === "claims" ? "Claims" : r.queue === "issuance" ? "Issuance" : r.queue === "support" ? "Support" : "Review"}</span>{r.classification === "private" && <span>Owner only</span>}{r.historic && <span>Older message · no automatic timer</span>}<span>{PRIORITY[r.tier]}</span>{r.queue === "claims" && <><span>{r.reference}</span><span>{r.state.replace(/_/g, " ")}</span><span>Age {ageOf(r.received_at)}</span></>}<span className={r.overdue ? "text-destructive font-semibold" : ""}>{r.due_at ? `${r.overdue ? "Overdue · " : "Due "}${formatIST(r.due_at)}` : "No due time"}</span>{r.ambiguous && <span>Needs review</span>}{r.escalation_reason && <span>Escalation review</span>}{r.escalation_level > 0 && <span className="text-destructive">{r.classification === "claims" && r.escalation_level === 2 ? "Escalated to owner" : ESCALATION[r.escalation_level]}</span>}{r.sales_suppressed && <span>STOP · no sales follow-up</span>}</div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 text-xs mt-2 text-muted-foreground [&_dt]:inline [&_dd]:inline [&_dd]:text-foreground"><div><dt>Owner: </dt><dd>{ownerName(r.owner_id)}</dd></div><div><dt>Waiting on: </dt><dd>{waitingOn(r, ownerName(r.owner_id))}</dd></div><div><dt>Next: </dt><dd>{NEXT[r.next_action]}</dd></div><div><dt>Last human reply: </dt><dd>{humanReply(r)}</dd></div></dl>
          {r.classification === "claims" && !r.owner_id && r.bucket !== "done" && <Button className="min-h-11 mt-3" disabled={take.isPending} aria-label={"Take claim " + r.reference} onClick={() => take.mutate(r.id)}>Take this claim</Button>}
          {call?.id === r.id && call.phone && <div className="mt-2"><a className="inline-flex min-h-11 items-center text-primary font-semibold gap-2 text-sm" href={`tel:+91${call.phone.replace(/\D/g, "").slice(-10)}`}><Phone size={16}/>Call {call.phone}</a><p className="text-xs text-muted-foreground">Click is not a verified call. Record the outcome in details.</p></div>}
        </div>
        <Button variant="outline" aria-label={r.next_action === "call" && r.has_phone ? "Call " + r.display_name : r.next_action === "open_chat" ? "Open chat for " + r.display_name : "Open " + r.display_name} className="min-h-11 min-w-11 px-3 text-xs shrink-0 mt-1" onClick={() => { if (r.next_action === "call" && r.has_phone) contact.mutate(r.id); else setSelected(r); }}>{r.next_action === "call" && r.has_phone ? <><Phone size={14}/><span className="hidden sm:inline">Call</span></> : r.next_action === "open_chat" ? <><MessageSquare size={14}/><span className="hidden sm:inline">Open chat</span></> : <><ArrowRight size={14}/><span className="hidden sm:inline">Open</span></>}</Button>
      </article>)}</section>}
      {take.error && <p role="alert">{(take.error as Error).message}</p>}
      {contact.error && <p role="alert">Contact unavailable. Open the case to continue.</p>}
      <footer className="flex justify-between items-center gap-2 text-sm"><Button variant="outline" className="min-h-11" disabled={!page} onClick={() => change("page", String(page - 1))}>Previous</Button><span className="text-xs text-muted-foreground">{q.data?.count ?? "—"} matching · Page {page + 1}</span><Button variant="outline" className="min-h-11" disabled={!q.data || (page + 1) * 25 >= q.data.count} onClick={() => change("page", String(page + 1))}>Next</Button></footer>
    </>}
    <p className="text-xs text-muted-foreground border-t pt-3">WhatsApp inbox 8102 and one private company email stream. Email is sorted without AI. Claims show safe facts only; private requests stay with the owner.</p>
    {selected && <WorkDetail key={selected.id} row={selected} close={() => setSelected(null)}/>}
  </div></OpsLayout>;
}
