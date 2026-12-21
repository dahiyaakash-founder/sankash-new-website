import {base, object, processJob, type Job, type Outcome} from "./website-hello.ts";
import {briefText} from "./website-brief.ts";

// Optional first-contact delivery rehearsal. No staff identity is used.
// The caller must first check pilot mode, the exact phone hash, a fresh
// consented lease and the template allowlist. Never write to any Hello ticket.
export async function deliveryTrial(job:Job, lead:unknown, key:string,
  permitted:()=>Promise<boolean>, http:typeof fetch=fetch):Promise<Outcome> {
  const review=(reason:string):Outcome=>({result:"review",reason});
  if (!key || job.action!=="send" || job.channel_id!=null || !job.namespace ||
      !["jaya","nanci"].includes(job.route) || !object(lead) ||
      !object(lead.metadata_json) || !await permitted()) return review("no_permission");
  const meta=lead.metadata_json;
  const outbound={...job,
    firstName:typeof lead.full_name==="string" ? lead.full_name : undefined,
    destination:typeof meta.enquiry_destination==="string" ? meta.enquiry_destination : undefined,
    onboarding:lead.lead_source_type==="contact_form" && lead.insurance_flag!==true &&
      meta.website_intent==="agent_onboarding"};
  try { briefText(outbound,lead,true); } catch { return review("brief_mismatch"); }
  return await processJob(outbound,key,permitted,http,()=>false,async()=>{
    for(const type of ["open","snooze","close"]){
      const params=new URLSearchParams({type,cc_inboxes:"65514",queue:"91"+job.phone,page_size:"2",start_from:"0"});
      const res=await http(base+"hello/tickets/tickets/?"+params,{method:"GET",
        headers:{authkey:key,"Content-Type":"application/json",Accept:"application/json"},
        redirect:"error",signal:AbortSignal.timeout(4500)});
      if(!res.ok) throw Error("permission");
      const data:unknown=await res.json();
      if(!object(data) || data.success===false || data.hasError===true || data.errors!=null ||
        (data.status!=null && String(data.status).toLowerCase()!=="success") ||
        !Array.isArray(data.chat_channels) || data.chat_channels.length!==0 ||
        (data.total_ticket_count!==0 && data.total_chat_count!==0) ||
        (data.total_ticket_count!=null && data.total_ticket_count!==0) ||
        (data.total_chat_count!=null && data.total_chat_count!==0)) throw Error("ambiguous_match");
    }
    return null;
  });
}
