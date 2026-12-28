// Invented WhatsApp conversations behind a fake provider. Any request outside the three fixed read-only ones fails the test.
import { helloAllowed, type HelloHttp } from "../../../supabase/functions/_shared/work/hello";
export type Chat = { id: number; detail?: Record<string, unknown>; list?: Record<string, unknown>; rows?: Record<string, unknown>[] };
let n = 0;
export const row = (at: string | number, message: Record<string, unknown>) => ({ id: "row" + ++n, company_id: 596212, timetoken: typeof at === "number" ? at : Date.parse(at), message: { type: "whatsapp", message_type: "text", ...message } });
export const said = (at: string | number, text: string) => row(at, { content: { text } });
export function provider(chats: Chat[], o: { status?: number } = {}) {
  const calls: string[] = [];
  const http: HelloHttp = async (url, init) => {
    if (init.redirect !== "error" || !helloAllowed(init.method, url, init.body)) throw new Error("unexpected request");
    calls.push(init.method + " " + url.replace("https://api.phone91.com", ""));
    if (o.status) return Response.json({ message: "refused" }, { status: o.status });
    if (url.includes("?")) return Response.json({ chat_channels: url.includes("type=open") ? chats.map((c) => ({ id: c.id, channel: "ch-" + c.id, origin: "whatsapp", inbox_ids: [{ inbox_id: 8102, origin: "whatsapp" }], last_message: { text: "PREVIEW ONLY" }, ...c.list })) : [] });
    if (init.method === "POST") { const { channel } = JSON.parse(init.body!), c = chats.find((x) => "ch-" + x.id === channel)!; return Response.json({ success: true, data: { data: (c.rows ?? []).map((r) => ({ channel, ...r })) } }); }
    const id = Number(url.split("/").pop());
    return Response.json({ id, channel: "ch-" + id, origin: "whatsapp", whatsapp_number: "+919289306006", customer_number: "9000000001", customer_name: "Skyline Travels", is_deleted: false, is_blocked: false,
      inbox_ids: [{ inbox_id: 8102, origin: "whatsapp" }], assignee_id: null, assignee_type: null, ...chats.find((c) => c.id === id)?.detail });
  };
  return { http, calls };
}
