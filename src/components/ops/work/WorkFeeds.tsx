import WorkHours from "./WorkHours";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { workRpc, workSources } from "@/lib/work-service";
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
  const runs = useQuery({ queryKey: ["work", "sync"], enabled: admin, queryFn: async () => {
    const { data, error } = await supabase.from("work_sync_runs").select("*").order("started_at", { ascending: false }).limit(40);
    if (error) throw new Error("No sync history"); return data ?? [];
  } });
  const qc = useQueryClient(), owner = useQuery({ queryKey: ["work", "private-owner"], queryFn: () => workRpc<boolean>("work_is_private_owner") });
  // One bounded read-only check by the owner. While checks are switched off the server answers "off" before it looks at any connection.
  const check = useMutation({ mutationFn: async () => { const { data, error } = await supabase.functions.invoke("ops-work-sync", { body: {} }); if (error) throw new Error("The check could not run."); return data as { result: string; sources?: Record<string, { ok: boolean }> }; }, onSettled: () => qc.invalidateQueries({ queryKey: ["work"] }) });
  if (!admin) return <p role="alert" className="rounded-xl border p-5 text-sm">Source status is available to admins only.</p>;
  return <div className="space-y-4"><section aria-label="Source status" className="rounded-xl border bg-card p-4 space-y-4">
    <div className="flex justify-between gap-2"><h2 className="font-heading text-lg font-semibold">Source status</h2><ShieldCheck size={20} className="text-primary"/></div>
    <p className="text-sm text-muted-foreground">Two independent readers: WhatsApp and one company mailbox. Each shows its own state below. Email is sorted into Claims, Support or Issuance without AI. Clear claims go to the claims team as safe facts; unclear or sensitive requests start with the owner.</p>
    {q.isError ? <p role="alert">Source status unavailable — not assumed healthy.</p> : <ul className="divide-y">{SOURCES.map((f) => {
      const s = q.data?.find((x) => x.key === f.key), last = runs.data?.find((r) => r.source === f.key);
      return <li key={f.key} className="py-4 space-y-2 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><strong className="block">{f.label}</strong><span className="text-xs text-muted-foreground break-all">{f.shown}</span></div>
          <span className="rounded-full bg-muted px-3 py-1 text-xs">{q.isLoading ? "Checking…" : s ? state[feedHealth(s, new Date())] : "Status unknown"}</span></div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs [&_dt]:text-muted-foreground">
          <div><dt>Last successful sync</dt><dd>{s?.last_good_sync_at ? formatIST(s.last_good_sync_at) : "Never"}</dd></div>
          <div><dt>Gaps</dt><dd>{!s?.connected ? "Unknown — not connected" : s.gap_from ? `Since ${formatIST(s.gap_from)}` : s.last_good_sync_at ? "None found" : "Unknown"}</dd></div>
          <div><dt>Inbound coverage</dt><dd>{s?.connected ? inbound[s.inbound_coverage as keyof typeof inbound] ?? "Not verified" : "Not verified"}</dd></div>
          <div><dt>Reply coverage</dt><dd>{s?.connected ? reply[s.reply_coverage as keyof typeof reply] ?? "Unknown" : "Unknown"}</dd></div>
        </dl>
        <p className="text-xs text-muted-foreground">{last ? `Last check ${formatIST(last.started_at)} · ${last.ok ? `${last.seen ?? "?"} seen, ${last.new_events ?? "?"} new, ${last.duplicates ?? "?"} duplicates, ${last.excluded ?? "?"} left out, ${last.unexplained_missing ?? "?"} unexplained` : ["more_pages_pending", "older_mail_paused"].includes(last.note ?? "") ? "still catching up, counts are not complete" : `read failed (${last.note ?? "unknown"})`}` : "No checks have run. Counts are unknown, not zero."}</p>
      </li>; })}</ul>}
    {owner.data && <div className="flex flex-wrap items-center gap-3"><Button variant="outline" className="min-h-11" disabled={check.isPending} onClick={() => check.mutate()}>{check.isPending ? "Checking…" : "Run one check"}</Button><p role="status" className="text-xs text-muted-foreground">{check.isError ? (check.error as Error).message : check.data ? check.data.result === "off" ? "Checks are switched off. Nothing was read." : check.data.result === "checked" ? Object.values(check.data.sources ?? {}).every((x) => x.ok) ? "Check finished. See the result above." : "Check finished with a problem. See the source above." : "Another check is running." : "Read-only. Reads new messages once."}</p></div>}
    <div className="text-xs text-muted-foreground space-y-2 border-t pt-3">
      <p><strong className="text-foreground">WhatsApp:</strong> only inbox 8102 on +91 92893 06006. Any other number, channel or inbox, and any conversation whose number cannot be confirmed, is left out. Campaigns, notes and delivery ticks are never counted as a customer reply.</p>
      <p><strong className="text-foreground">Email:</strong> one fixed read-only company mailbox, including direct, sent, archived and older mail. The three groups are provenance, not category gates. Unrelated private mail leaves no stored content or individual identifiers. Only new work has automatic deadlines; older mail is recovered quietly. Replies outside the connected mailbox remain unknown.</p>
    </div>
  </section><WorkHours/></div>;
}
