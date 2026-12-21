import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { agents, object, positive } from "../_shared/website-hello.ts";
import { confirmedOwner } from "../_shared/website-inbox.ts";

const env = (key:string) => Deno.env.get(key) ?? "";
const headers = {
  "Access-Control-Allow-Origin":"https://www.sankash.in",
  "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods":"POST, OPTIONS",
  "Cache-Control":"no-store, private", "Vary":"Origin",
};
const deny = () => new Response(null,{status:403,headers});

// A reference is a lookup key only. Access requires a valid staff session,
// a fresh approved binding, an open lead and a fresh MSG91 owner lookup.
Deno.serve(async req=>{
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers});
  if(req.method!=="POST" || env("WEBSITE_INBOX_MODE")!=="live" || !env("MSG91_AUTHKEY")
    || env("WEBSITE_CALLBACK_MODE")!=="enabled" || req.headers.get("origin")!==headers["Access-Control-Allow-Origin"]
    || Number(req.headers.get("content-length"))>128) return deny();
  const token=req.headers.get("Authorization")?.match(/^Bearer ([^\s]+)$/)?.[1];
  if(!token) return deny();
  try {
    const db=createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),
      {auth:{persistSession:false,autoRefreshToken:false}});
    const user=await db.auth.getUser(token);
    if(user.error || !user.data.user?.id || user.data.user.is_anonymous) return deny();
    const body:unknown=await req.json();
    if(!object(body) || Object.keys(body).length!==1 || typeof body.reference!=="string" ||
        !/^SK-[0-9A-F]{12}$/.test(body.reference)) return deny();
    const {data,error}=await db.rpc("website_hello_callback",{_staff:user.data.user.id,_ref:body.reference});
    if(error || !object(data) || data.reference!==body.reference || !positive(data.channel) ||
        typeof data.route!=="string" || !Object.hasOwn(agents,data.route)) return deny();
    const route=data.route as keyof typeof agents;
    if(data.agent!==agents[route].id ||
      !await confirmedOwner({route,reference:body.reference},env("MSG91_AUTHKEY"),fetch,data.channel)) return deny();
    const phone=typeof data.phone==="string" && /^[6-9]\d{9}$/.test(data.phone) ? data.phone : null;
    const email=!phone && data.can_view===true && typeof data.email==="string" &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email) ? data.email : null;
    if(!phone && !email) return deny();
    return Response.json({phone,email,source:data.source,destination:data.destination,month:data.month,
      budget:data.budget,lead_id:data.can_view===true ? data.lead_id : null},{headers});
  } catch { return deny(); }
});
