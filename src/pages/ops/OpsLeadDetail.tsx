import WebsiteHelloStatus from "@/components/ops/WebsiteHelloStatus";
import "@/components/journey/controls.css";
import { useEffect, useState, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import OpsLayout from "@/components/ops/OpsLayout";
import {
  fetchLead, updateLead, fetchLeadNotes, addLeadNote,
  fetchTeamMembers,
  type LeadRow, type LeadStatus, type LeadNote, type LeadPriority, type TeamMember,
} from "@/lib/leads-service";
import { fetchLeadAttachments, attachmentRef, signStaffDocument, storedQuotePath, type LeadAttachment, type StaffDocument } from "@/lib/attachments-service";
import ItineraryAnalysisDrawer from "@/components/ops/ItineraryAnalysisDrawer";
import LeadTripIntelligencePanel from "@/components/ops/LeadTripIntelligencePanel";
import { fetchLeadActivity, logActivity, type LeadActivityEntry } from "@/lib/activity-service";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Loader2, ArrowLeft, ExternalLink, FileText, Clock, MessageSquare, History, Send,
  Phone, Mail, MessageCircle, Copy, ChevronDown, ChevronUp, Download, Paperclip,
  Image, File as FileIcon,
} from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";

const STATUS_OPTIONS: { value: LeadStatus; label: string }[] = [
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "qualified", label: "Qualified" },
  { value: "waiting_for_customer", label: "Waiting for customer" },
  { value: "demo_scheduled", label: "Demo scheduled" },
  { value: "sandbox_issued", label: "Sandbox issued" },
  { value: "production_review", label: "Production review" },
  { value: "converted", label: "Converted" },
  { value: "closed_lost", label: "Closed lost" },
];

const OUTCOME_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "won", label: "Won" },
  { value: "lost", label: "Lost" },
];

const PRIORITY_OPTIONS: { value: LeadPriority; label: string }[] = [
  { value: "urgent", label: "Urgent" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

const statusColors: Record<string, string> = {
  new: "bg-blue-100 text-blue-800",
  contacted: "bg-yellow-100 text-yellow-800",
  qualified: "bg-green-100 text-green-800",
  waiting_for_customer: "bg-orange-100 text-orange-800",
  demo_scheduled: "bg-purple-100 text-purple-800",
  sandbox_issued: "bg-violet-100 text-violet-800",
  production_review: "bg-indigo-100 text-indigo-800",
  converted: "bg-emerald-100 text-emerald-800",
  closed_lost: "bg-red-100 text-red-800",
};

const copyToClipboard = (text: string, label: string) => {
  navigator.clipboard.writeText(text);
  toast.success(`${label} copied`);
};

const activityTypeLabels: Record<string, string> = {
  lead_created: "Lead created",
  file_uploaded: "File uploaded",
  resubmission: "Resubmission merged",
  itinerary_analyzed: "Itinerary analyzed",
  trip_brain_refreshed: "Trip intelligence refreshed",
  traveler_contact_captured: "Traveler contact captured",
  status_changed: "Status changed",
  priority_changed: "Priority changed",
  owner_changed: "Lead reassigned",
  follow_up_changed: "Follow-up changed",
  outcome_changed: "Outcome changed",
  note_added: "Note added",
  lead_closed: "Lead closed",
};

const getFileIcon = (mimeType: string | null) => {
  if (mimeType?.startsWith("image/")) return Image;
  if (mimeType?.includes("pdf")) return FileText;
  return FileIcon;
};

const getCategoryBadge = (category: string) => {
  const styles: Record<string, string> = {
    itinerary: "bg-blue-100 text-blue-700",
    quote: "bg-emerald-100 text-emerald-700",
    screenshot: "bg-purple-100 text-purple-700",
    document: "bg-amber-100 text-amber-700",
    unknown: "bg-muted text-muted-foreground",
  };
  return styles[category] ?? styles.unknown;
};

function DocumentActions({ doc, fileName, compact = false }: {
  doc: StaffDocument; fileName: string; compact?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  async function openDocument(download: boolean) {
    if (busy) return;
    setBusy(true);
    // Reserve the tab during the click so a slow signature cannot trip a popup blocker.
    const tab = !download ? window.open("about:blank", "_blank") : null;
    if (tab) tab.opener = null;
    try {
      const url = await signStaffDocument(doc, download ? fileName : undefined);
      if (tab && !tab.closed) {
        tab.location.replace(url);
      } else {
        const link = document.createElement("a");
        link.href = url;
        link.rel = "noopener noreferrer";
        if (download) link.download = fileName;
        else link.target = "_blank";
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
    } catch {
      tab?.close();
      toast.error("Couldn’t open this file. Check your lead access or try again.");
    } finally {
      setBusy(false);
    }
  }
  return <>
    <Button type="button" variant={compact ? "link" : "outline"} size="sm"
      disabled={busy} className="gap-1 text-xs h-7" onClick={() => openDocument(false)}>
      {!compact && <ExternalLink size={11} />} Open
    </Button>
    {!compact && <Button type="button" variant="outline" size="sm" aria-label={"Download " + fileName}
      disabled={busy} className="text-xs h-7" onClick={() => openDocument(true)}>
      <Download size={11} />
    </Button>}
  </>;
}

const OpsLeadDetail = () => {
  const { id } = useParams<{ id: string }>();
  const { user, role } = useAuth();
  const [lead, setLead] = useState<LeadRow | null>(null);
  const [legacyChatId, setLegacyChatId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string>("");
  const [outcome, setOutcome] = useState<string>("");
  const [priority, setPriority] = useState<string>("medium");
  const [owner, setOwner] = useState<string>("__unassigned__");
  const [notes, setNotes] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [metadataExpanded, setMetadataExpanded] = useState(false);

  const [leadNotes, setLeadNotes] = useState<LeadNote[]>([]);
  const [activity, setActivity] = useState<LeadActivityEntry[]>([]);
  const [attachments, setAttachments] = useState<LeadAttachment[]>([]);
  const [newNote, setNewNote] = useState("");
  const [addingNote, setAddingNote] = useState(false);
  const [activeTab, setActiveTab] = useState<"notes" | "activity" | "files">("notes");

  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [teamNameMap, setTeamNameMap] = useState<Record<string, string>>({});

  const loadLead = useCallback(async () => {
    if (!id) return;
    try {
      const l = await fetchLead(id);
      setLead(l);
      setStatus(l.status);
      setOutcome(l.outcome);
      setPriority(l.priority ?? "medium");
      setOwner(l.assigned_to ?? "__unassigned__");
      setNotes(l.notes ?? "");
      setFollowUp(l.next_follow_up_at ? l.next_follow_up_at.split("T")[0] : "");
    } catch { /* handle */ }
    setLoading(false);
  }, [id]);

  const loadDetails = useCallback(async () => {
    if (!id) return;
    try {
      const [n, a, att] = await Promise.all([
        fetchLeadNotes(id),
        fetchLeadActivity(id),
        fetchLeadAttachments(id),
      ]);
      setLeadNotes(n);
      setActivity(a);
      setAttachments(att);
    } catch { /* */ }
  }, [id]);

  const loadTeam = useCallback(async () => {
    try {
      const members = await fetchTeamMembers();
      setTeamMembers(members);
      const nameMap: Record<string, string> = {};
      members.forEach(m => {
        nameMap[m.user_id] = m.full_name ?? m.email ?? m.user_id.slice(0, 8) + "…";
      });
      if (user) {
        nameMap[user.id] = user.email ?? "You";
      }
      setTeamNameMap(nameMap);
    } catch { /* */ }
  }, [user]);

  useEffect(() => { loadLead(); loadDetails(); loadTeam(); }, [loadLead, loadDetails, loadTeam]);

  const getOwnerLabel = (userId: string) => teamNameMap[userId] ?? userId.slice(0, 8) + "…";

  const handleSave = async () => {
    if (!id || !lead || !user) return;
    setSaving(true);
    try {
      // Log changes as activity
      if (status !== lead.status) {
        await logActivity(id, "status_changed", `Status: ${lead.status} → ${status}`, { oldValue: lead.status, newValue: status, performedBy: user.id });
      }
      if (priority !== (lead.priority ?? "medium")) {
        await logActivity(id, "priority_changed", `Priority: ${lead.priority ?? "medium"} → ${priority}`, { oldValue: lead.priority ?? "medium", newValue: priority, performedBy: user.id });
      }
      if (outcome !== lead.outcome) {
        await logActivity(id, "outcome_changed", `Outcome: ${lead.outcome} → ${outcome}`, { oldValue: lead.outcome, newValue: outcome, performedBy: user.id });
      }
      const newOwner = owner === "__unassigned__" ? null : owner;
      if (newOwner !== lead.assigned_to) {
        const oldLabel = lead.assigned_to ? getOwnerLabel(lead.assigned_to) : "Unassigned";
        const newLabel = newOwner ? getOwnerLabel(newOwner) : "Unassigned";
        await logActivity(id, "owner_changed", `Owner: ${oldLabel} → ${newLabel}`, { oldValue: oldLabel, newValue: newLabel, performedBy: user.id });
      }
      const newFollowUp = followUp ? new Date(followUp).toISOString() : null;
      if ((newFollowUp ?? "") !== (lead.next_follow_up_at ?? "")) {
        const oldFU = lead.next_follow_up_at ? format(new Date(lead.next_follow_up_at), "dd MMM yyyy") : "none";
        const newFU = newFollowUp ? format(new Date(newFollowUp), "dd MMM yyyy") : "none";
        await logActivity(id, "follow_up_changed", `Follow-up: ${oldFU} → ${newFU}`, { oldValue: oldFU, newValue: newFU, performedBy: user.id });
      }

      const updates: any = {
        status: status as LeadStatus,
        outcome: outcome as "open" | "won" | "lost",
        priority,
        notes,
        assigned_to: owner === "__unassigned__" ? null : owner,
        next_follow_up_at: followUp ? new Date(followUp).toISOString() : null,
      };

      if (status === "converted" || outcome === "won" || status === "closed_lost" || outcome === "lost") {
        updates.closed_at = new Date().toISOString();
        await logActivity(id, "lead_closed", `Lead closed as ${outcome}`, { performedBy: user.id });
      }
      if (status === "contacted" && lead.status === "new") {
        updates.last_contacted_at = new Date().toISOString();
      }

      const updated = await updateLead(id, updates);
      setLead(updated as LeadRow);
      toast.success("Lead updated");
      loadDetails();
    } catch (e: any) {
      toast.error(e.message ?? "Failed to update");
    }
    setSaving(false);
  };

  const handleAddNote = async () => {
    if (!id || !user || !newNote.trim()) return;
    setAddingNote(true);
    try {
      await addLeadNote(id, newNote.trim(), user.id);
      await logActivity(id, "note_added", `Note: ${newNote.trim().slice(0, 80)}`, { performedBy: user.id });
      setNewNote("");
      await loadDetails();
      toast.success("Note added");
    } catch (e: any) {
      toast.error(e.message ?? "Failed to add note");
    }
    setAddingNote(false);
  };

  if (loading) return <OpsLayout><div className="flex items-center justify-center py-20"><Loader2 className="animate-spin text-primary" size={28} /></div></OpsLayout>;
  if (!lead) return <OpsLayout><div className="py-20 text-center text-muted-foreground">Lead not found</div></OpsLayout>;

  const meta = lead.metadata_json && typeof lead.metadata_json === "object" && Object.keys(lead.metadata_json as object).length > 0
    ? lead.metadata_json as Record<string, any>
    : null;

  const answers = meta?.traveler_intent_session?.review_answers;
  const reviewFields = [
    ["travel_month","When"], ["traveller_mix","Travellers"], ["flights_booked","Flights"],
    ["budget_vs_resort","Budget or resort"], ["priority_focus","Priority"], ["destination_fixed","Destination"],
  ].filter(([key])=>typeof answers?.[key]==="string" && answers[key].length<=64);
  const sourceType = lead.lead_source_type;

  return (
    <OpsLayout>
      <div className="space-y-6 max-w-5xl">
        {/* Header */}
        <div className="flex items-center gap-3 flex-wrap">
          <Link to="/ops/leads">
            <Button variant="ghost" size="sm" className="gap-1.5 text-xs"><ArrowLeft size={14} /> Back</Button>
          </Link>
          <h1 className="text-lg font-heading font-bold">{lead.full_name}</h1>
          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${statusColors[lead.status] ?? "bg-muted text-muted-foreground"}`}>
            {lead.status.replace(/_/g, " ")}
          </span>
          {attachments.length > 0 && (
            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-primary/10 text-primary flex items-center gap-1">
              <Paperclip size={10} /> {attachments.length} file{attachments.length > 1 ? "s" : ""}
            </span>
          )}
        </div>

        {/* Quick actions */}
        <div className="flex flex-wrap gap-2">
          {lead.mobile_number && (
            <>
              <a href={`tel:${lead.mobile_number}`}>
                <Button variant="outline" size="sm" className="gap-1.5 text-xs"><Phone size={13} /> Call</Button>
              </a>
              {legacyChatId === lead.id && !meta?.website_whatsapp && <a href={`https://wa.me/${lead.mobile_number.replace(/[^0-9]/g, "")}`} target="_blank" rel="noopener noreferrer">
                <Button variant="outline" size="sm" className="gap-1.5 text-xs"><MessageCircle size={13} /> WhatsApp</Button>
              </a>}
              <Button variant="ghost" size="sm" className="gap-1.5 text-xs" onClick={() => copyToClipboard(lead.mobile_number!, "Phone")}>
                <Copy size={13} /> Copy phone
              </Button>
            </>
          )}
          {lead.email && (
            <>
              <a href={`mailto:${lead.email}`}>
                <Button variant="outline" size="sm" className="gap-1.5 text-xs"><Mail size={13} /> Email</Button>
              </a>
              <Button variant="ghost" size="sm" className="gap-1.5 text-xs" onClick={() => copyToClipboard(lead.email!, "Email")}>
                <Copy size={13} /> Copy email
              </Button>
            </>
          )}
        </div>

        <WebsiteHelloStatus key={lead.id} leadId={lead.id} onLegacy={setLegacyChatId} />

        <div className="grid lg:grid-cols-3 gap-6">
          {/* Left column */}
          <div className="lg:col-span-2 space-y-4">
            {/* A. Contact */}
            <div className="border rounded-xl bg-card p-5 space-y-3">
              <h2 className="text-sm font-heading font-semibold">Contact</h2>
              <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2">
                {[
                  { label: "Full name", value: lead.full_name },
                  { label: "Mobile", value: lead.mobile_number },
                  { label: "Email", value: lead.email },
                  { label: "Company", value: lead.company_name },
                  { label: "City", value: lead.city },
                  { label: "Website", value: lead.website_url },
                ].map((r) => (
                  <div key={r.label} className="flex justify-between py-1 border-b border-border/50">
                    <span className="text-xs text-muted-foreground">{r.label}</span>
                    <span className="text-xs font-medium text-right">{r.value ?? "—"}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* B. Lead context */}
            <div className="border rounded-xl bg-card p-5 space-y-3">
              <h2 className="text-sm font-heading font-semibold">Lead context</h2>
              <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2">
                {[
                  { label: "Source type", value: lead.lead_source_type?.replace(/_/g, " ") },
                  { label: "Source page", value: lead.lead_source_page },
                  { label: "Audience", value: lead.audience_type },
                  { label: "Owner", value: lead.assigned_to ? getOwnerLabel(lead.assigned_to) : "Unassigned" },
                  { label: "Created", value: format(new Date(lead.created_at), "dd MMM yyyy, HH:mm") },
                  { label: "Updated", value: format(new Date(lead.updated_at), "dd MMM yyyy, HH:mm") },
                  { label: "Last contacted", value: lead.last_contacted_at ? format(new Date(lead.last_contacted_at), "dd MMM yyyy") : null },
                  { label: "Closed at", value: lead.closed_at ? format(new Date(lead.closed_at), "dd MMM yyyy") : null },
                  { label: "Destination", value: lead.destination_type },
                  { label: "Trip type", value: lead.detected_trip_type },
                  { label: "Quote amount", value: lead.quote_amount ? `₹${Number(lead.quote_amount).toLocaleString()}` : null },
                  { label: "Validation", value: lead.quote_validation_status },
                  { label: "EMI eligible", value: lead.emi_flag ? "Yes" : null },
                  { label: "Insurance fit", value: lead.insurance_flag ? "Yes" : null },
                  { label: "PG eligible", value: lead.pg_flag ? "Yes" : null },
                ].filter(r => r.value).map((r) => (
                  <div key={r.label} className="flex justify-between py-1 border-b border-border/50">
                    <span className="text-xs text-muted-foreground">{r.label}</span>
                    <span className="text-xs font-medium text-right capitalize">{r.value ?? "—"}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* B2. Unified trip brain + ops copilot */}
            <LeadTripIntelligencePanel leadId={id!} />

            {/* C. Uploaded files */}
            {(attachments.length > 0 || lead.quote_file_url) && (
              <div className="border rounded-xl bg-card p-5 space-y-3">
                <h2 className="text-sm font-heading font-semibold flex items-center gap-2">
                  <Paperclip size={14} className="text-primary" /> Uploaded files
                </h2>
                <div className="space-y-2">
                  {attachments.map((att) => {
                    const Icon = getFileIcon(att.mime_type);
                    return (
                      <div key={att.id} className="flex items-center gap-3 p-3 rounded-lg bg-muted/50 border border-border/50">
                        <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center shrink-0">
                          <Icon size={16} className="text-primary" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium truncate">{att.file_name}</p>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${getCategoryBadge(att.category)}`}>
                              {att.category}
                            </span>
                            <span className="text-[10px] text-muted-foreground">
                              {att.file_size ? `${(att.file_size / 1024).toFixed(0)} KB` : ""} · {format(new Date(att.uploaded_at), "dd MMM yyyy, HH:mm")}
                            </span>
                          </div>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          {["itinerary", "quote", "document", "screenshot"].includes(att.category) && (
                            <ItineraryAnalysisDrawer
                              leadId={id!}
                              attachmentId={att.id}
                              fileUrl={attachmentRef(att.id)}
                              fileName={att.file_name}
                              audienceType={lead?.audience_type ?? undefined}
                            />
                          )}
                          <DocumentActions doc={{ leadId: att.lead_id, storagePath: att.storage_path }} fileName={att.file_name} />
                        </div>
                      </div>
                    );
                  })}
                  {/* Legacy quote file fallback */}
                  {attachments.length === 0 && lead.quote_file_url && !storedQuotePath(lead.quote_file_url) && (
                    <p className="text-sm text-muted-foreground">This older quote has no verified file. Request a copy if needed.</p>
                  )}
                  {attachments.length === 0 && lead.quote_file_url && storedQuotePath(lead.quote_file_url) && (
                    <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50 border border-border/50">
                      <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center shrink-0">
                        <FileText size={16} className="text-primary" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium truncate">{lead.quote_file_name ?? "Attachment"}</p>
                        <span className="text-[10px] text-muted-foreground capitalize">
                          Source: {lead.lead_source_type?.replace(/_/g, " ") ?? "Unknown"}
                        </span>
                      </div>
                      <div className="flex gap-1.5 shrink-0">
                          <ItineraryAnalysisDrawer
                            leadId={id!}
                            fileUrl={lead.quote_file_url!}
                            fileName={lead.quote_file_name ?? "attachment"}
                            audienceType={lead.audience_type ?? undefined}
                          />
                          <DocumentActions doc={{ quoteRef: lead.quote_file_url }} fileName={lead.quote_file_name ?? "attachment"} />
                        </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* D. Message / source-specific details */}
            {meta?.public_entry_path === "build_my_trip" &&
              meta?.traveler_intent_session?.requested_action === "trip_pricing_callback" && lead.mobile_number && (
                <div className="rounded-lg bg-accent p-3 text-sm font-semibold">
                  Call requested · Check prices for this saved trip
                </div>
              )}
            {reviewFields.length > 0 && (
              <div className="rounded-lg bg-accent/40 p-3 space-y-1">
                <h3 className="font-medium text-sm">Traveller’s review answers</h3>
                {reviewFields.map(([key,label])=><p key={key} className="text-xs break-words">{label} · {answers[key]}</p>)}
              </div>
            )}
            {lead.message && (
              <div className="border rounded-xl bg-card p-5 space-y-2">
                <h2 className="text-sm font-heading font-semibold">Message</h2>
                <p className="text-sm text-muted-foreground whitespace-pre-wrap">{lead.message}</p>
              </div>
            )}

            {/* Metadata (collapsible) */}
            {meta && (
              <div className="border rounded-xl bg-card p-5 space-y-2">
                <button onClick={() => setMetadataExpanded(!metadataExpanded)} className="flex items-center gap-2 w-full text-left">
                  <h2 className="text-sm font-heading font-semibold flex-1">Parsed metadata</h2>
                  {metadataExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
                {!metadataExpanded && (
                  <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1">
                    {Object.entries(meta).slice(0, 6).map(([k, v]) => (
                      <div key={k} className="flex justify-between py-0.5">
                        <span className="text-[10px] text-muted-foreground capitalize">{k.replace(/_/g, " ")}</span>
                        <span className="text-[10px] font-medium text-right truncate max-w-[140px]">{String(v)}</span>
                      </div>
                    ))}
                    {Object.keys(meta).length > 6 && <p className="text-[10px] text-muted-foreground">+{Object.keys(meta).length - 6} more</p>}
                  </div>
                )}
                {metadataExpanded && (
                  <pre className="text-xs text-muted-foreground bg-muted rounded-lg p-3 overflow-auto max-h-60">
                    {JSON.stringify(meta, null, 2)}
                  </pre>
                )}
              </div>
            )}

            {/* E. Notes, Activity, Files tabs */}
            <div className="border rounded-xl bg-card overflow-hidden">
              <div className="flex border-b">
                {([
                  { key: "notes" as const, icon: MessageSquare, label: `Notes (${leadNotes.length})` },
                  { key: "activity" as const, icon: History, label: `Activity (${activity.length})` },
                  { key: "files" as const, icon: Paperclip, label: `Files (${attachments.length})` },
                ]).map(tab => (
                  <button
                    key={tab.key}
                    onClick={() => setActiveTab(tab.key)}
                    className={`flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium transition-colors ${activeTab === tab.key ? "text-primary border-b-2 border-primary" : "text-muted-foreground hover:text-foreground"}`}
                  >
                    <tab.icon size={13} /> {tab.label}
                  </button>
                ))}
              </div>
              <div className="p-4">
                {activeTab === "notes" && (
                  <div className="space-y-3">
                    <div className="flex gap-2">
                      <Textarea value={newNote} onChange={(e) => setNewNote(e.target.value)} placeholder="Add an internal note…" rows={2} className="text-sm flex-1 min-h-[60px]" />
                      <Button size="sm" aria-label="Add note" onClick={handleAddNote} disabled={addingNote || !newNote.trim()} className={addingNote ? "self-end gap-1 sk-busy" : "self-end gap-1 sk-press"}>
                        {addingNote ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                      </Button>
                    </div>
                    {leadNotes.length === 0 && <p className="text-xs text-muted-foreground py-2">No notes yet</p>}
                    {leadNotes.map((note) => (
                      <div key={note.id} className="bg-muted/50 rounded-lg p-3 space-y-1">
                        <p className="text-sm whitespace-pre-wrap">{note.note_text}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {teamNameMap[note.created_by] ?? note.created_by.slice(0, 8) + "…"} · {format(new Date(note.created_at), "dd MMM yyyy, HH:mm")}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
                {activeTab === "activity" && (
                  <div className="space-y-2">
                    {activity.length === 0 && <p className="text-xs text-muted-foreground py-2">No activity recorded</p>}
                    {activity.map((entry) => (
                      <div key={entry.id} className="flex items-start gap-3 py-2 border-b border-border/50 last:border-0">
                        <Clock size={12} className="text-muted-foreground shrink-0 mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <p className="text-xs">
                            <span className="font-semibold">{activityTypeLabels[entry.activity_type] ?? entry.activity_type}</span>
                            <span className="text-muted-foreground ml-1">— {entry.description}</span>
                          </p>
                        </div>
                        <span className="text-[10px] text-muted-foreground whitespace-nowrap">
                          {entry.performed_by ? (teamNameMap[entry.performed_by] ?? entry.performed_by.slice(0, 8) + "…") : "System"} · {format(new Date(entry.created_at), "dd MMM, HH:mm")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {activeTab === "files" && (
                  <div className="space-y-2">
                    {attachments.length === 0 && <p className="text-xs text-muted-foreground py-2">No files uploaded</p>}
                    {attachments.map((att) => {
                      const Icon = getFileIcon(att.mime_type);
                      return (
                        <div key={att.id} className="flex items-center gap-3 p-2 rounded-lg hover:bg-muted/30">
                          <Icon size={14} className="text-muted-foreground shrink-0" />
                          <span className="text-xs font-medium flex-1 truncate">{att.file_name}</span>
                          <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded ${getCategoryBadge(att.category)}`}>{att.category}</span>
                          <DocumentActions compact doc={{ leadId: att.lead_id, storagePath: att.storage_path }} fileName={att.file_name} />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right: Action panel */}
          <div className="space-y-4">
            <div className="border rounded-xl bg-card p-5 space-y-4">
              <h2 className="text-sm font-heading font-semibold">Update lead</h2>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Status</label>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Outcome</label>
                <Select value={outcome} onValueChange={setOutcome}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {OUTCOME_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Priority</label>
                <Select value={priority} onValueChange={setPriority}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PRIORITY_OPTIONS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Owner</label>
                {(() => {
                  // Filter assignable members by role hierarchy
                  const isAdmin = role === "super_admin" || role === "admin";
                  const isSupervisor = role === "team_supervisor";
                  const assignable = isAdmin
                    ? teamMembers
                    : isSupervisor
                      ? teamMembers.filter(
                          (m) => m.user_id === user?.id || (m as any).supervisor_id === user?.id
                        )
                      : teamMembers.filter((m) => m.user_id === user?.id);
                  const canReassign = isAdmin || isSupervisor;
                  return canReassign ? (
                    <Select value={owner} onValueChange={setOwner}>
                      <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__unassigned__">Unassigned</SelectItem>
                        {assignable.map((m) => (
                          <SelectItem key={m.user_id} value={m.user_id}>
                            {m.full_name ?? m.email ?? m.user_id.slice(0, 8) + "…"}
                            {m.user_id === user?.id ? " (You)" : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <p className="text-sm font-medium py-1.5">
                      {lead.assigned_to ? getOwnerLabel(lead.assigned_to) : "Unassigned"}
                    </p>
                  );
                })()}
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Next follow-up</label>
                <Input type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} className="h-9 text-sm" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs text-muted-foreground">Quick summary</label>
                <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} className="text-sm" placeholder="Quick summary…" />
              </div>
              <Button onClick={handleSave} className={saving ? "w-full sk-busy" : "w-full sk-press"} disabled={saving}>
                {saving ? <Loader2 size={14} className="animate-spin mr-2" /> : null}
                Save changes
              </Button>
            </div>

            {/* Source & follow-up card */}
            <div className="border rounded-xl bg-card p-4 space-y-2">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Source</p>
              <span className="text-xs font-medium bg-primary/10 text-primary px-2.5 py-1 rounded-full capitalize">
                {lead.lead_source_type?.replace(/_/g, " ") ?? "—"}
              </span>
              {lead.next_follow_up_at && (
                <div className="pt-2">
                  <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Follow-up</p>
                  <p className="text-xs font-medium flex items-center gap-1.5 mt-0.5">
                    <Clock size={12} className={new Date(lead.next_follow_up_at) < new Date() ? "text-amber-500" : "text-muted-foreground"} />
                    {format(new Date(lead.next_follow_up_at), "dd MMM yyyy")}
                    {new Date(lead.next_follow_up_at) < new Date() && (
                      <span className="text-[10px] text-amber-600 font-semibold">OVERDUE</span>
                    )}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </OpsLayout>
  );
};

export default OpsLeadDetail;
