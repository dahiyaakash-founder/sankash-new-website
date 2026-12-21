import { findHello } from "./website-hello-ops";
/**
 * Leads service — handles all Supabase lead operations.
 * Used by both website forms (anon insert) and ops dashboard (authenticated CRUD).
 */
import { supabase } from "@/integrations/supabase/client";
import { pageSubmissionScope, saveReviewSession } from "./trip-review-session";
import type { Database } from "@/integrations/supabase/types";

type LeadInsert = Database["public"]["Tables"]["leads"]["Insert"];
type LeadUpdate = Database["public"]["Tables"]["leads"]["Update"];
type LeadRow = Database["public"]["Tables"]["leads"]["Row"];
type LeadStatus = Database["public"]["Enums"]["lead_status"];
type LeadSourceType = Database["public"]["Enums"]["lead_source_type"];
type AudienceType = Database["public"]["Enums"]["audience_type"];
type LeadPriority = Database["public"]["Enums"]["lead_priority"];

export type { LeadRow, LeadInsert, LeadUpdate, LeadStatus, LeadSourceType, AudienceType, LeadPriority };

export interface LeadNote {
  id: string;
  lead_id: string;
  note_text: string;
  created_by: string;
  created_at: string;
}

export interface LeadStatusHistoryEntry {
  id: string;
  lead_id: string;
  old_status: string | null;
  new_status: string;
  changed_by: string;
  changed_at: string;
}

export type LeadStage = "new" | "reviewed" | "contacted" | "qualified" | "follow_up_scheduled" | "in_progress" | "won" | "lost" | "archived";

export interface TeamMember {
  id: string;
  user_id: string;
  role: string;
  email?: string;
  full_name?: string;
  status?: string;
  supervisor_id?: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeLeadDedupResponse(result: unknown, lead: LeadInsert): { lead: LeadRow; isDuplicate: boolean } {
  if (!isRecord(result)) {
    throw new Error("Lead submission returned an unexpected response.");
  }

  const backendError = typeof result.error === "string" ? result.error.trim() : "";
  if (backendError) {
    throw new Error(backendError);
  }

  const leadId = typeof result.id === "string" ? result.id.trim() : "";
  if (!leadId) {
    throw new Error("Lead submission did not return a lead id.");
  }

  if (result.is_duplicate === false) saveReviewSession(leadId, result.review_token);

  return {
    lead: { ...lead, id: leadId, assigned_to: (typeof result.assigned_to === "string" ? result.assigned_to : null) ?? lead.assigned_to ?? null } as LeadRow,
    isDuplicate: result.is_duplicate === true,
  };
}

async function triggerTripIntelligenceRefresh(leadId: string, reason: string) {
  try {
    await supabase.functions.invoke("refresh-trip-intelligence", {
      body: { lead_id: leadId, reason },
    });
  } catch (error) {
    console.warn("Trip intelligence refresh failed (non-blocking):", error);
  }
}

async function triggerTripOutcomeLearning(leadId: string, reason: string) {
  try {
    await supabase.functions.invoke("process-trip-outcome-learning", {
      body: { lead_id: leadId, reason },
    });
  } catch (error) {
    console.warn("Trip outcome learning failed (non-blocking):", error);
  }
}

/**
 * Fetch the default assignee for new public leads.
 * Strategy: round-robin across active supervisors, falling back to admins.
 */
async function resolveDefaultAssignee(): Promise<string | null> {
  try {
    const { data: roles } = await supabase
      .from("user_roles")
      .select("user_id, role")
      .in("role", ["team_supervisor", "admin", "super_admin"]);

    if (!roles || roles.length === 0) return null;

    const { data: profiles } = await supabase
      .from("profiles" as any)
      .select("user_id, status") as any;

    const activeUserIds = new Set(
      (profiles ?? []).filter((p: any) => p.status === "active").map((p: any) => p.user_id)
    );

    const supervisors = roles.filter((r: any) => r.role === "team_supervisor" && activeUserIds.has(r.user_id));
    const admins = roles.filter((r: any) => (r.role === "admin" || r.role === "super_admin") && activeUserIds.has(r.user_id));
    const candidates = supervisors.length > 0 ? supervisors : admins;

    if (candidates.length === 0) return null;

    // Simple round-robin: pick candidate with fewest open leads
    const { data: leadCounts } = await supabase
      .from("leads")
      .select("assigned_to")
      .in("assigned_to", candidates.map((c: any) => c.user_id))
      .not("status", "in", '("converted","closed_lost")');

    const counts: Record<string, number> = {};
    candidates.forEach((c: any) => { counts[c.user_id] = 0; });
    (leadCounts ?? []).forEach((l: any) => {
      if (l.assigned_to && counts[l.assigned_to] !== undefined) counts[l.assigned_to]++;
    });

    return Object.entries(counts).sort((a, b) => a[1] - b[1])[0]?.[0] ?? null;
  } catch {
    return null;
  }
}

/** Insert a lead from a public website form (anon) — with auto-assignment */
export async function createLead(lead: LeadInsert) {
  const id = lead.id ?? crypto.randomUUID();

  // Try auto-assignment for new public leads (best-effort, don't block on failure)
  let assignedTo = lead.assigned_to ?? null;
  if (!assignedTo) {
    assignedTo = await resolveDefaultAssignee();
  }

  const { error } = await supabase.from("leads").insert({ ...lead, id, assigned_to: assignedTo });
  if (error) throw error;
  return { ...lead, id, assigned_to: assignedTo } as LeadRow;
}

// Only the consented insurance enquiry on the pilot Contact form goes through the
// server wrapper. Every other form, page and signed-in save keeps the direct call.
async function pilotInsuranceEnquiry(args: Record<string, unknown>) {
  const choice = isRecord(args._metadata_json) ? args._metadata_json.website_whatsapp : null;
  if (typeof window === "undefined" || window.location.hash !== "#website-pilot" ||
      args._lead_source_type !== "contact_form" || args._lead_source_page !== "contact" ||
      args._insurance_flag !== true || !isRecord(choice) || choice.granted !== true ||
      JSON.stringify(args).length > 6000) return false;
  const { data } = await supabase.auth.getSession();
  return !data.session;
}

// Same arguments, same answer and same error as the direct call. Never retried.
async function submitPilotEnquiry(args: Record<string, unknown>): Promise<{ data: unknown; error: unknown }> {
  const { data, error } = await supabase.functions.invoke("website-enquiry", { body: args });
  if (!error) return { data, error: null };
  const response = (error as { context?: unknown }).context;
  const detail = response instanceof Response ? await response.json().then(v => v, () => null) : null;
  return { data: null, error: isRecord(detail) && typeof detail.message === "string" ? detail : error };
}

/**
 * Identical form retries can be collapsed within this page session.
 * The backend supplies a separate, private receipt for a new trip.
 */
export async function createLeadWithDedup(lead: LeadInsert): Promise<{ lead: LeadRow; isDuplicate: boolean }> {
  const args = {
    _full_name: lead.full_name,
    _email: lead.email ?? null,
    _mobile_number: lead.mobile_number ?? null,
    _company_name: lead.company_name ?? null,
    _message: lead.message ?? null,
    _audience_type: lead.audience_type ?? null,
    _lead_source_page: lead.lead_source_page ?? null,
    _lead_source_type: lead.lead_source_type ?? null,
    _quote_file_url: lead.quote_file_url ?? null,
    _quote_file_name: lead.quote_file_name ?? null,
    _quote_amount: lead.quote_amount ?? null,
    _city: lead.city ?? null,
    _destination_type: lead.destination_type ?? null,
    _detected_trip_type: lead.detected_trip_type ?? "unknown",
    _emi_flag: lead.emi_flag ?? false,
    _insurance_flag: lead.insurance_flag ?? false,
    _pg_flag: lead.pg_flag ?? false,
    _website_url: lead.website_url ?? null,
    _metadata_json: {
      ...(isRecord(lead.metadata_json) ? lead.metadata_json : {}),
      __submission_scope: pageSubmissionScope(),
    },
  };
  const { data, error } = (await pilotInsuranceEnquiry(args))
    ? await submitPilotEnquiry(args)
    : await supabase.rpc("upsert_lead_with_dedup" as any, args as any);

  if (error) throw error;

  return normalizeLeadDedupResponse(data, lead);
}

/** Fetch leads with optional filters, search, sort, pagination */
export async function fetchLeads(opts: {
  search?: string;
  status?: LeadStatus;
  sourceType?: LeadSourceType;
  audience?: AudienceType;
  priority?: LeadPriority;
  assignedTo?: string;
  unassigned?: boolean;
  overdueFollowUp?: boolean;
  onlyAnonymous?: boolean;
  excludeAnonymous?: boolean;
  /** @deprecated use onlyAnonymous instead */
  onlyAnonymousTraveler?: boolean;
  /** @deprecated use excludeAnonymous instead */
  excludeAnonymousTraveler?: boolean;
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortAsc?: boolean;
}) {
  const { search, status, sourceType, audience, priority, assignedTo, unassigned, overdueFollowUp, page = 1, pageSize = 25, sortBy = "created_at", sortAsc = false } = opts;

  // Resolve new broad flags, falling back to legacy traveler-only flags
  const onlyAnon = opts.onlyAnonymous ?? opts.onlyAnonymousTraveler ?? false;
  const excludeAnon = opts.excludeAnonymous ?? opts.excludeAnonymousTraveler ?? false;

  let query = supabase.from("leads").select("*", { count: "exact" });

  // Anonymous = no email AND no mobile number (any audience/source)
  if (onlyAnon) {
    query = query.is("email", null).is("mobile_number", null);
  } else if (excludeAnon) {
    // At least one contact method present
    query = query.or("email.not.is.null,mobile_number.not.is.null");
  }

  const referenceLookup = search && findHello(search);
  if (referenceLookup) {
    const { data: leadId, error } = await referenceLookup;
    if (error) throw error;
    if (!leadId) return { data: [] as LeadRow[], count: 0 };
    query = query.eq("id", leadId);
  } else if (search) {
    query = query.or(`full_name.ilike.%${search}%,email.ilike.%${search}%,company_name.ilike.%${search}%,mobile_number.ilike.%${search}%`);
  }
  if (status) query = query.eq("status", status);
  if (sourceType) query = query.eq("lead_source_type", sourceType);
  if (audience) query = query.eq("audience_type", audience);
  if (priority) query = query.filter("priority", "eq", priority);
  if (assignedTo) query = query.eq("assigned_to", assignedTo);
  if (unassigned) query = query.is("assigned_to", null);
  if (overdueFollowUp) {
    query = query.not("next_follow_up_at", "is", null).lte("next_follow_up_at", new Date().toISOString());
  }

  query = query.order(sortBy, { ascending: sortAsc });
  query = query.range((page - 1) * pageSize, page * pageSize - 1);

  const { data, error, count } = await query;
  if (error) throw error;
  return { data: data as LeadRow[], count: count ?? 0 };
}

/** Update a lead */
export async function updateLead(id: string, updates: LeadUpdate) {
  const { data, error } = await supabase.from("leads").update(updates).eq("id", id).select().single();
  if (error) throw error;
  void triggerTripIntelligenceRefresh(id, "lead_updated");
  if ("status" in updates || "outcome" in updates || "quote_amount" in updates || "metadata_json" in updates || "assigned_to" in updates) {
    void triggerTripOutcomeLearning(id, "lead_updated");
  }
  return data;
}

/** Fetch a single lead by ID */
export async function fetchLead(id: string) {
  const { data, error } = await supabase.from("leads").select("*").eq("id", id).single();
  if (error) throw error;
  return data as LeadRow;
}

/** Dashboard KPIs */
export async function fetchLeadKPIs() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1).toISOString();
  const todayISO = today.toISOString();

  const [allRes, newTodayRes, openRes, followUpRes, sandboxRes, prodRes, convertedRes] = await Promise.all([
    supabase.from("leads").select("id", { count: "exact", head: true }),
    supabase.from("leads").select("id", { count: "exact", head: true }).gte("created_at", todayISO),
    supabase.from("leads").select("id", { count: "exact", head: true }).in("status", ["new", "contacted", "qualified", "waiting_for_customer"]),
    supabase.from("leads").select("id", { count: "exact", head: true }).not("next_follow_up_at", "is", null).lte("next_follow_up_at", new Date().toISOString()),
    supabase.from("leads").select("id", { count: "exact", head: true }).eq("lead_source_type", "sandbox_access_request"),
    supabase.from("leads").select("id", { count: "exact", head: true }).eq("lead_source_type", "production_access_request"),
    supabase.from("leads").select("id", { count: "exact", head: true }).eq("status", "converted").gte("updated_at", startOfMonth),
  ]);

  return {
    total: allRes.count ?? 0,
    newToday: newTodayRes.count ?? 0,
    open: openRes.count ?? 0,
    pendingFollowUp: followUpRes.count ?? 0,
    sandbox: sandboxRes.count ?? 0,
    production: prodRes.count ?? 0,
    convertedThisMonth: convertedRes.count ?? 0,
  };
}

/** Fetch leads grouped by source for dashboard chart */
export async function fetchLeadsBySource() {
  const { data, error } = await supabase.from("leads").select("lead_source_type");
  if (error) throw error;
  const counts: Record<string, number> = {};
  (data ?? []).forEach((r: any) => {
    const src = r.lead_source_type ?? "unknown";
    counts[src] = (counts[src] ?? 0) + 1;
  });
  return counts;
}

/** Fetch leads grouped by status */
export async function fetchLeadsByStatus() {
  const { data, error } = await supabase.from("leads").select("status");
  if (error) throw error;
  const counts: Record<string, number> = {};
  (data ?? []).forEach((r: any) => {
    counts[r.status] = (counts[r.status] ?? 0) + 1;
  });
  return counts;
}

// ── Lead Notes ──

export async function fetchLeadNotes(leadId: string): Promise<LeadNote[]> {
  const { data, error } = await supabase
    .from("lead_notes" as any)
    .select("*")
    .eq("lead_id", leadId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as LeadNote[];
}

export async function addLeadNote(leadId: string, noteText: string, userId: string): Promise<LeadNote> {
  const { data, error } = await supabase
    .from("lead_notes" as any)
    .insert({ lead_id: leadId, note_text: noteText, created_by: userId } as any)
    .select()
    .single();
  if (error) throw error;
  return data as unknown as LeadNote;
}

// ── Lead Status History ──

export async function fetchLeadHistory(leadId: string): Promise<LeadStatusHistoryEntry[]> {
  const { data, error } = await supabase
    .from("lead_status_history" as any)
    .select("*")
    .eq("lead_id", leadId)
    .order("changed_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as LeadStatusHistoryEntry[];
}

export async function addStatusHistory(leadId: string, oldStatus: string | null, newStatus: string, userId: string) {
  const { error } = await supabase
    .from("lead_status_history" as any)
    .insert({ lead_id: leadId, old_status: oldStatus, new_status: newStatus, changed_by: userId } as any);
  if (error) throw error;
}

/** Upload a quote file to storage */
export async function uploadQuoteFile(file: File) {
  const ext = file.name.match(/\.([a-zA-Z0-9]{1,12})$/)?.[1] ?? "bin";
  const path = `${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from("quote-files").upload(path, file);
  if (error) throw error;
  // Private object reference for the Ops fallback. No bearer link is persisted.
  return { url: "quote:" + path, name: file.name };
}

/** Known owner email mapping for export */
const OWNER_EMAIL_MAP: Record<string, string> = {
  "301e2938-8952-4cf1-ba33-4c26d2f88bc6": "shibani.dhiman2@sankash.in",
  "1362c9d5-692d-4bf7-a40c-cb5701a27982": "madhumita@sankash.in",
  "f244475a-1c04-408d-9c9e-68b41a4987d9": "lakshay@sankash.in",
  "078484c9-32d3-4203-a334-6ee5bee926a9": "ayushi@sankash.in",
  "16b27648-73e6-468e-8d87-6b48a406ce1a": "akash@sankash.in",
};

/** Export leads to CSV with human-readable owner names */
export function leadsToCSV(leads: LeadRow[], teamMembers?: TeamMember[]): string {
  const ownerNameMap: Record<string, string> = {};
  (teamMembers ?? []).forEach((m) => {
    if (m.full_name) ownerNameMap[m.user_id] = m.full_name;
  });

  const headers = [
    "Date", "Last Activity", "Name", "Email", "Mobile", "Company", "City",
    "Source Type", "Audience", "Status", "Priority", "Outcome",
    "Owner Name", "Owner Email", "Next Follow Up",
  ];
  const rows = leads.map((l: any) => [
    l.created_at, l.updated_at, l.full_name, l.email ?? "", l.mobile_number ?? "",
    l.company_name ?? "", l.city ?? "",
    l.lead_source_type ?? "", l.audience_type ?? "", l.status, l.priority ?? "", l.outcome,
    ownerNameMap[l.assigned_to] ?? (l.assigned_to ? "Unknown" : "Unassigned"),
    OWNER_EMAIL_MAP[l.assigned_to] ?? "",
    l.next_follow_up_at ?? "",
  ]);
  return [headers.join(","), ...rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))].join("\n");
}

// ── Team / User Roles ──

export async function fetchTeamMembers(): Promise<TeamMember[]> {
  const { data: roles, error } = await supabase.from("user_roles").select("*");
  if (error) throw error;

  // Fetch profiles for display names and status
  const { data: profiles } = await supabase.from("profiles" as any).select("*") as any;
  const profileMap: Record<string, { full_name: string; status: string; supervisor_id: string | null }> = {};
  (profiles ?? []).forEach((p: any) => {
    profileMap[p.user_id] = { full_name: p.full_name, status: p.status, supervisor_id: p.supervisor_id ?? null };
  });

  return (roles ?? []).map((r: any) => ({
    id: r.id,
    user_id: r.user_id,
    role: r.role,
    full_name: profileMap[r.user_id]?.full_name,
    status: profileMap[r.user_id]?.status ?? "active",
    supervisor_id: profileMap[r.user_id]?.supervisor_id ?? null,
  }));
}

/**
 * Resolve team member display names from profiles.
 */
export function buildTeamEmailMap(members: TeamMember[], currentUserId: string | undefined, currentUserEmail: string | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  members.forEach((m) => {
    if (m.full_name) {
      map[m.user_id] = m.full_name;
    } else if (m.user_id === currentUserId && currentUserEmail) {
      map[m.user_id] = currentUserEmail;
    }
  });
  return map;
}
