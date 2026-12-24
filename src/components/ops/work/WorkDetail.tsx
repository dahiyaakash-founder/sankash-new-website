import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Phone, ExternalLink, CheckCircle2, Clock } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { workDetail, workContact, workOutcome, workReassign, workRpc, type WorkRow } from "@/lib/work-service";
import { fetchTeamMembers } from "@/lib/leads-service";
import { useAuth } from "@/hooks/use-auth";
import { formatIST } from "../../../../supabase/functions/_shared/work/sla";

const outcomes = { connected: "Connected", no_answer: "No answer", call_later: "Call later", quote_shared: "Quote shared", pending: "Pending", resolved: "Resolved", lost: "Lost", escalate: "Escalate" };
const proofs = { purchase_confirmed: "Purchase confirmed", policy_delivered: "Policy delivered", claim_registered: "Claim registered with reference", refund_confirmed: "Refund confirmed", customer_confirmed: "Customer confirmed resolution" };
// Date/time entered in the sheet is an IST wall time, not the device timezone.
export const istInputToUTC = (s: string) => s ? new Date(s + ":00+05:30").toISOString() : null;
export default function WorkDetail({ row, close }: { row: WorkRow; close: () => void }) {
  const { role } = useAuth(), qc = useQueryClient();
  const [outcome, setOutcome] = useState("no_answer"), [note, setNote] = useState(""), [due, setDue] = useState("");
  const [proof, setProof] = useState("policy_delivered"), [proofRef, setProofRef] = useState("");
  const [owner, setOwner] = useState(""), [summary, setSummary] = useState(row.summary ?? ""), [tier, setTier] = useState(row.tier);
  const [contact, setContact] = useState<{ phone: string | null; email: string | null; hello_channel_id: number | null } | null>(null);
  const canReassign = ["super_admin", "admin", "team_supervisor"].includes(role ?? "");
  const closed = ["resolved", "lost", "suppressed"].includes(row.state);
  const q = useQuery({ queryKey: ["work", "detail", row.id], queryFn: () => workDetail(row.id) });
  const team = useQuery({ queryKey: ["work", "members"], queryFn: fetchTeamMembers, enabled: canReassign });
  const refresh = () => qc.invalidateQueries({ queryKey: ["work"] });
  const save = useMutation({ mutationFn: () => workOutcome(row.id, outcome, note, istInputToUTC(due), outcome === "resolved" ? proof : null, outcome === "resolved" ? proofRef : null), onSuccess: async () => { await refresh(); close(); } });
  const move = useMutation({ mutationFn: () => workReassign(row.id, owner), onSuccess: refresh });
  const correction = useMutation({ mutationFn: () => workRpc("work_correct", { _case: row.id, _summary: summary, _tier: tier, _reason: null }), onSuccess: refresh });
  const showContact = useMutation({ mutationFn: () => workContact(row.id), onSuccess: setContact });
  const needsDue = ["connected", "no_answer", "call_later", "quote_shared", "pending"].includes(outcome);
  const commit = useMutation({ mutationFn: (x: { id: string; state: string }) => workRpc("work_commitment_update", { _id: x.id, _state: x.state, _due: null }), onSuccess: refresh });
  const error = save.error ?? move.error ?? correction.error ?? showContact.error ?? commit.error;
  return <Sheet open onOpenChange={(o) => { if (!o) close(); }}><SheetContent side="bottom" className="max-h-[92dvh] overflow-y-auto rounded-t-2xl px-4 pb-6 pt-5 sm:max-w-2xl sm:mx-auto">
    <SheetHeader className="text-left pr-8"><SheetTitle className="font-heading text-xl">{row.display_name}</SheetTitle><SheetDescription>{row.reference} · {row.reason}</SheetDescription></SheetHeader>
    <div className="space-y-5 mt-5">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground"><span>Received {formatIST(row.received_at)}</span><span>{row.channels.join(" + ")}</span><span>{row.state.replace(/_/g, " ")}</span></div>
      {row.ambiguous && <p className="rounded-lg border p-3 text-sm">{row.ambiguity_note ?? "Unclear — confirm the customer's need before proceeding."}</p>}
      {row.coverage_gap && <p className="rounded-lg border p-3 text-sm">Critical arrival outside working hours: coverage is missing. No unstaffed response promise has been made.</p>}
      <div className="flex flex-wrap gap-2">{row.lead_id && <Button variant="outline" asChild className="min-h-11"><Link to={`/ops/leads/${row.lead_id}`}>Open lead</Link></Button>}
        {row.has_phone || row.has_email ? <Button variant="outline" className="min-h-11" onClick={() => showContact.mutate()} disabled={showContact.isPending}>Show authorised contact</Button> : null}
        {row.hello_channel_id && <Button asChild variant="outline" className="min-h-11"><a href="https://control.msg91.com/app/m/l/hello" target="_blank" rel="noopener noreferrer">Open chat<ExternalLink size={16}/></a></Button>}
      </div>
      {contact && <div className="rounded-lg bg-muted p-3 space-y-2 text-sm">{contact.phone && <a className="inline-flex gap-2 items-center min-h-11 text-primary font-semibold" href={`tel:+91${contact.phone.replace(/\D/g, "").slice(-10)}`}><Phone size={16}/>Call {contact.phone}</a>}{contact.email && <p>{contact.email}</p>}<p className="text-xs text-muted-foreground">Viewing a contact or clicking Call is not verified human contact. Record the outcome below.</p></div>}
      <div className="grid grid-cols-2 gap-3 text-sm"><div><span className="text-xs text-muted-foreground">First human response</span><p>{row.first_human_response_at ? formatIST(row.first_human_response_at) : "Not yet verified"}</p></div><div><span className="text-xs text-muted-foreground">Next action</span><p className={row.overdue ? "text-destructive font-medium" : ""}>{row.due_at ? formatIST(row.due_at) : "Not scheduled"}</p></div></div>
      {row.sales_suppressed && <p className="text-sm rounded-lg border p-3">Sales contact suppressed (STOP). Do not send sales follow-ups.</p>}
      {row.summary && <div className="rounded-lg bg-muted/60 p-3 text-sm"><span className="block text-xs font-semibold text-muted-foreground mb-1">Brief · {row.summary_source === "ai" ? "AI suggestion — review" : row.summary_source === "staff" ? "Staff correction" : "Rule-based fallback"}</span><p>{row.summary}</p></div>}
      <details className="rounded-lg border p-3"><summary className="cursor-pointer min-h-11 text-sm font-semibold flex items-center">Correct summary or urgency</summary><div className="space-y-3"><Label htmlFor="work-summary">Summary (no sensitive details)</Label><Textarea id="work-summary" value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={600}/><Select value={tier} onValueChange={(v) => setTier(v as typeof tier)}><SelectTrigger className="min-h-11" aria-label="Urgency"><SelectValue/></SelectTrigger><SelectContent>{["critical", "urgent", "callback", "regular", "support", "info"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select><Button variant="outline" className="min-h-11" disabled={correction.isPending} onClick={() => correction.mutate()}>Save correction</Button></div></details>
      {!closed && <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="rounded-xl border p-4 space-y-4">
        <h2 className="font-heading font-semibold">Record outcome</h2>
        <p className="text-xs text-muted-foreground">A quote is not a purchase. Issuance is not policy delivery. An acknowledgement is not resolution.</p>
        <div className="space-y-2"><Label>Outcome</Label><Select value={outcome} onValueChange={setOutcome}><SelectTrigger className="min-h-11" aria-label="Outcome"><SelectValue/></SelectTrigger><SelectContent>{Object.entries(outcomes).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-2"><Label htmlFor="work-note">Short note {outcome === "lost" || outcome === "escalate" ? "(required)" : "(optional)"}</Label><Textarea id="work-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} required={outcome === "lost" || outcome === "escalate"} placeholder="What happened? No private or medical details."/></div>
        {needsDue && <div className="space-y-2"><Label htmlFor="work-due">Next action — exact IST time</Label><Input id="work-due" type="datetime-local" value={due} required onChange={(e) => setDue(e.target.value)} className="min-h-11 w-full min-w-0"/><p className="text-xs text-muted-foreground">{outcome === "no_answer" ? "No answer keeps the case open and records an attempt, not a response." : "The case stays open with this next action."}</p></div>}
        {outcome === "resolved" && <div className="space-y-3"><Label>Resolution evidence</Label><Select value={proof} onValueChange={setProof}><SelectTrigger aria-label="Resolution evidence" className="min-h-11"><SelectValue/></SelectTrigger><SelectContent>{Object.entries(proofs).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select><Label htmlFor="work-proof">Verified reference (required)</Label><Input id="work-proof" value={proofRef} minLength={3} maxLength={120} onChange={(e) => setProofRef(e.target.value)} required placeholder="Reference that proves the outcome" className="min-h-11"/></div>}
        <Button type="submit" className="min-h-11 w-full" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save outcome"}</Button>
      </form>}
      {canReassign && <div className="space-y-3 border-t pt-4"><h2 className="font-semibold font-heading">Reassign within your team</h2><Select value={owner} onValueChange={setOwner}><SelectTrigger aria-label="New owner" className="min-h-11"><SelectValue placeholder="Choose active owner"/></SelectTrigger><SelectContent>{team.data?.filter((m) => m.status === "active").map((m) => <SelectItem key={m.user_id + m.role} value={m.user_id}>{m.full_name ?? "Team member"}</SelectItem>)}</SelectContent></Select><Button disabled={!owner || move.isPending} onClick={() => move.mutate()} variant="outline" className="min-h-11">Reassign</Button><p className="text-xs text-muted-foreground">The server checks your permissions and keeps the handover history.</p></div>}
      {!!q.data?.commitments.length && <section aria-label="Commitments" className="space-y-3 border-t pt-4"><h2 className="font-heading font-semibold">Promises</h2>{q.data.commitments.map((m: any) => <div key={m.id} className="rounded-lg border p-3 text-sm"><strong>{m.text}</strong><p className="text-xs text-muted-foreground">{formatIST(m.due_at)} · {m.state}</p>{["open", "missed"].includes(m.state) && <div className="flex flex-wrap gap-2 mt-2"><Button size="sm" variant="outline" className="min-h-11" onClick={() => commit.mutate({ id: m.id, state: "fulfilled" })}>Confirm kept</Button><Button size="sm" variant="ghost" className="min-h-11" onClick={() => commit.mutate({ id: m.id, state: "cancelled" })}>Cancel promise</Button></div>}</div>)}</section>}
      {error && <p role="alert" className="text-sm rounded-lg border p-3">{(error as Error).message}</p>}
      <details className="border-t pt-4"><summary className="min-h-11 flex items-center gap-2 font-semibold text-sm cursor-pointer"><Clock size={16}/>History</summary>{q.isError ? <p role="alert">Couldn’t load history.</p> : q.data?.events.map((e: any) => <div key={e.id} className="py-3 border-b text-sm"><p className="font-medium">{e.kind.replace(/_/g, " ")}{e.meta?.outcome ? ` · ${String(e.meta.outcome).replace(/_/g, " ")}` : ""}</p><p className="text-xs text-muted-foreground">{formatIST(e.occurred_at)} · {e.actor}{e.meta?.reply_after_minutes != null ? ` · Reply ${e.meta.reply_after_minutes} min after acceptance` : ""}</p>{e.snippet && <p className="text-xs mt-1">{e.snippet}</p>}</div>)}</details>
    </div>
  </SheetContent></Sheet>;
}
