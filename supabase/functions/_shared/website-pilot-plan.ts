import { acknowledgement, agents, copyFor, object, type Job } from "./website-hello.ts";
import { privateNote } from "./website-brief.ts";

// Keep every customer-facing field on the same allowlist as first contact.
export function pilotPlan(job:Job, lead:unknown, pin:number) {
  if (!object(lead) || !object(lead.metadata_json) || job.action!=="send" ||
      (job.route!=="jaya" && job.route!=="nanci")) throw Error("invalid_pilot");
  const meta=lead.metadata_json;
  job={...job,firstName:typeof lead.full_name==="string" ? lead.full_name : undefined,
    destination:typeof meta.enquiry_destination==="string" ? meta.enquiry_destination : undefined,
    onboarding:lead.lead_source_type==="contact_form" && lead.insurance_flag!==true && meta.website_intent==="agent_onboarding"};
  const note=privateNote(job,pin,lead,true);
  const {payload,integrated_number}=acknowledgement(job);
  const rendered=copyFor(job).text;
  const send={type:"whatsapp",chat_id:pin,message_type:"template",integrated_number,payload,
    content:{text:rendered,attachment:[]},new_state:"open",auto_response:true};
  return {rendered,send,note,owner:agents[job.route].id,ref:job.reference};
}
