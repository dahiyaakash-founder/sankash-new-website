import { isStop, object, sender, template, generalTemplate } from "./website-hello.ts";

type Event = {phone:string; kind:"stop"|"reply"|"sent"|"delivered"|"read"|"failed";
  request?:string; reference?:string};
const id = (s:unknown) => typeof s === "string" && /^[A-Za-z0-9_.:-]{6,64}$/.test(s) ? s : undefined;

// Custom MSG91 webhooks. No unscoped (other sender) opt-outs, transcripts or attachments persisted.
export function parseEvent(body: unknown): Event | null {
  if (!object(body) || String(body.integratedNumber) !== sender) return null;
  const number = String(body.customerNumber).replace(/^\+/,"");
  if (!/^91[6-9]\d{9}$/.test(number)) return null;
  const phone = number.slice(2);
  if (body.kind === "website_whatsapp_inbound_v1") {
    if (typeof body.text !== "string") return null;
    if (isStop(body.text)) return {phone,kind:"stop"};
    const matches = body.text.toUpperCase().match(/\bSK-[A-F0-9]{12}\b/g);
    const reference = matches?.length === 1 ? matches[0] : undefined;
    const request = id(body.replyMsgId);
    if ((matches && matches.length > 1) || (!reference && !request)) return null;
    return {phone,kind:"reply",reference,request};
  }
  if (body.templateName !== template && body.templateName !== generalTemplate) return null;
  const request = id(body.requestId);
  const kind = body.kind;
  if (!request || (kind !== "sent" && kind !== "delivered" && kind !== "read" && kind !== "failed")) return null;
  return {phone,kind,request};
}
