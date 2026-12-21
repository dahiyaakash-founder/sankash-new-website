import {base, object} from "./website-hello.ts";

// Read-only access check for the website worker's three Hello ticket lookups.
// It repeats the request of deliveryTrial (same gateway, path, headers and inbox)
// with one fixed synthetic search value that can match no customer. There is no
// caller input, no lead, no write to the provider and no retry. Only the stage,
// the HTTP status and yes/no shape flags leave this module; never a response
// body, a header, a URL or the key.
export const accessQueue = "SKACCESSCHECK0NOMATCH0A7Q9Z";
export const accessStages = ["open","snooze","close"] as const;

type Count = "zero" | "absent" | "other";
export type AccessStep = {
  stage: typeof accessStages[number];
  status: number | null;
  valid: boolean;
  shape?: {
    json: boolean;
    object: boolean;
    no_error_flags: boolean;
    status_field: "success" | "absent" | "other";
    chat_channels: "empty" | "not_empty" | "missing";
    total_ticket_count: Count;
    total_chat_count: Count;
  };
};
export type AccessResult = { ok: boolean; steps: AccessStep[] };

const count = (value: unknown): Count => value === 0 ? "zero" : value == null ? "absent" : "other";

export async function accessCheck(key: string, http: typeof fetch = fetch): Promise<AccessResult> {
  const steps: AccessStep[] = [];
  if (!key) return { ok: false, steps };
  for (const stage of accessStages) {
    const params = new URLSearchParams({type:stage,cc_inboxes:"65514",queue:accessQueue,page_size:"2",start_from:"0"});
    let res: Response;
    try {
      res = await http(base+"hello/tickets/tickets/?"+params,{method:"GET",
        headers:{authkey:key,"Content-Type":"application/json",Accept:"application/json"},
        redirect:"error",signal:AbortSignal.timeout(4500)});
    } catch {
      steps.push({ stage, status: null, valid: false });
      break;
    }
    const status = Number.isInteger(res.status) && res.status >= 100 && res.status <= 599 ? res.status : null;
    if (!res.ok) {
      steps.push({ stage, status, valid: false });
      break;
    }
    let data: unknown;
    let json = true;
    try { data = await res.json(); } catch { json = false; }
    const row = object(data) ? data : {};
    const channels = Array.isArray(row.chat_channels)
      ? row.chat_channels.length === 0 ? "empty" : "not_empty" : "missing";
    const statusField = row.status == null ? "absent"
      : String(row.status).toLowerCase() === "success" ? "success" : "other";
    const shape = {
      json, object: object(data),
      no_error_flags: row.success !== false && row.hasError !== true && row.errors == null,
      status_field: statusField, chat_channels: channels,
      total_ticket_count: count(row.total_ticket_count),
      total_chat_count: count(row.total_chat_count),
    } as const;
    // Exactly the empty-list rule deliveryTrial applies before it may send.
    const valid = shape.object && shape.no_error_flags && shape.status_field !== "other" &&
      shape.chat_channels === "empty" &&
      (shape.total_ticket_count === "zero" || shape.total_chat_count === "zero") &&
      shape.total_ticket_count !== "other" && shape.total_chat_count !== "other";
    steps.push({ stage, status, valid, shape });
    if (!valid) break;
  }
  return { ok: steps.length === accessStages.length && steps.every(step => step.valid), steps };
}
