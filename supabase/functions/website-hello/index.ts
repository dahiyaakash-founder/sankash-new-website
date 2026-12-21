import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { chosenTemplate, copyFor, template, generalTemplate, type Job } from "../_shared/website-hello.ts";
import { deliveryTrial } from "../_shared/website-v5-trial.ts";
import { accessCheck } from "../_shared/website-access-check.ts";
import { handoff } from "../_shared/website-handoff.ts";
import { reportCheck } from "../_shared/website-report-check.ts";
import { runThread } from "../_shared/website-thread.ts";
import { pilotPlan } from "../_shared/website-pilot-plan.ts";
import { dispatchPinnedPilot } from "../_shared/website-pilot.mjs";
import { processInbox, type InboxJob } from "../_shared/website-inbox.ts";

const env = (key: string) => Deno.env.get(key)?.trim() ?? "";
const empty = (status: number) => new Response(null,{ status,headers:{"Cache-Control":"no-store"} });
const hash = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest(
  "SHA-256",new TextEncoder().encode(s)))).map(b=>b.toString(16).padStart(2,"0")).join("");

// Private access check. The database issues a 60s one-use nonce to a database
// administrator only, and consumes it here before anything else is decided. It
// never reaches job code, reads no request body and returns no provider data.
async function accessProbe(nonce: string, key: string) {
  try {
    const db = createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),
      {auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error} = await db.rpc("take_website_hello_access_check",{_nonce:nonce});
    if (error || data !== true) return empty(403);
  } catch {
    return empty(403);
  }
  if (!key) return empty(503);
  try {
    return new Response(JSON.stringify(await accessCheck(key)),
      {status:200,headers:{"Cache-Control":"no-store","Content-Type":"application/json"}});
  } catch {
    return empty(503);
  }
}

// Private report-lookup check for the pilot. Same single-use administrator authorisation
// as the access check, consumed first. One synthetic read, no job code, no body read.
async function reportProbe(nonce: string, key: string) {
  try {
    const db = createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),
      {auth:{persistSession:false,autoRefreshToken:false}});
    const {data,error} = await db.rpc("take_website_hello_access_check",{_nonce:nonce});
    if (error || data !== true) return empty(403);
  } catch {
    return empty(403);
  }
  if (!key) return empty(503);
  try {
    return new Response(JSON.stringify(await reportCheck(key)),
      {status:200,headers:{"Cache-Control":"no-store","Content-Type":"application/json"}});
  } catch {
    return empty(503);
  }
}

// No public enqueue, caller-chosen lead, destination, URL, provider request or data return.
// DB sets a 60s one-use wake token on an after-insert or the scheduled rescue run.
Deno.serve(async req => {
  if (req.method !== "POST") return empty(405);
  // A request is exactly one of: a dispatch, an access check or a report check.
  const report = req.headers.get("x-website-pilot-report-check");
  if (report !== null && (req.headers.has("x-website-access-check") || req.headers.has("x-website-dispatch") ||
      !/^[0-9a-f]{64}$/.test(report))) return empty(403);
  const check = req.headers.get("x-website-access-check");
  // A request is either a dispatch or an access check, never both.
  if (check !== null && (req.headers.has("x-website-dispatch") || !/^[0-9a-f]{64}$/.test(check))) return empty(403);
  const token = req.headers.get("x-website-dispatch") ?? "";
  if (check === null && report === null && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(token)) return empty(403);
  const widget = env("MSG91_WEBSITE_WIDGET_TOKEN");
  const mode = env("WEBSITE_INBOX_MODE");
  const wa = env("WEBSITE_HELLO_MODE");
  // Test only the isolated widget and its MSG91 routing rule. The pilot never
  // needs ticket-edit privileges and must not consume customer message jobs.
  const pilot = mode === "pilot" && (!wa || wa === "off");
  const key = pilot ? "" : env("MSG91_AUTHKEY");
  const agent = env("MSG91_WEBSITE_SERVICE_AGENT");
  const hook = env("MSG91_WEBSITE_HOOK");
  const approved = [env("WEBSITE_HELLO_APPROVED_TEMPLATE"),env("WEBSITE_HELLO_APPROVED_GENERAL")];
  // A closed conversation must use the V5 template path. An obsolete pin
  // never authorizes a different recipient or an automatic fallback send.
  if (check===null && report===null && wa==="pilot" && env("WEBSITE_HELLO_PILOT_CHAT") &&
      env("WEBSITE_HELLO_PILOT_STATE")==="closed") return empty(503);
  const isolatedChat=mode==="off" && wa==="pilot" && Boolean(env("WEBSITE_HELLO_PILOT_CHAT"))
    && /^[0-9a-f]{64}$/.test(env("WEBSITE_HELLO_PILOT_HASH"))
    && !!agent && agent!==widget && agent!==key && /^\d+$/.test(env("MSG91_WEBSITE_SERVICE_AGENT_ID"));
  const stage=env("WEBSITE_HELLO_TEST_STAGE");
  const probe=stage==="first_contact_delivery" && wa==="pilot" && mode==="off" &&
    !env("WEBSITE_HELLO_PILOT_CHAT") && !agent && !!key && key!==widget &&
    hook.length>=32 && hook!==key && hook!==widget &&
    /^[0-9a-f]{64}$/.test(env("WEBSITE_HELLO_PILOT_HASH"));
  // Only in the delivery-only pilot stage with the inbox off; otherwise no key is passed.
  if (check !== null) return await accessProbe(check, probe ? key : "");
  if (report !== null) return await reportProbe(report, probe ? key : "");
  if (stage && !probe) return empty(503);
  const allowChat = (mode==="live" || mode==="off") && ["pilot","live"].includes(wa)
    && (approved[0]===template || approved[1]===generalTemplate)
    && (isolatedChat || probe || (!!key && !!agent && hook.length>=32 && new Set([key,agent,hook,widget]).size===4));
  const allowWidget = !!widget && (pilot || (mode==="live" && !!key && key!==widget));
  if ((!allowWidget && !allowChat) || (wa && wa !== "off" && !allowChat)) return empty(503);
  try {
    const db = createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),
      {auth:{persistSession:false,autoRefreshToken:false}});
    const rpc = async (name:string, args:Record<string,unknown> = {}) => {
      const {data,error} = await db.rpc(name,args);
      if (error) throw Error("database");
      return data;
    };
    if (await rpc("take_website_hello_wake",{_token:token}) !== true) return empty(403);
    const staff = allowWidget ? await rpc("claim_website_inbox") as InboxJob | null : null;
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
    // The extra pilot authorisation has its own claim, reachable only in the delivery-only stage.
    const job = (await rpc("claim_website_hello") ?? (probe ? await rpc("claim_website_hello_pilot") : null)) as Job | null;
    if (!job) return empty(204);
    const lease = {_lead_id:job.lead_id,_lease:job.lease};
    const pilotOk = wa === "live" || (wa === "pilot" && env("WEBSITE_HELLO_PILOT_HASH") === await hash(job.phone));
    const permitted = async()=>pilotOk && approved.includes(chosenTemplate(job))
      && await rpc("website_thread_permitted",{...lease,_mode:wa}) === true;
    const finish = (result:string, reason:string, provider?:string, channel?:number, agent?:number) =>
      rpc("finish_website_hello",{...lease,_result:result,_reason:reason,_provider_id:provider ?? null,
        _channel_id:channel ?? null,_agent_id:agent ?? null});
    if (!await permitted()) {
      await finish("review","no_permission");
      return empty(204);
    }
    // Only consented website jobs can reach this path. Never create a parallel
    // widget conversation or serialize an arbitrary lead into the customer message.
    const context = await rpc("website_thread_context",{...lease,_mode:wa});
    if (!context?.lead || !context?.receipt) {
      await finish("review","no_context");
      return empty(204);
    }
    // Explicit, server-side pin for a consenting tester who already has a chat.
    // A missing or changed chat is never a reason to compose another message.
    const namespace = env("MSG91_WEBSITE_TEMPLATE_NAMESPACE");
    if(!isolatedChat && !/^[0-9a-f]{8}(?:_[0-9a-f]{4}){3}_[0-9a-f]{12}$/i.test(namespace)){
      await finish("review","invalid_namespace");
      return empty(503);
    }
    job.namespace=namespace;
    const testChat = env("WEBSITE_HELLO_PILOT_CHAT");
    if (wa === "pilot" && testChat) {
      const pin = Number(testChat);
      try {
        const proof = await dispatchPinnedPilot({
          plan:pilotPlan(job,context.lead,pin), pin, mobile:job.phone,
          closed:false,
          operator:Number(env("MSG91_WEBSITE_SERVICE_AGENT_ID")), permitted,
          request:async (path:string,data:Record<string,string>,method:string) => {
            const query = method==="GET" ? "?"+new URLSearchParams(data) : "";
            const res = await fetch("https://api.phone91.com"+path+query,{
              method,redirect:"error",signal:AbortSignal.timeout(4500),
              headers:{"hello-session":agent,"Content-Type":"application/json"},
              body:method==="GET"?undefined:JSON.stringify(data),
            });
            if(!res.ok) throw Error("provider");
            return await res.json();
          },
        });
        if(proof.result==="suppressed") await rpc("suppress_website_hello",{_phone:job.phone});
        const ok = proof.result==="assigned" && "button" in proof && proof.button===true
          ? await finish("assigned","pilot_verified",proof.provider,proof.channel,proof.agent)
          : await finish(proof.result==="suppressed"?"suppressed":"review",proof.reason);
        return empty(ok===true || proof.result==="suppressed" ? 204 : 503);
      } catch {
        await finish("review","pilot_unconfirmed");
        return empty(503);
      }
    }
    // Only a verified Meta reply can stand in for a missing outbound row.
    // Public form metadata never populates the receipt.
    const confirmedReply = job.action==="lookup"
      ? await rpc("website_hello_v5_proof",{...lease,_mode:wa}) : null;
    if (probe) {
      // There is no automatic second send or pilot-to-live promotion.
      if (job.action==="lookup") {
        const issue = context.receipt.delivery==="failed" ? "delivery_failed" :
          confirmedReply ? "handoff_not_enabled" : "";
        const done=await finish(issue ? "review" : "waiting",issue || "await_reply");
        return empty(done===true ? 204 : 503);
      }
      // Insurance pilot handoff: only when the database owner authorised this one job.
      // 'none' leaves everything as before. Anything else must be fully ready, or nothing is sent.
      const later=(globalThis as {EdgeRuntime?:{waitUntil?:(p:Promise<unknown>)=>void}}).EdgeRuntime;
      const arm=await rpc("website_hello_handoff_arm",lease);
      if (arm!=="none" && (arm!=="armed" || typeof later?.waitUntil!=="function" ||
          job.route!=="nanci" || chosenTemplate(job)!==generalTemplate || !approved.includes(generalTemplate))) {
        const held=await finish("review",arm==="armed" ? "handoff_runtime_missing" : "handoff_not_ready");
        return empty(held===true ? 204 : 503);
      }
      const test=await deliveryTrial(job,context.lead,key,permitted);
      const done=await finish(test.result,test.reason,test.provider);
      if (arm==="armed" && done===true && test.result==="accepted" && test.provider) {
        // The saved acceptance stands whatever happens next. This never sends and never changes the response.
        try {
          const acceptedAt=Date.now();
          const guard=await rpc("website_hello_handoff_begin",{_lead_id:job.lead_id,_provider_id:test.provider});
          if (typeof guard==="string" && guard) {
            const own={_lead_id:job.lead_id,_lease:guard};
            const rendered=copyFor({...job,onboarding:false,
              firstName:typeof context.lead.full_name==="string" ? context.lead.full_name : undefined}).text;
            later!.waitUntil!(handoff({phone:job.phone,route:job.route,provider:test.provider,acceptedAt,rendered},key,{
              permitted:async()=>pilotOk && approved.includes(generalTemplate) &&
                await rpc("website_hello_handoff_permitted",own)===true,
              receipt:async(kind,meta,sentAt)=>await rpc("website_hello_handoff_receipt",
                {...own,_kind:kind,_meta:meta,_sent_at:sentAt})===true,
              reply:async(proof,meta,at)=>await rpc("website_hello_handoff_reply",
                {...own,_proof:proof,_meta:meta,_reply_at:at})===true,
              markPut:async channel=>await rpc("website_hello_handoff_mark_put",{...own,_channel_id:channel})===true,
              finish:async(result,reason,channel)=>await rpc("website_hello_handoff_finish",
                {...own,_result:result,_reason:reason,_channel_id:channel ?? null})===true,
              suppress:()=>rpc("suppress_website_hello",{_phone:job.phone}),
            }).catch(()=>undefined));
          }
        } catch { /* The check simply does not start. */ }
      }
      return empty(done===true ? 204 : 503);
    }
    const result = await runThread(job,context.lead,{...context.receipt,confirmedReply},key,agent,wa==="pilot",permitted,
      fetch,Number(env("MSG91_WEBSITE_SERVICE_AGENT_ID")));
    if (result.result === "suppressed") await rpc("suppress_website_hello",{_phone:job.phone});
    const ok = await finish(result.result,result.reason,result.provider,result.channel,result.agent);
    return empty(ok === true || result.result === "suppressed" ? 204 : 503);
  } catch {
    // The lease is reconciled by the DB. Never log request bodies or retry an uncertain POST.
    return empty(503);
  }
});
