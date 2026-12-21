import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { processJob, template, type Job } from "../_shared/website-hello.ts";
import { confirmedOwner, processInbox, type InboxJob } from "../_shared/website-inbox.ts";

const env = (key: string) => Deno.env.get(key)?.trim() ?? "";
const empty = (status: number) => new Response(null,{ status,headers:{"Cache-Control":"no-store"} });
const hash = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest(
  "SHA-256",new TextEncoder().encode(s)))).map(b=>b.toString(16).padStart(2,"0")).join("");

// No public enqueue, caller-chosen lead, destination, URL, provider request or data return.
// DB sets a 60s one-use wake token on an after-insert or the scheduled rescue run.
Deno.serve(async req => {
  if (req.method !== "POST") return empty(405);
  const token = req.headers.get("x-website-dispatch") ?? "";
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(token)) return empty(403);
  const widget = env("MSG91_WEBSITE_WIDGET_TOKEN");
  const mode = env("WEBSITE_INBOX_MODE");
  const wa = env("WEBSITE_HELLO_MODE");
  // Test only the isolated widget and its MSG91 routing rule. The pilot never
  // needs ticket-edit privileges and must not consume customer message jobs.
  const pilot = mode === "pilot" && (!wa || wa === "off");
  const key = mode === "live" ? env("MSG91_AUTHKEY") : "";
  if (!widget || (!pilot && (!key || key === widget))) return empty(503);
  const allowChat = mode === "live" && ["pilot","live"].includes(wa) && env("WEBSITE_HELLO_APPROVED_TEMPLATE") === template
    && env("MSG91_WEBSITE_HOOK").length >= 32 && env("MSG91_WEBSITE_HOOK") !== key &&
    env("MSG91_WEBSITE_HOOK") !== widget;
  try {
    const db = createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),
      {auth:{persistSession:false,autoRefreshToken:false}});
    const rpc = async (name:string, args:Record<string,unknown> = {}) => {
      const {data,error} = await db.rpc(name,args);
      if (error) throw Error("database");
      return data;
    };
    if (await rpc("take_website_hello_wake",{_token:token}) !== true) return empty(403);
    const staff = await rpc("claim_website_inbox") as InboxJob | null;
    if (staff) {
      const lease = { _lead_id:staff.lead_id, _lease:staff.lease };
      if (mode === "live" && staff.mode === mode && staff.source === "traveler_emi_enquiry" &&
          staff.action === "create" && await rpc("website_inbox_permitted",lease) === true) {
        // The leased record is selected by the database. Read only these two fields.
        const {data} = await db.from("leads").select("destination:metadata_json->>enquiry_destination,month:metadata_json->>enquiry_travel_month")
          .eq("id",staff.lead_id).eq("lead_source_type","traveler_emi_enquiry").maybeSingle();
        if(data) { staff.month = data.month; staff.destination = data.destination; }
      }
      const result = mode === staff.mode
        ? await processInbox(staff,key,widget,async()=>await rpc("website_inbox_permitted",lease) === true)
        : {result:"review",reason:"mode_mismatch",channel:null,agent:null};
      if (await rpc("finish_website_inbox",{...lease,_result:result.result,_reason:result.reason,
        _agent_id:result.agent ?? null,_channel_id:result.channel ?? null}) !== true) return empty(503);
    }
    if (!allowChat) return empty(204);
    const job = await rpc("claim_website_hello") as Job | null;
    if (!job) return empty(204);
    const lease = {_lead_id:job.lead_id,_lease:job.lease};
    const pilotOk = wa === "live" || (wa === "pilot" && env("WEBSITE_HELLO_PILOT_HASH") === await hash(job.phone));
    const permitted = async()=>pilotOk && await rpc("website_hello_permitted",lease) === true;
    const finish = (result:string, reason:string, provider?:string, channel?:number, agent?:number) =>
      rpc("finish_website_hello",{...lease,_result:result,_reason:reason,_provider_id:provider ?? null,
        _channel_id:channel ?? null,_agent_id:agent ?? null});
    if (!await permitted()) {
      await finish("review","no_permission");
      return empty(204);
    }
    if (job.action === "send" && !await confirmedOwner(job,key)) {
      await finish("review","no_confirmed_rm");
      return empty(204);
    }
    const matched = await rpc("website_hello_matched",lease) === true;
    const result = await processJob(job,key,permitted,fetch,()=>matched);
    if (result.result === "suppressed") await rpc("suppress_website_hello",{_phone:job.phone});
    const ok = await finish(result.result,result.reason,result.provider,result.channel,result.agent);
    return empty(ok === true || result.result === "suppressed" ? 204 : 503);
  } catch {
    // The lease is reconciled by the DB. Never log request bodies or retry an uncertain POST.
    return empty(503);
  }
});
