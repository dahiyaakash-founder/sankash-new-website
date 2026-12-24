import WorkSummary from "@/components/ops/work/WorkSummary";
import "./journey-leads.css";
import "@/components/journey/controls.css";
import { useEffect, useState, useCallback, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import OpsLayout from "@/components/ops/OpsLayout";
import { fetchLeads, fetchTeamMembers, updateLead, leadsToCSV, type LeadRow, type LeadStatus, type LeadSourceType, type AudienceType, type LeadPriority, type TeamMember } from "@/lib/leads-service";
import { supabase } from "@/integrations/supabase/client";
import { logActivity } from "@/lib/activity-service";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Download, Search, ChevronLeft, ChevronRight, Inbox, Upload, FileDown, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import LeadImportModal from "@/components/ops/LeadImportModal";
import DeleteLeadsModal from "@/components/ops/DeleteLeadsModal";
import { downloadTemplate } from "@/lib/lead-import-service";

const STATUS_OPTIONS: { value: LeadStatus; label: string }[] = [
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "qualified", label: "Qualified" },
  { value: "waiting_for_customer", label: "Waiting" },
  { value: "demo_scheduled", label: "Demo scheduled" },
  { value: "sandbox_issued", label: "Sandbox issued" },
  { value: "production_review", label: "Production review" },
  { value: "converted", label: "Converted" },
  { value: "closed_lost", label: "Closed lost" },
];

const SOURCE_OPTIONS: { value: LeadSourceType; label: string }[] = [
  { value: "contact_form", label: "Contact Form" },
  { value: "traveler_quote_unlock", label: "Traveler Quote" },
  { value: "traveler_emi_enquiry", label: "Traveler EMI" },
  { value: "agent_quote_review", label: "Agent Quote" },
  { value: "sandbox_access_request", label: "Sandbox" },
  { value: "production_access_request", label: "Production" },
  { value: "demo_request", label: "Demo" },
  { value: "support_request", label: "Support" },
  { value: "integration_query", label: "Integration" },
  { value: "excel_import", label: "Excel Import" },
  { value: "manual_entry", label: "Manual Entry" },
  { value: "offline_calling", label: "Offline Calling" },
  { value: "whatsapp_inbound", label: "WhatsApp" },
  { value: "referral", label: "Referral" },
  { value: "existing_partner", label: "Existing Partner" },
  { value: "event_lead", label: "Event Lead" },
  { value: "itinerary_upload", label: "Itinerary Upload" },
  { value: "insurance_query" as LeadSourceType, label: "Insurance Query" },
];

const AUDIENCE_OPTIONS: { value: AudienceType; label: string }[] = [
  { value: "traveler", label: "Traveler" },
  { value: "agent", label: "Agent" },
  { value: "developer", label: "Developer" },
  { value: "partner", label: "Partner" },
  { value: "other", label: "Other" },
];

const PRIORITY_OPTIONS: { value: LeadPriority; label: string }[] = [
  { value: "urgent", label: "Urgent" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

const VIEW_PRESETS: { label: string; filter: Partial<{ status: LeadStatus; sourceType: LeadSourceType; audience: AudienceType; special: string }> }[] = [
  { label: "All", filter: {} },
  { label: "My Leads", filter: { special: "my_leads" } },
  { label: "Unassigned", filter: { special: "unassigned" } },
  { label: "Overdue", filter: { special: "overdue" } },
  { label: "New", filter: { status: "new" } },
  { label: "Traveler", filter: { audience: "traveler" } },
  { label: "Agent", filter: { audience: "agent" } },
  { label: "Sandbox", filter: { sourceType: "sandbox_access_request" } },
  { label: "Production", filter: { sourceType: "production_access_request" } },
  { label: "Converted", filter: { status: "converted" } },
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

const priorityColors: Record<string, string> = {
  urgent: "bg-red-100 text-red-700",
  high: "bg-orange-100 text-orange-700",
  medium: "bg-yellow-100 text-yellow-700",
  low: "bg-muted text-muted-foreground",
};

const PAGE_SIZE = 25;

const OpsLeads = () => {
  const navigate = useNavigate();
  const { user, role } = useAuth();
  const [searchParams] = useSearchParams();
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [total, setTotal] = useState(0);
  const [anonCount, setAnonCount] = useState(0);
  const [mainCount, setMainCount] = useState(0);
  const [activeTab, setActiveTab] = useState<"main" | "anon">("main");
  const [loading, setLoading] = useState(true);
  const [teamEmails, setTeamEmails] = useState<Record<string, string>>({});
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [search, setSearch] = useState(searchParams.get("q") ?? "");
  const [statusFilter, setStatusFilter] = useState<LeadStatus | "">(searchParams.get("status") as LeadStatus ?? "");
  const [sourceFilter, setSourceFilter] = useState<LeadSourceType | "">(searchParams.get("source") as LeadSourceType ?? "");
  const [audienceFilter, setAudienceFilter] = useState<AudienceType | "">(searchParams.get("audience") as AudienceType ?? "");
  const [priorityFilter, setPriorityFilter] = useState<LeadPriority | "">("");
  const [specialFilter, setSpecialFilter] = useState<string>("");
  const [page, setPage] = useState(Number(searchParams.get("page")) || 1);
  const [activePreset, setActivePreset] = useState("All");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [importOpen, setImportOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [intakeCounts, setIntakeCounts] = useState<{ today: number; yesterday: number; last7: number }>({ today: 0, yesterday: 0, last7: 0 });

  const canDelete = role === "super_admin" || role === "admin" || role === "team_supervisor";
  const canImport = role === "super_admin" || role === "admin" || role === "team_supervisor";
  const canReassign = role === "super_admin" || role === "admin" || role === "team_supervisor";

  // Build assignable members list based on role hierarchy
  const assignableMembers = (() => {
    if (role === "super_admin" || role === "admin") return teamMembers;
    if (role === "team_supervisor") return teamMembers.filter(m => m.user_id === user?.id || m.supervisor_id === user?.id);
    return [];
  })();

  const handleQuickReassign = async (leadId: string, oldAssignedTo: string | null, newAssignedTo: string) => {
    const newOwner = newAssignedTo === "__unassigned__" ? null : newAssignedTo;
    if (newOwner === oldAssignedTo) return;
    try {
      const oldLabel = oldAssignedTo ? (teamEmails[oldAssignedTo] ?? "Unknown") : "Unassigned";
      const newLabel = newOwner ? (teamEmails[newOwner] ?? "Unknown") : "Unassigned";
      await updateLead(leadId, { assigned_to: newOwner });
      await logActivity(leadId, "owner_changed", `Owner: ${oldLabel} → ${newLabel}`, { oldValue: oldLabel, newValue: newLabel, performedBy: user?.id ?? null });
      toast.success(`Reassigned to ${newLabel}`);
      load();
    } catch (e: any) {
      toast.error(e.message ?? "Failed to reassign");
    }
  };
  const canExport = role === "super_admin" || role === "admin";
  const latestRequest = useRef(0);
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    setLoading(true);
    setLoadError(false);
    try {
      const isAnon = activeTab === "anon";
      const res = await fetchLeads({
        search: search || undefined,
        status: (statusFilter || undefined) as LeadStatus | undefined,
        sourceType: (sourceFilter || undefined) as LeadSourceType | undefined,
        audience: (audienceFilter || undefined) as AudienceType | undefined,
        priority: (priorityFilter || undefined) as LeadPriority | undefined,
        assignedTo: specialFilter === "my_leads" ? user?.id : undefined,
        unassigned: specialFilter === "unassigned" ? true : undefined,
        overdueFollowUp: specialFilter === "overdue" ? true : undefined,
        onlyAnonymous: isAnon ? true : undefined,
        excludeAnonymous: !isAnon ? true : undefined,
        page,
        pageSize: PAGE_SIZE,
      });
      if (request !== latestRequest.current) return;
      setLeads(res.data);
      setTotal(res.count);
    } catch {
      if (request !== latestRequest.current) return;
      setLoadError(true);
      setLeads([]);
      setTotal(0);
    } finally {
      if (request === latestRequest.current) setLoading(false);
    }
  }, [search, statusFilter, sourceFilter, audienceFilter, priorityFilter, specialFilter, page, user?.id, activeTab]);

  // Fetch tab counts (lightweight head-only queries)
  const loadCounts = useCallback(async () => {
    try {
      const [mainRes, anonRes] = await Promise.all([
        fetchLeads({ excludeAnonymous: true, page: 1, pageSize: 1 }),
        fetchLeads({ onlyAnonymous: true, page: 1, pageSize: 1 }),
      ]);
      setMainCount(mainRes.count);
      setAnonCount(anonRes.count);
    } catch {}
  }, []);

  // Intake summary counts (Received On / created_at), adapted to active bucket
  const latestCounts = useRef(0);
  const loadIntakeCounts = useCallback(async () => {
    const request = ++latestCounts.current;
    try {
      const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
      const startOfYesterday = new Date(startOfToday); startOfYesterday.setDate(startOfYesterday.getDate() - 1);
      const startOf7 = new Date(startOfToday); startOf7.setDate(startOf7.getDate() - 6);
      const isAnon = activeTab === "anon";
      const buildBase = () => {
        let q = supabase.from("leads").select("id", { count: "exact", head: true });
        if (isAnon) q = q.is("email", null).is("mobile_number", null);
        else q = q.or("email.not.is.null,mobile_number.not.is.null");
        return q;
      };
      const [todayRes, yestRes, last7Res] = await Promise.all([
        buildBase().gte("created_at", startOfToday.toISOString()),
        buildBase().gte("created_at", startOfYesterday.toISOString()).lt("created_at", startOfToday.toISOString()),
        buildBase().gte("created_at", startOf7.toISOString()),
      ]);
      if (request !== latestCounts.current) return;
      setIntakeCounts({
        today: todayRes.count ?? 0,
        yesterday: yestRes.count ?? 0,
        last7: last7Res.count ?? 0,
      });
    } catch {}
  }, [activeTab]);

  useEffect(() => {
    setSelected(new Set());
    load();
  }, [load]);
  useEffect(() => { loadCounts(); }, [loadCounts]);
  useEffect(() => { loadIntakeCounts(); }, [loadIntakeCounts]);

  // Load team members for owner display
  useEffect(() => {
    fetchTeamMembers().then((members) => {
      setTeamMembers(members);
      const emailMap: Record<string, string> = {};
      members.forEach(m => { if (m.full_name) emailMap[m.user_id] = m.full_name; });
      if (user) emailMap[user.id] = user.email ?? user.id.slice(0, 8) + "…";
      setTeamEmails(emailMap);
    }).catch(() => {});
  }, [user]);

  const applyPreset = (preset: typeof VIEW_PRESETS[number]) => {
    setActivePreset(preset.label);
    setStatusFilter((preset.filter.status ?? "") as LeadStatus | "");
    setSourceFilter((preset.filter.sourceType ?? "") as LeadSourceType | "");
    setAudienceFilter((preset.filter.audience ?? "") as AudienceType | "");
    setPriorityFilter("");
    setSpecialFilter(preset.filter.special ?? "");
    setPage(1);
    setSelected(new Set());
  };

  const handleExport = async () => {
    const all = await fetchLeads({ search, status: statusFilter || undefined, sourceType: sourceFilter || undefined, audience: audienceFilter || undefined, priority: priorityFilter || undefined, pageSize: 10000 });
    const csv = leadsToCSV(all.data, teamMembers);
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `sankash-leads-${format(new Date(), "yyyy-MM-dd")}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const toggleSelect = (id: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selected.size === leads.length) setSelected(new Set());
    else setSelected(new Set(leads.map(l => l.id)));
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <OpsLayout>
      <div className="mb-5"><WorkSummary/></div>
      <div className="space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <h1 className="text-xl font-heading font-bold">Leads</h1>
          <Tabs value={activeTab} onValueChange={(v) => { setActiveTab(v as "main" | "anon"); setPage(1); setSelected(new Set()); }} className="ml-4">
            <TabsList className="h-9 sk-lead-tabs" data-selected={activeTab}>
              <TabsTrigger value="main" className="text-xs h-7 px-3">Main Leads <span className="ml-1.5 text-muted-foreground">{mainCount}</span></TabsTrigger>
              <TabsTrigger value="anon" className="text-xs h-7 px-3">Anonymous <span className="ml-1.5 text-muted-foreground">{anonCount}</span></TabsTrigger>
            </TabsList>
          </Tabs>
           <div className="flex items-center gap-2 flex-wrap">
            {selected.size > 0 && canDelete && (
              <Button variant="destructive" size="sm" onClick={() => setDeleteOpen(true)} className="gap-1.5 text-xs">
                <Trash2 size={14} /> Delete ({selected.size})
              </Button>
            )}
            {selected.size > 0 && <span className="text-xs text-muted-foreground">{selected.size} selected</span>}
            {canImport && (
              <>
                <Button variant="outline" size="sm" onClick={() => downloadTemplate("xlsx")} className="gap-1.5 text-xs">
                  <FileDown size={14} /> Template
                </Button>
                <Button variant="outline" size="sm" onClick={() => setImportOpen(true)} className="gap-1.5 text-xs">
                  <Upload size={14} /> Import
                </Button>
              </>
            )}
            {canExport && (
              <Button variant="outline" size="sm" onClick={handleExport} className="gap-1.5 text-xs">
                <Download size={14} /> Export CSV
              </Button>
            )}
          </div>
        </div>

        {/* Intake summary (Received On / created_at) */}
        <div className="flex flex-wrap gap-2">
          {[
            { label: "Today", value: intakeCounts.today, tone: "bg-primary/10 text-primary border-primary/20" },
            { label: "Yesterday", value: intakeCounts.yesterday, tone: "bg-muted text-foreground border-border" },
            { label: "Last 7 days", value: intakeCounts.last7, tone: "bg-muted text-foreground border-border" },
          ].map((c) => (
            <div key={c.label} className={`inline-flex items-baseline gap-2 rounded-lg border px-3 py-1.5 ${c.tone}`}>
              <span className="text-[10px] uppercase tracking-wide font-medium opacity-80">{c.label}</span>
              <span className="text-sm font-semibold tabular-nums">{c.value}</span>
            </div>
          ))}
          <span className="text-[10px] text-muted-foreground self-center ml-1">
            Intake by Received On · {activeTab === "anon" ? "Anonymous" : "Main Leads"}
          </span>
        </div>

        {/* View presets */}
        <div className="flex flex-wrap gap-1.5">
          {VIEW_PRESETS.map((p) => (
            <Button
              key={p.label}
              variant={activePreset === p.label ? "secondary" : "ghost"}
              size="sm"
              className="text-xs h-7 px-3"
              onClick={() => applyPreset(p)}
            >
              {p.label}
            </Button>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 items-center">
          <div className="sk-lead-search relative flex-1 min-w-[200px] max-w-sm">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search leads" placeholder="Name, email, company, phone or SK-…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="pl-9 h-9 text-sm"
            />
          </div>
          <Select value={statusFilter || "__all__"} onValueChange={(v) => { setStatusFilter(v === "__all__" ? "" : v as LeadStatus); setPage(1); setActivePreset(""); }}>
            <SelectTrigger className="w-[140px] h-9 text-xs"><SelectValue placeholder="Status" /></SelectTrigger>
            <SelectContent className="sk-lead-menu">
              <SelectItem value="__all__">All statuses</SelectItem>
              {STATUS_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={sourceFilter || "__all__"} onValueChange={(v) => { setSourceFilter(v === "__all__" ? "" : v as LeadSourceType); setPage(1); setActivePreset(""); }}>
            <SelectTrigger className="w-[140px] h-9 text-xs"><SelectValue placeholder="Source" /></SelectTrigger>
            <SelectContent className="sk-lead-menu">
              <SelectItem value="__all__">All sources</SelectItem>
              {SOURCE_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={audienceFilter || "__all__"} onValueChange={(v) => { setAudienceFilter(v === "__all__" ? "" : v as AudienceType); setPage(1); setActivePreset(""); }}>
            <SelectTrigger className="w-[130px] h-9 text-xs"><SelectValue placeholder="Audience" /></SelectTrigger>
            <SelectContent className="sk-lead-menu">
              <SelectItem value="__all__">All audiences</SelectItem>
              {AUDIENCE_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={priorityFilter || "__all__"} onValueChange={(v) => { setPriorityFilter(v === "__all__" ? "" : v as LeadPriority); setPage(1); setActivePreset(""); }}>
            <SelectTrigger className="w-[120px] h-9 text-xs"><SelectValue placeholder="Priority" /></SelectTrigger>
            <SelectContent className="sk-lead-menu">
              <SelectItem value="__all__">All priorities</SelectItem>
              {PRIORITY_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        {/* Table */}
        <div className="border rounded-xl overflow-hidden bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="px-3 py-2.5 w-8">
                    <input type="checkbox" aria-label="Select all visible leads" checked={selected.size === leads.length && leads.length > 0} onChange={toggleSelectAll} className="rounded" />
                  </th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground whitespace-nowrap">Received On</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground whitespace-nowrap">Updated On</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground">Name</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground hidden md:table-cell">Company</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground hidden lg:table-cell">Phone</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground">Source</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground hidden xl:table-cell">Owner</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground">Status</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground hidden lg:table-cell">Priority</th>
                  <th className="text-left px-3 py-2.5 text-xs font-medium text-muted-foreground hidden lg:table-cell">Audience</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr><td colSpan={11} className="px-4 py-4">
                    <div className="sk-skeleton" role="status">
                      <span className="sr-only">Loading leads…</span>
                      <i/><i/><i/><i/>
                    </div>
                  </td></tr>
                )}
                {!loading && loadError && (
                  <tr><td colSpan={11} className="p-4">
                    <span role="alert">Couldn’t load leads. </span>
                    <Button size="sm" variant="outline" onClick={load}>Retry</Button>
                  </td></tr>
                )}
                {!loading && !loadError && leads.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-16 text-center">
                      <div className="flex flex-col items-center gap-2">
                        <Inbox size={28} className="text-muted-foreground/50" />
                        <p className="text-sm font-medium text-muted-foreground">No leads yet</p>
                        <p className="text-xs text-muted-foreground/70">Leads from website forms and gated actions will appear here automatically.</p>
                      </div>
                    </td>
                  </tr>
                )}
                {!loading && leads.map((lead: any) => {
                  const createdMs = new Date(lead.created_at).getTime();
                  const ageHours = (Date.now() - createdMs) / 36e5;
                  const isUntouched = lead.status === "new";
                  const isFreshToday = isUntouched && ageHours <= 24;
                  const isFreshWeek = isUntouched && ageHours > 24 && ageHours <= 24 * 7;
                  return (
                  <tr
                    key={lead.id}
                    className={`border-b last:border-0 hover:bg-muted/30 cursor-pointer transition-colors ${selected.has(lead.id) ? "bg-primary/5" : ""} ${isFreshToday ? "bg-primary/[0.04]" : ""}`}
                    onClick={() => navigate(`/ops/leads/${lead.id}`)}
                  >
                    <td className={`px-3 py-2.5 ${isFreshToday ? "border-l-2 border-l-primary" : ""}`} onClick={(e) => { e.stopPropagation(); toggleSelect(lead.id); }}>
                      <input type="checkbox" aria-label={`Select ${lead.full_name}`} checked={selected.has(lead.id)}
                        onClick={e => e.stopPropagation()} onChange={() => toggleSelect(lead.id)} className="rounded" />
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-foreground">{format(new Date(lead.created_at), "dd MMM yy")}</span>
                        {isFreshToday && (
                          <span className="sk-fresh text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-primary/15 text-primary">New today</span>
                        )}
                        {isFreshWeek && (
                          <span className="text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800">Untouched</span>
                        )}
                      </div>
                      <span className="block text-[10px] text-muted-foreground/60">{format(new Date(lead.created_at), "HH:mm")}</span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className="text-xs text-foreground">{format(new Date(lead.updated_at), "dd MMM yy")}</span>
                      <span className="block text-[10px] text-muted-foreground/60">{format(new Date(lead.updated_at), "HH:mm")}</span>
                    </td>
                    <td className="px-3 py-2.5 font-medium whitespace-nowrap">
                      {(() => {
                        const name = lead.full_name?.trim();
                        const PLACEHOLDER_NAMES = ["traveler enquiry", "traveller enquiry", "anonymous", "agent (anonymous)", "traveler (anonymous)", "unknown"];
                        const isPlaceholder = !name || PLACEHOLDER_NAMES.includes(name.toLowerCase());
                        if (!isPlaceholder) return name;
                        // In anonymous tab, show source-based label; in main tab, show dash
                        if (activeTab === "anon") {
                          const srcMap: Record<string, string> = {
                            traveler_emi_enquiry: "EMI Enquiry",
                            traveler_quote_unlock: "Quote Unlock",
                            traveler_quote_review: "Quote Review",
                            itinerary_upload: "Itinerary Review",
                            insurance_query: "Insurance Query",
                            agent_quote_review: "Agent Quote Review",
                          };
                          const label = srcMap[lead.lead_source_type ?? ""] ?? (lead.audience_type ? `${lead.audience_type} lead` : "Unknown source");
                          const phone = lead.mobile_number?.trim();
                          return (
                            <span className="text-muted-foreground italic text-xs">
                              {label}{phone ? <span className="not-italic font-mono ml-1.5 text-foreground/70">{phone}</span> : null}
                            </span>
                          );
                        }
                        return <span className="text-muted-foreground">—</span>;
                      })()}
                    </td>
                    <td className="px-3 py-2.5 text-xs hidden md:table-cell">{lead.company_name ?? "—"}</td>
                    <td className="px-3 py-2.5 text-xs hidden lg:table-cell font-mono">{lead.mobile_number ?? "—"}</td>
                    <td className="px-3 py-2.5 text-xs capitalize whitespace-nowrap">{lead.lead_source_type?.replace(/_/g, " ") ?? "—"}</td>
                    <td className="px-3 py-2.5 hidden xl:table-cell" onClick={(e) => e.stopPropagation()}>
                      {canReassign ? (
                        <Select
                          value={lead.assigned_to ?? "__unassigned__"}
                          onValueChange={(v) => handleQuickReassign(lead.id, lead.assigned_to, v)}
                        >
                          <SelectTrigger className="h-7 text-xs w-[130px] border-dashed">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="sk-lead-menu">
                            <SelectItem value="__unassigned__">Unassigned</SelectItem>
                            {assignableMembers.map((m) => (
                              <SelectItem key={m.user_id} value={m.user_id}>
                                {m.full_name ?? m.user_id.slice(0, 8) + "…"}
                                {m.user_id === user?.id ? " (You)" : ""}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="text-xs text-muted-foreground">
                          {lead.assigned_to ? (lead.assigned_to === user?.id ? "You" : (teamEmails[lead.assigned_to] ?? lead.assigned_to.slice(0, 8) + "…")) : "Unassigned"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${statusColors[lead.status] ?? "bg-muted text-muted-foreground"}`}>
                        {lead.status.replace(/_/g, " ")}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 hidden lg:table-cell">
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${priorityColors[lead.priority] ?? "bg-muted text-muted-foreground"}`}>
                        {lead.priority ?? "medium"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs capitalize hidden lg:table-cell">{lead.audience_type ?? "—"}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">{total} leads · page {page} of {totalPages}</p>
            <div className="flex items-center gap-1.5">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={14} /></Button>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}><ChevronRight size={14} /></Button>
            </div>
          </div>
        )}
      </div>

      {canImport && (
        <LeadImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          userId={user!.id}
          teamMembers={teamMembers}
          onImportComplete={load}
        />
      )}

      {canDelete && deleteOpen && (
        <DeleteLeadsModal
          open={deleteOpen}
          onClose={() => setDeleteOpen(false)}
          leads={leads.filter(l => selected.has(l.id))}
          userId={user!.id}
          onDeleted={() => { setSelected(new Set()); load(); }}
        />
      )}
    </OpsLayout>
  );
};

export default OpsLeads;
