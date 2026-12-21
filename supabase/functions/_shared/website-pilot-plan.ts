import { agents, chosenTemplate, copyFor, sender, object, type Job } from "./website-hello.ts";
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
  const {text:rendered,fields}=copyFor(job);
  // Hello forwards payload to the individual WhatsApp endpoint. The V5
  // bulk API's to_and_components and namespace do not belong in this call.
  const payload={messaging_product:"whatsapp",recipient_type:"individual",to:"91"+job.phone,
    type:"template",template:{name:chosenTemplate(job),language:{code:"en"},components:[
      {type:"body",parameters:fields.map(text=>({type:"text",text}))},
      {type:"button",sub_type:"quick_reply",index:"0",parameters:[{type:"payload",payload:"Hi"}]},
    ]}};
  const content=[
    {type:"BODY",text:rendered.replace(/\n/g,"<br />")},
    {type:"BUTTONS",buttons:[{type:"QUICK_REPLY",text:"Hi"}]},
  ];
  const send={type:"whatsapp",chat_id:pin,message_type:"template",integrated_number:sender,payload,
    content,new_state:"open",auto_response:true};
  return {rendered,send,note,owner:agents[job.route].id,ref:job.reference};
}
