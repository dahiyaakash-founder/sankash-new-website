// The only two readers My work has: WhatsApp inbox 8102 and one read-only stream of the owner's connected company mailbox. Fixed in code and
// mirrored by database constraints: no setting, field or fallback adds another inbox, number, channel, website feed or mailbox.
export const WHATSAPP = { key: "whatsapp_8102", inbox: 8102, number: "919289306006" } as const;
export const SOURCES = [
  { key: WHATSAPP.key, kind: "whatsapp", label: "WhatsApp inbox 8102", identity: WHATSAPP.number, shown: "+91 92893 06006" },
  { key: "gmail_stream", kind: "gmail", label: "Company email", identity: null, shown: "One mailbox, read-only" },
] as const;
// Where an email came in. A group address is a cue and a label, never the reason mail is read and never the category it gets.
export const GROUPS = [
  { key: "gmail_insurance", label: "Issuance group", identity: "insurance@sankash.in" },
  { key: "gmail_support", label: "Support group", identity: "support@sankash.in" },
  { key: "gmail_claims", label: "Claims group", identity: "insuranceclaims@sankash.in" },
] as const;
export const DIRECT = "gmail_direct";
export const ORIGINS: { key: string; label: string }[] = [SOURCES[0], ...GROUPS, { key: DIRECT, label: "Direct email" }];
export const fixedSource = (key: string, kind?: string, identity?: string | null) =>
  SOURCES.find((s) => s.key === key && (kind === undefined || (s.kind === kind && s.identity === (identity ?? null)))) ?? null;
export const groupKey = (address: string | undefined | null) =>
  GROUPS.find((s) => s.identity === (address ?? "").trim().toLowerCase())?.key ?? null;

// Which group stamped this copy, from the list identity the group itself adds.
export function groupProof(listId: string | undefined | null): string | null {
  const id = (/^[^<>]*<([^<>]+)>\s*$/.exec(listId ?? "")?.[1] ?? "").trim().toLowerCase();
  return GROUPS.find((s) => id === s.identity.replace("@", "."))?.identity ?? null;
}

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
export type Binding = "ok" | "other_channel" | "other_inbox" | "other_number" | "binding_unidentified" | "binding_conflict";
// Provider evidence on one conversation record, checked against the trusted server constants above. Fails closed.
export function whatsappBinding(c: any): Binding {
  const nested = Array.isArray(c?.inbox_ids) ? c.inbox_ids : [];
  if (c?.origin !== "whatsapp" || nested.some((i: any) => i?.origin !== "whatsapp")) return "other_channel";
  if (nested.length > 1) return "binding_conflict"; // one conversation, one inbox: anything shared is not proof
  const inboxes = new Set([c.inbox_id, ...nested.map((i: any) => i?.inbox_id)].filter((v) => v != null).map(Number));
  const numbers = new Set([c.whatsapp_number, c.integrated_number, c.company_number, ...nested.map((i: any) => i?.integrated_number)].filter((v) => v != null && v !== "").map(digits));
  if (nested.length !== 1 || nested[0].inbox_id == null || !numbers.size) return "binding_unidentified";
  if (inboxes.size > 1 || numbers.size > 1) return "binding_conflict";
  const inbox = inboxes.has(WHATSAPP.inbox), number = numbers.has(WHATSAPP.number);
  if (inbox && number) return "ok";
  if (inbox !== number) return inbox ? "other_number" : "binding_conflict";
  return "other_inbox";
}

const MESSAGE_KINDS = ["message", "staff_message", "auto_message"];
// Last line of defence inside the engine: an event is accepted only from one of the two fixed readers.
// Receipts, briefs, acknowledgements and delivery or read statuses are not messages and never count as a reply.
export function gate(ev: { source: string; kind: string; scope?: string; mailbox?: string; triage?: unknown }): string | null {
  if (ev.source === "whatsapp") return ev.scope !== WHATSAPP.key ? "binding_unverified" : MESSAGE_KINDS.includes(ev.kind) ? null : "not_a_message";
  if (ev.source === "gmail") { const key = ev.mailbox ? groupKey(ev.mailbox) : ev.triage ? DIRECT : null; return !key || ev.scope !== key ? "origin_unverified" : MESSAGE_KINDS.includes(ev.kind) ? null : "not_a_message"; }
  return "out_of_scope_source";
}
// Mirrors the database's generated in_scope column. Older website and unverified records are kept but never shown, counted, reminded or escalated here.
export const caseInScope = (c: { origin: string; website_handoff: boolean; lead_id: string | null; source_key?: string | null }) =>
  ORIGINS.some((o) => o.key === c.source_key) && ["whatsapp", "email"].includes(c.origin) && !c.website_handoff && !c.lead_id;
