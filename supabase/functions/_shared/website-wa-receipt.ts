import { generalTemplate, isStop, object, sender, template } from "./website-hello.ts";

type Report = {
  phone: string;
  kind: "sent" | "delivered" | "read" | "failed" | "button" | "reply";
  request: string | null;
  template: string | null;
  metaId: string | null;
  timestamp: string;
};

const meta = (x: unknown) =>
  typeof x === "string" && /^wamid\.[A-Za-z0-9+/_=-]{6,500}$/.test(x) ? x : null;

function buttonText(value: unknown) {
  if (typeof value === "string" && value.length <= 2048) {
    try { value = JSON.parse(value); } catch { return ""; }
  }
  return object(value) && typeof value.text === "string" ? value.text.trim() : "";
}

// The outbound request ID and the Meta ID in a quoted reply are different.
// Use the separate, authenticated website webhook. Never use caller-provided
// chat IDs, owner IDs, references or display names to link an inbound message.
export function parseV5(body: unknown): Report | {kind:"stop";phone:string} | null {
  if (!object(body) || body.kind !== "website_whatsapp_v5" ||
      String(body.integratedNumber) !== sender) return null;
  const n = String(body.customerNumber).replace(/^\+/,"");
  if (!/^91[6-9]\d{9}$/.test(n)) return null;
  const phone = n.slice(-10);
  const inbound = String(body.direction) === "0";
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const button = buttonText(body.button);
  if (inbound && (isStop(text) || isStop(button))) return {kind:"stop",phone};
  if (typeof body.ts !== "string" ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(body.ts) ||
      !Number.isFinite(Date.parse(body.ts))) return null;
  const timestamp = new Date(body.ts).toISOString();
  if (inbound) {
    const metaId = meta(body.replyMsgId);
    if (!metaId || (body.contentType !== "button" && body.contentType !== "text")) return null;
    if (body.contentType === "button" ? (button || text) !== "Hi" : !text) return null;
    return {phone, kind:body.contentType === "button" ? "button" : "reply",
      metaId, request:null, template:null, timestamp};
  }
  if (String(body.direction) !== "1" ||
      (body.templateName !== generalTemplate && body.templateName !== template)) return null;
  const kind = typeof body.eventName === "string" ? body.eventName.toLowerCase() : "";
  if (kind !== "sent" && kind !== "delivered" && kind !== "read" && kind !== "failed") return null;
  const request = body.requestId;
  if (typeof request !== "string" || !/^[A-Za-z0-9_.:-]{6,64}$/.test(request)) return null;
  return {phone,kind,template:body.templateName,request,metaId:meta(body.uuid),timestamp};
}
