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

// Only return exact, single-leaf storage paths bound to this review. Build the
// download address ourselves, never fetch or forward an arbitrary input URL.
export function selectTripFiles(
  project: string, id: string, files: unknown, attachments: LinkedFile[],
  quoteUrl: string | null, attachmentId?: unknown,
): TripFile[] | null {
  if (!uuid(id) || !Array.isArray(files) || files.length < 1 || files.length > 5) return null;
  const owner = attachmentId == null ? null : attachments.find(a => uuid(attachmentId) && a.id === attachmentId);
  if (attachmentId != null && !owner) return null;
  const prefix = new URL(project).origin + "/storage/v1/object/public/";
  const linked: TripFile[] = [];
  for (const input of files) {
    const url = input?.file_url;
    const name = input?.file_name;
    if (typeof url !== "string" || typeof name !== "string" || !name.trim() || name.length > 1024) return null;
    const isQuote = url === quoteUrl && url.startsWith(prefix + "quote-files/");
    const bucket = isQuote ? "quote-files" : "lead-attachments";
    const folder = isQuote ? "" : id + "/";
    const base = prefix + bucket + "/" + folder;
    if (!url.startsWith(base)) return null;
    const leaf = url.slice(base.length);
    if (!/^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,239}$/.test(leaf) || leaf.includes("..")) return null;
    const path = folder + leaf;
    if (!isQuote && !attachments.some(a => a.storage_path === path && (!owner || owner.id === a.id))) return null;
    if (linked.some(item => item.bucket === bucket && item.path === path)) return null;
    linked.push({ bucket, path, name });
  }
  return linked;
}
