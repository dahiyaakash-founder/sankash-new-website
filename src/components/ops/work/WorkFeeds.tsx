import WorkHours from "./WorkHours";
import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { lastCheck, PARTIAL, PARTIAL_TEXT, syncLines, workRpc, workSources, type SyncResult } from "@/lib/work-service";
import { feedHealth } from "../../../../supabase/functions/_shared/work/engine";
import { SOURCES } from "../../../../supabase/functions/_shared/work/scope";
import { formatIST } from "../../../../supabase/functions/_shared/work/sla";
import { useAuth } from "@/hooks/use-auth";

const state = { not_connected: "Not connected", off: "Off", never_synced: "Not synced yet", gap: "Partial — gap needs review", stale: "Stale", ok: "Up to date" };
const inbound = { unverified: "Not verified", partial: "Partial", verified: "Verified" };
const reply = { unknown: "Unknown", partial: "Partial", verified: "Verified" };
// Admin only. Always the same two fixed readers, each with its own status. There is nothing to type here: no mailbox, number or password fields.
export default function WorkFeeds() {
  const { role } = useAuth();
  const admin = ["super_admin", "admin"].includes(role ?? "");
  const q = useQuery({ queryKey: ["work", "sources"], queryFn: workSources, refetchInterval: 30000, enabled: admin });
  const runs = useQuery({ queryKey: ["work", "sync"], refetchInterval: 30000, enabled: admin, queryFn: async () => {
    const { data, error } = await supabase.from("work_sync_runs").select("*").order("started_at", { ascending: false }).limit(40);
    if (error) throw new Error("No sync history"); return data ?? [];
  } });
  const qc = useQueryClient(), owner = useQuery({ queryKey: ["work", "private-owner"], queryFn: () => workRpc<boolean>("work_is_private_owner") });
  const on = useQuery({ queryKey: ["work", "switch"], enabled: !!owner.data, queryFn: async () => { const { data, error } = await supabase.from("work_settings").select("workers_enabled").eq("id", true).single(); if (error) throw new Error("Unknown"); return data.workers_enabled; } });
  const active = on.data === true && !!q.data?.some((s) => s.enabled && s.connected && s.activation_at);
  // One bounded read-only sync by the owner, with nothing to choose. The server checks the owner and the off switch again before it looks at any connection.
  const running = useRef(false);
  const sync = useMutation({ mutationFn: async () => { const { data, error } = await supabase.functions.invoke("ops-work-sync", { body: {} }); if (error) throw new Error("Sync could not run. Nothing is assumed to be up to date."); return data as SyncResult; },
    onSettled: () => { running.current = false; return qc.invalidateQueries({ queryKey: ["work"] }); } });
  const start = () => { if (running.current || !active) return; running.current = true; sync.mutate(); };
  if (!admin) return <p role="alert" className="rounded-xl border p-5 text-sm">Source status is available to admins only.</p>;
  return <div className="space-y-4"><section aria-label="Source status" className="rounded-xl border bg-card p-4 space-y-4">
    <div className="flex justify-between gap-2"><h2 className="font-heading text-lg font-semibold">Source status</h2><ShieldCheck size={20} className="text-primary"/></div>
    <p className="text-sm text-muted-foreground">Two independent readers: WhatsApp and one company mailbox. Each shows its own state below. Email is sorted into Claims, Support or Issuance without AI. Clear claims go to the claims team as safe facts; unclear or sensitive requests start with the owner.</p>
    {q.isError ? <p role="alert">Source status unavailable — not assumed healthy.</p> : <ul className="divide-y">{SOURCES.map((f) => {
      const s = q.data?.find((x) => x.key === f.key), last = runs.data?.find((r) => r.source === f.key);
      // A partial WhatsApp read is neither a failure nor full coverage. A stopped reader or a real gap still shows as that.
      const health = s && feedHealth(s, new Date()), partial = !!s && s.last_error === PARTIAL && feedHealth({ ...s, last_error: null }, new Date()) === "ok";
      return <li key={f.key} className="py-4 space-y-2 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><strong className="block">{f.label}</strong><span className="text-xs text-muted-foreground break-all">{f.shown}</span></div>
          <span className="rounded-full bg-muted px-3 py-1 text-xs">{q.isLoading ? "Checking…" : health ? partial ? "Partial sync" : s.last_error === PARTIAL ? state[feedHealth({ ...s, last_error: null }, new Date())] : state[health] : "Status unknown"}</span></div>
        {f.key === "whatsapp_8102" && s?.connected && s.reply_coverage !== "verified" && <p className="rounded-lg border border-primary/40 bg-primary/5 p-3"><strong>Check replies in Hello</strong> before you follow up. Staff replies on WhatsApp can’t be confirmed here.</p>}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs [&_dt]:text-muted-foreground">
          <div><dt>{s?.last_error === PARTIAL ? "Last partial sync" : "Last successful sync"}</dt><dd>{s?.last_good_sync_at ? formatIST(s.last_good_sync_at) : "Never"}</dd></div>
          <div><dt>Gaps</dt><dd>{!s?.connected ? "Unknown — not connected" : s.gap_from ? `Since ${formatIST(s.gap_from)}` : s.last_error === PARTIAL ? PARTIAL_TEXT : s.last_good_sync_at && !s.last_error && s.inbound_coverage === "verified" ? "None found" : "Unknown"}</dd></div>
          <div><dt>Inbound coverage</dt><dd>{s?.connected ? inbound[s.inbound_coverage as keyof typeof inbound] ?? "Not verified" : "Not verified"}</dd></div>
          <div><dt>Reply coverage</dt><dd>{s?.connected ? reply[s.reply_coverage as keyof typeof reply] ?? "Unknown" : "Unknown"}</dd></div>
        </dl>
        <p className="text-xs text-muted-foreground">{last ? `Last check ${formatIST(last.started_at)} · ${lastCheck(last)}` : "No checks have run. Counts are unknown, not zero."}</p>
      </li>; })}</ul>}
    {owner.data && <div className="space-y-2"><div className="flex flex-wrap items-center gap-3"><Button className="min-h-11" disabled={!active || sync.isPending} onClick={start}>{sync.isPending ? "Syncing…" : "Sync now"}</Button><p className="text-xs text-muted-foreground">{active ? "Read-only. Reads new messages once." : "Not switched on yet. Available after the operator activates a source."}</p></div>
      <div role="status" className="text-sm">{sync.isError ? sync.error.message : sync.data ? syncLines(sync.data).map((line) => <p key={line}>{line}</p>) : null}</div></div>}
    <div className="text-xs text-muted-foreground space-y-2 border-t pt-3">
      <p><strong className="text-foreground">WhatsApp:</strong> only inbox 8102 on +91 92893 06006. Any other number, channel or inbox, and any conversation whose number cannot be confirmed, is left out. Campaigns, notes and delivery ticks are never counted as a customer reply. While MSG91 does not allow chat history, customer messages come from its message report: staff replies are then unknown here, and coverage stays partial.</p>
      <p><strong className="text-foreground">Email:</strong> one fixed read-only company mailbox, including direct, sent, archived and older mail. The three groups are provenance, not category gates. Unrelated private mail leaves no stored content or individual identifiers. Only new work has automatic deadlines; older mail is recovered quietly. Replies outside the connected mailbox remain unknown.</p>
    </div>
  </section><WorkHours/></div>;
}
