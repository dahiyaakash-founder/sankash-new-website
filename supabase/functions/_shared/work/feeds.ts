// Normalisers for the website feed and the MSG91 Hello WhatsApp inbox. Read-only. Neither is enabled.
import type { Incoming } from "./engine.ts";

export type WebsiteRow = { lead_id: string; created_at: string; source_type: string; owner_id: string | null; name: string | null; phone: string | null; email: string | null;
  origin_hint: string | null; reference: string | null; opted_in: boolean | null; accepted_at: string | null; brief_at: string | null; reply_at: string | null; wa_ticket: number | null; phase: string | null; message?: string | null; insurance?: boolean | null };
// One saved enquiry becomes one case. The later brief, provider acceptance and reply are separate facts with their own times;
// acceptance is not delivery, and neither is a customer reply or human contact. origin_hint is an unverified label only.
export function websiteEvents(r: WebsiteRow): Incoming[] {
  const base = { source: "website" as const, lead_id: r.lead_id };
  const thread = r.wa_ticket ? "wa:" + r.wa_ticket : undefined;
  const out: Incoming[] = [{ ...base, id: `lead:${r.lead_id}`, at: r.created_at, kind: "enquiry", name: r.name ?? undefined, phone: r.phone ?? undefined, email: r.email ?? undefined,
    source_type: r.source_type, owner_id: r.owner_id, verified_refs: r.reference ? [r.reference] : [], origin_hint: r.origin_hint ?? undefined, text: r.message || (r.insurance ? "Travel insurance enquiry" : "") }];
  if (r.brief_at) out.push({ ...base, id: `lead:${r.lead_id}:brief`, at: r.brief_at, kind: "brief_verified" });
  if (r.accepted_at && r.opted_in) out.push({ ...base, id: `lead:${r.lead_id}:accepted`, at: r.accepted_at, kind: "ack_accepted", thread });
  if (r.reply_at && thread) out.push({ ...base, id: `lead:${r.lead_id}:reply`, at: r.reply_at, kind: "message", thread, phone: r.phone ?? undefined, name: r.name ?? undefined, text: "" });
  return out;
}

// MSG91 Hello full WhatsApp inbox. NOT CONNECTED and unverified against a live response: the list endpoint is the one this project already reads
// (GET control.msg91.com/api/v5/hello/tickets/tickets/), and the message fields below must be confirmed on a real read before this is enabled.
export const HELLO_TICKETS = "https://control.msg91.com/api/v5/hello/tickets/tickets/";
export const helloListUrl = (inbox: string, start: number, size = 50) => HELLO_TICKETS + "?" + new URLSearchParams({ type: "open", cc_inboxes: inbox, page_size: String(size), start_from: String(start) });
export type HelloMessage = { id: string; ticket: number; at: string; direction: "in" | "out"; automated?: boolean; phone?: string; name?: string; text?: string; agent_user?: string };
export function helloEvents(m: HelloMessage): Incoming {
  const base = { source: "whatsapp" as const, id: "wa:" + m.id, at: m.at, thread: "wa:" + m.ticket, text: m.text ?? "" };
  if (m.direction === "in") return { ...base, kind: "message", phone: m.phone, name: m.name };
  return { ...base, kind: m.automated ? "auto_message" : "staff_message", staff_id: m.agent_user };
}
