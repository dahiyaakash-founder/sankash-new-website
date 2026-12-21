import { uuid } from "./trip-access.ts";

interface LinkedFile {
  id: string;
  storage_path: string;
}

export interface TripFile {
  bucket: "lead-attachments" | "quote-files";
  path: string;
  name: string;
}

// Both addresses appear on historical SanKash leads. Resolve only the object
// name, then always read from this project's private bucket under staff RLS.
export function quotePath(ref: string, project: string): string | null {
  const origins = [
    new URL(project).origin,
    "https://getrckogktmhklqtsjmu.supabase.co",
    "https://c--1a153cfa-0f25-4006-8564-64fa3ad6a462-prod.lovable.cloud",
  ];
  const prefix = origins.map(origin => origin + "/storage/v1/object/public/quote-files/")
    .find(value => ref.startsWith(value));
  const leaf = ref.startsWith("quote:") ? ref.slice(6) : prefix ? ref.slice(prefix.length) : "";
  return /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,239}$/.test(leaf) && !leaf.includes("..") ? leaf : null;
}

// Input identifiers never become network destinations. Resolve an attachment
// against the rows of this lead. Only staff may use the legacy quote fallback.
export function selectTripFiles(
  project: string, id: string, files: unknown, attachments: LinkedFile[],
  staffQuote: string | null, attachmentId?: unknown,
): TripFile[] | null {
  if (!uuid(id) || !Array.isArray(files) || !files.length || files.length > 5) return null;
  const prefix = new URL(project).origin + "/storage/v1/object/public/";
  const linked: TripFile[] = [];
  for (const input of files) {
    const ref = input?.file_url;
    const name = input?.file_name;
    if (typeof ref !== "string" || typeof name !== "string" || !name.trim() || name.length > 1024) return null;
    let bucket: TripFile["bucket"] = "lead-attachments";
    let path: string;
    if (staffQuote && ref === staffQuote && attachmentId == null) {
      bucket = "quote-files";
      const quote = quotePath(ref, project);
      if (!quote) return null;
      path = quote;
    } else {
      const row = attachments.find(a => uuid(a.id) && (ref === "attachment:" + a.id ||
        ref === prefix + "lead-attachments/" + a.storage_path));
      if (!row || (attachmentId != null && attachmentId !== row.id)) return null;
      path = row.storage_path;
      if (!path.startsWith(id + "/")) return null;
    }
    const leaf = bucket === "quote-files" ? path : path.slice(id.length + 1);
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,239}$/.test(leaf) || leaf.includes("..")) return null;
    if (linked.some(item => item.bucket === bucket && item.path === path)) return null;
    linked.push({ bucket, path, name });
  }
  return linked;
}
