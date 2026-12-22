import { agents, base, object, positive } from "./website-hello.ts";

// The one assignment write for the staff-first website path. Exactly one PUT
// to the documented endpoint for one chat and one mapped agent. It never
// follows a redirect, tries another address or repeats. A positive answer is
// not proof: the caller must read the ticket back before relying on it.
export const assignUrl = base + "hello/ticket-assign/";
const mapped = (id: unknown) => Object.values(agents).some(a => a.id === id);

// Returns "" for a clean, positive HTTP 200, otherwise a short stage code.
// Nothing from the provider's answer is kept, logged or returned.
export async function assignTicket(channel: unknown, agent: unknown, key: string,
  http: typeof fetch = fetch): Promise<string> {
  if (!positive(channel) || !positive(agent) || !mapped(agent) || typeof key !== "string" || !key)
    return "assign_bad_input";
  let text: string, status: number;
  try {
    const res = await http(assignUrl, { method: "PUT", redirect: "manual", signal: AbortSignal.timeout(5000),
      headers: { authkey: key, Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({ channel, type: "chat", assignee_type: "agent", assignee_id: agent }) });
    status = res.status;
    if (res.type === "opaqueredirect" || status === 0 || (status >= 300 && status < 400)) return "assign_redirect";
    if (status !== 200)
      return Number.isInteger(status) && status >= 100 && status <= 599 ? "assign_http_" + status : "assign_http_unknown";
    text = await res.text();
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    return name === "TimeoutError" || name === "AbortError" ? "assign_timeout" : "assign_network";
  }
  let body: unknown;
  try { body = text.length <= 4096 ? JSON.parse(text) : null; } catch { body = null; }
  if (!object(body)) return "assign_bad_json";
  const { success, status: state, message } = body;
  const has = (field: string) => Object.hasOwn(body, field);
  const named = message === "Ticket Assigned";
  const explicit = success === true || state === "success";
  const empty = (x: unknown) => x == null || x === false || (Array.isArray(x) && !x.length) ||
    (object(x) && !Object.keys(x).length);
  if (Object.keys(body).some(k => !["success", "status", "message", "hasError", "errors", "error"].includes(k)) ||
      (has("success") && success !== true) || (has("status") && state !== "success") ||
      !empty(body.hasError) || !empty(body.errors) || !empty(body.error) ||
      (has("message") && !named) || (!explicit && !named)) return "assign_rejected";
  return "";
}

// Read-only confirmation after a clean PUT. At most three reads, only while
// the ticket is still unowned. A different ticket, a lost proof or another
// owner ends it at once. It never writes and never replaces an owner.
export async function ownerReadBack<T extends { id: number; owner: number | null }>(
  read: () => Promise<T | null>, id: number, agent: number, keep: (seen: T) => boolean = () => true,
  pause: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))): Promise<string> {
  for (const ms of [0, 350, 900]) {
    if (ms) await pause(ms);
    const seen = await read();
    if (!seen || seen.id !== id) return "assign_readback_ticket";
    if (!keep(seen)) return "assign_readback_proof";
    if (seen.owner === agent) return "";
    if (seen.owner !== null) return "assign_readback_conflict";
  }
  return "assign_readback_unowned";
}
