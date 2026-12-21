/**
 * Lead attachments service — handles file uploads and attachment records.
 */
import { reviewToken } from "./trip-review-session";
import { supabase } from "@/integrations/supabase/client";

export interface LeadAttachment {
  id: string;
  lead_id: string;
  storage_path: string;
  file_name: string;
  mime_type: string | null;
  file_size: number | null;
  category: string;
  uploaded_by: string | null;
  uploaded_at: string;
  parsed_text_excerpt: string | null;
}

/** Infer attachment category from file context */
function inferCategory(fileName: string, sourceType?: string): string {
  const lower = fileName.toLowerCase();
  if (sourceType?.includes("quote") || lower.includes("quote")) return "quote";
  if (sourceType?.includes("itinerary") || lower.includes("itinerary")) return "itinerary";
  if (lower.includes("screenshot") || lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "screenshot";
  if (lower.endsWith(".pdf")) return "document";
  return "unknown";
}

/** Upload a file to lead-attachments storage and create an attachment record */
export async function uploadLeadAttachment(
  file: File,
  leadId: string,
  options?: { sourceType?: string; uploadedBy?: string | null }
): Promise<LeadAttachment> {
  const token = reviewToken(leadId);
  if (!token && !options?.uploadedBy) throw new Error("Trip session expired");
  const ext = file.name.match(/\.([a-zA-Z0-9]{1,12})$/)?.[1] ?? "bin";
  const storagePath = `${leadId}/${crypto.randomUUID()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from("lead-attachments")
    .upload(storagePath, file);
  if (uploadError) throw uploadError;

  const category = inferCategory(file.name, options?.sourceType);

  const attachmentId = crypto.randomUUID();
  if (token) {
    const { data, error } = await supabase.rpc("register_trip_attachment" as any, {
      _lead_id: leadId, _token: token, _id: attachmentId, _storage_path: storagePath,
      _file_name: file.name, _mime_type: file.type || null, _file_size: file.size, _category: category,
    } as any);
    if (error) throw error;
    if (data !== attachmentId) throw new Error("Upload registration was not confirmed.");
  } else {
    // Staff uploads remain subject to the caller's own row permissions.
    const { error } = await supabase.from("lead_attachments" as any).insert({
      id: attachmentId, lead_id: leadId, storage_path: storagePath, file_name: file.name,
      mime_type: file.type || null, file_size: file.size, category,
      uploaded_by: options?.uploadedBy ?? null,
    } as any);
    if (error) throw error;
  }

  // Log activity (fire-and-forget, no .select() needed)
  await supabase.from("lead_activity" as any).insert({
    lead_id: leadId,
    activity_type: "file_uploaded",
    description: `File uploaded: ${file.name}`,
    new_value: file.name,
    performed_by: options?.uploadedBy ?? null,
  } as any);

  return {
    id: attachmentId,
    lead_id: leadId,
    storage_path: storagePath,
    file_name: file.name,
    mime_type: file.type || null,
    file_size: file.size,
    category,
    uploaded_by: options?.uploadedBy ?? null,
    uploaded_at: new Date().toISOString(),
    parsed_text_excerpt: null,
  } as LeadAttachment;
}

/** Fetch all attachments for a lead */
export async function fetchLeadAttachments(leadId: string): Promise<LeadAttachment[]> {
  const { data, error } = await supabase
    .from("lead_attachments" as any)
    .select("*")
    .eq("lead_id", leadId)
    .order("uploaded_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as LeadAttachment[];
}

// A file reference identifies a row for the analysis service. It is not a link.
export const attachmentRef = (id: string) => "attachment:" + id;

export function quotePath(ref: string, project: string): string | null {
  const historical = new URL(project).origin + "/storage/v1/object/public/quote-files/";
  const path = ref.startsWith("quote:") ? ref.slice(6) :
    ref.startsWith(historical) ? ref.slice(historical.length) : "";
  return /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,239}$/.test(path) && !path.includes("..") ? path : null;
}

export type StaffDocument = { leadId: string; storagePath: string } | { quoteRef: string };

export async function signStaffDocument(doc: StaffDocument, downloadAs?: string) {
  const bucket = "quoteRef" in doc ? "quote-files" : "lead-attachments";
  const path = "quoteRef" in doc ? quotePath(doc.quoteRef, import.meta.env.VITE_SUPABASE_URL)
    : doc.storagePath.startsWith(doc.leadId + "/") &&
      /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,239}$/.test(doc.storagePath.slice(doc.leadId.length + 1)) &&
      !doc.storagePath.includes("..") ? doc.storagePath : null;
  if (!path) throw new Error("Invalid file reference");
  // Always request a fresh link under the logged-in employee's RLS permissions.
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(
    path, 60, downloadAs ? { download: downloadAs } : undefined,
  );
  if (error || !data?.signedUrl) throw new Error("File unavailable");
  return data.signedUrl;
}
