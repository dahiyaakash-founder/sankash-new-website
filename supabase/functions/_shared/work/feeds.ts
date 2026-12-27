// Normaliser for the MSG91 Hello WhatsApp inbox 8102. Read-only and not enabled. Website enquiries are not a source for My work.
import type { Incoming } from "./engine.ts";
import { WHATSAPP } from "./scope.ts";

// MSG91 Hello full WhatsApp inbox. NOT CONNECTED and unverified against a live response: the list endpoint is the one this project already reads
// (GET control.msg91.com/api/v5/hello/tickets/tickets/), and the message fields below must be confirmed on a real read before this is enabled.
export const HELLO_TICKETS = "https://control.msg91.com/api/v5/hello/tickets/tickets/";
export const helloListUrl = (inbox: string, start: number, size = 50) => HELLO_TICKETS + "?" + new URLSearchParams({ type: "open", cc_inboxes: inbox, page_size: String(size), start_from: String(start) });
export type HelloMessage = { id: string; ticket: number; at: string; direction: "in" | "out"; automated?: boolean; phone?: string; name?: string; text?: string; agent_user?: string };
export function helloEvents(m: HelloMessage): Incoming {
  const base = { source: "whatsapp" as const, scope: WHATSAPP.key, id: "wa:" + m.id, at: m.at, thread: "wa:" + m.ticket, text: m.text ?? "" };
  if (m.direction === "in") return { ...base, kind: "message", phone: m.phone, name: m.name };
  return { ...base, kind: m.automated ? "auto_message" : "staff_message", staff_id: m.agent_user };
}
