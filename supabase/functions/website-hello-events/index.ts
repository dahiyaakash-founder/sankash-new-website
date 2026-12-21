import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { parseEvent } from "../_shared/website-events.ts";

const empty = (status:number) => new Response(null,{status,headers:{"Cache-Control":"no-store"}});
const env = (k:string) => Deno.env.get(k)?.trim() ?? "";
const maxSize = 16384;
function verified(given:string) {
  const secret = env("MSG91_WEBSITE_HOOK");
  if (secret.length < 32 || secret === env("MSG91_WEBSITE_SERVICE_AGENT") || secret === env("MSG91_AUTHKEY") || secret === env("MSG91_WEBSITE_WIDGET_TOKEN")
      || secret.length !== given.length) return false;
  let different = 0;
  for(let i=0; i<secret.length; i++) different |= secret.charCodeAt(i) ^ given.charCodeAt(i);
  return different === 0;
}
Deno.serve(async req => {
  if (req.method !== "POST") return empty(405);
  if (!verified(req.headers.get("x-sk-website-hook") ?? "")) return empty(403);
  if (!req.body || !/^application\/json(?:;|$)/i.test(req.headers.get("content-type") ?? "")) return empty(415);
  if (Number(req.headers.get("content-length")) > maxSize) return empty(413);
  let body: unknown;
  try {
    const reader = req.body.getReader();
    const decoder = new TextDecoder("utf-8",{fatal:true});
    let raw = "", size = 0;
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      if ((size+=value.byteLength)>maxSize) {await reader.cancel();return empty(413);}
      raw+=decoder.decode(value,{stream:true});
    }
    body=JSON.parse(raw+decoder.decode());
  } catch { return empty(400); }
  const event = parseEvent(body);
  if (!event) return empty(204);
  try {
    const db=createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),
      {auth:{persistSession:false,autoRefreshToken:false}});
    const {error,data} = event.kind === "stop"
      ? await db.rpc("suppress_website_hello",{_phone:event.phone})
      : await db.rpc("website_hello_event",{_phone:event.phone,_provider_id:event.request ?? null,
          _reference:event.reference ?? null,_kind:event.kind});
    // Unknown references do not disclose whether a lead exists.
    return empty(error || (event.kind === "stop" && data !== true) ? 503 : 204);
  } catch { return empty(503); }
});
