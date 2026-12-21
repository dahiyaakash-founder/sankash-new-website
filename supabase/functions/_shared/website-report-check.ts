import { base, object } from "./website-hello.ts";

// Read-only permission check for the pilot's delivery report lookup. One GET for a fixed
// synthetic request ID that belongs to no message, on today's IST day. There is no caller
// input, no job, no lead, no write and no retry. Only the HTTP status and yes/no shape
// flags leave this module; never a response body, a row, a header, a URL or the key.
export const reportProbeId = "5ca1ab1e" + "0".repeat(20) + "0a7f";

export type ReportCheck = {
  ok: boolean;
  status: number | null;
  shape?: {
    json: boolean;
    object: boolean;
    no_error_flags: boolean;
    status_field: "success" | "absent" | "other";
    rows: "empty" | "not_empty" | "missing";
  };
};

export async function reportCheck(key: string, http: typeof fetch = fetch, now: () => number = Date.now): Promise<ReportCheck> {
  if (!key) return { ok: false, status: null };
  const day = new Date(now() + 19800000).toISOString().slice(0, 10);
  const params = new URLSearchParams({ requestId: reportProbeId, startDate: day, endDate: day, limit: "1", fields: "requestId" });
  let res: Response;
  try {
    res = await http(base + "report/logs/wa?" + params, { method: "GET",
      headers: { authkey: key, "Content-Type": "application/json", Accept: "application/json" },
      redirect: "error", signal: AbortSignal.timeout(4500) });
  } catch {
    return { ok: false, status: null };
  }
  const status = Number.isInteger(res.status) && res.status >= 100 && res.status <= 599 ? res.status : null;
  if (!res.ok) return { ok: false, status };
  let data: unknown;
  let json = true;
  try { data = await res.json(); } catch { json = false; }
  const body = object(data) ? data : {};
  const list = Array.isArray(body.data) ? body.data
    : object(body.data) && Array.isArray(body.data.data) ? body.data.data : null;
  const shape = {
    json, object: object(data),
    no_error_flags: body.success !== false && body.hasError !== true && body.errors == null,
    status_field: body.status == null ? "absent" : String(body.status).toLowerCase() === "success" ? "success" : "other",
    rows: list === null ? "missing" : list.length === 0 ? "empty" : "not_empty",
  } as const;
  // Permission is shown only by a well-formed, error-free and empty list.
  const ok = shape.object && shape.no_error_flags && shape.status_field !== "other" && shape.rows === "empty";
  return { ok, status, shape };
}
