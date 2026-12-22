import {object} from "./website-hello.ts";
import {type DeskContext,templateEnabled} from "./website-desk.ts";
import {processInbox} from "./website-inbox.ts";
import {staffCard} from "./website-staff-brief.ts";
import {deliveryTrial} from "./website-v5-trial.ts";
import {accessCheck} from "./website-access-check.ts";
import {reportCheck} from "./website-report-check.ts";

// Only the private identity gets the lead. Failure of a later step never erases
// a verified staff ticket. A failed or uncertain write is always terminal.
export async function deliverLead(ctx:DeskContext, http:typeof fetch=fetch):Promise<boolean> {
  const {env,task,step,key}=ctx;
  const widget=env("MSG91_WEBSITE_WIDGET_TOKEN"), hook=env("MSG91_WEBSITE_HOOK");
  const review=(reason:string)=>step("review",{reason});
  if (!widget || key===widget || !object(task.lead) || typeof task.lead.lead_source_type!=="string")
    return review("bad_staff_config");
  const card=staffCard(task,task.lead,task.pilot);
  const permitted=()=>step("check");
  if (!await permitted()) return false;
  const staff=await processInbox({
    lead_id:task.lead_id,reference:task.reference,route:task.route,lease:task.lease,
    action:"create",source:task.lead.lead_source_type,phone_tail:null,tenure:null,
    mode:"live",channel_id:null, // server-mediated internal ticket, never the old admin-only test
  },key,widget,permitted,http,card);
  if (staff.result!=="assigned" || staff.reason!=="brief_verified" || staff.agent!==task.agent || !staff.channel)
    return review(staff.reason);
  if (!await step("card",{ticket:staff.channel,agent:staff.agent})) return false;
  if (!templateEnabled(ctx)) return step("staff_only",{reason:task.opted?"no_template":"no_opt_in"});
  const namespace=env("MSG91_WEBSITE_TEMPLATE_NAMESPACE");
  if (!/^[0-9a-f]{8}(?:_[0-9a-f]{4}){3}_[0-9a-f]{12}$/i.test(namespace) ||
      hook.length<32 || hook===key || hook===widget) return review("sender_config");
  if (task.pilot && (!(await accessCheck(key,http)).ok || !(await reportCheck(key,http)).ok))
    return review("provider_access");
  // The only POST permitted by this transport is the V5 template, after
  // three empty ticket checks and a locked, single-use daily/24h reservation.
  let reserved=false;
  const guarded:typeof fetch=async(url,opts)=>{
    if (opts?.method==="POST") {
      if (reserved || String(url)!=="https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/" ||
          !await step("reserve_send")) throw Error("no_reservation");
      reserved=true;
    } else if (opts?.method!=="GET") throw Error("wrong_method");
    return http(url,opts);
  };
  const result=await deliveryTrial({...task,channel_id:null,action:"send",namespace},task.lead,key,permitted,guarded);
  if (!reserved || result.result!=="accepted" || !result.provider) return review(result.reason);
  return step("accepted",{provider:result.provider});
}
