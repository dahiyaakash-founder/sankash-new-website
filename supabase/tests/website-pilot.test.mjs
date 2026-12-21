import test from "node:test";
import assert from "node:assert/strict";
import { pilotPlan } from "../functions/_shared/website-pilot-plan.ts";
import { dispatchPinnedPilot } from "../functions/_shared/website-pilot.mjs";
import { agents, sender } from "../functions/_shared/website-hello.ts";

const pin=143, mobile="9000000002", operator=799, channel="fixture";
function exercise(topic,options={}) {
  const tnpl=topic==="tnpl", onboarding=topic==="onboarding";
  const job={action:"send",lead_id:"test",reference:"SK-A01234567890",phone:mobile,route:tnpl?"jaya":"nanci"};
  const lead={id:job.lead_id,full_name:"Test",mobile_number:mobile,
    lead_source_type:tnpl?"traveler_emi_enquiry":"contact_form",insurance_flag:topic==="insurance",
    message:"A question about my enquiry",email:"trial@example.invalid",
    metadata_json:{website_whatsapp:{granted:true,version:"website_enquiry_v1"},
      enquiry_destination:"Maldives",website_intent:onboarding?"agent_onboarding":null}};
  const plan=pilotPlan(job,lead,pin);
  let owner=options.existing ?? (tnpl?agents.nanci.id:agents.jaya.id);
  const rows=[], writes=[];
  let isClosed=Boolean(options.closed);
  const add=m=>rows.unshift({channel,timetoken:Date.now(),id:String(rows.length+1),message:m});
  add({type:"whatsapp",message_type:"button",content:{text:options.stop?"STOP":"Hi"},sender_id:null});
  const request=async(path,data,method)=>{
    if(path==="/v3/pubnub-channels/") {
      if(data.type!==(isClosed?"close":"open") && !(options.extraOpen && data.type==="open"))
        return {total_chat_count:0,chat_channels:[]};
      return {total_chat_count:1,chat_channels:[{id:pin,channel,draft_exist:options.draft}]};
    }
    if(path==="/v3/get-history/")return {success:true,data:{window_expired:!!options.expired,data:rows}};
    if(method==="GET")return {id:pin,channel,origin:"whatsapp",state:isClosed?"close":"open",is_deleted:false,is_blocked:false,
      customer_number:"+91"+mobile,whatsapp_number:sender,assignee_type:"agent",assignee_id:String(owner),
      inbox_ids:[{inbox_id:options.inbox??8102,origin:"whatsapp"}]};
    writes.push(data);
    if(method==="PUT"){
      if(!options.assignmentIgnored)owner=data.assignee_id;
      return {success:true};
    }
    if(data.type==="note"){
      if(!options.noteMissing)add({...data,content:{text:"<p>"+data.content.text.replaceAll("\n","<br />")+"</p>"}});
      owner=operator;
      return {success:true};
    }
    if(isClosed && (data.chat_id!=null || data.to!=="91"+mobile || data.to!==data.payload.to))
      throw Error("missing or mismatched compose recipient");
    if(options.timeout)throw Error("unknown");
    isClosed=false;
    add({...data,sender_id:null,is_auto_response:true,status:options.delivery??"delivered",content:[
      {type:"BODY",text:plan.rendered.replaceAll("\n","<br />")},
      {type:"BUTTONS",buttons:options.noButton?[]:[{type:"QUICK_REPLY",text:"Hi"}]},
    ]});
    if(options.stopAfterSend)add({type:"whatsapp",sender_id:null,message_type:"text",content:{text:"Stop"}});
    owner=operator;
    return {success:"message sent to client",data:{chat_id:pin}};
  };
  return {plan,writes,run:()=>dispatchPinnedPilot({pin,mobile,operator,plan,permitted:async()=>true,
    request,closed:options.closed,delay:async()=>{}})};
}

for (const [topic,kind,label,owner] of [
  ["tnpl","holiday EMI enquiry for the Maldives","TNPL · DIRECT CUSTOMER",agents.jaya],
  ["insurance","travel insurance enquiry","TRAVEL INSURANCE",agents.nanci],
  ["onboarding","agent onboarding enquiry","AGENT ONBOARDING",agents.nanci],
]) test("pinned pilot verifies one private note and final owner for "+topic,async()=>{
  const f=exercise(topic);
  const proof=await f.run();
  assert.equal(proof.reason,"pilot_verified");
  assert.equal(proof.agent,owner.id);
  assert.equal(f.writes.length,3);
  const [send,note,put]=f.writes;
  assert.equal(send.type,"whatsapp");
  assert.equal(send.message_type,"template");
  assert.equal(send.payload.to,"91"+mobile);
  assert.equal(send.to,undefined);
  assert.equal(send.payload.template.to_and_components,undefined);
  assert.equal(send.payload.template.components[0].type,"body");
  assert.ok(f.plan.rendered.includes(kind));
  assert.ok(f.plan.rendered.includes(owner.name));
  assert.ok(f.plan.rendered.includes("\n\nReply STOP"));
  assert.doesNotMatch(f.plan.rendered,/SK-|9000000002|INTERNAL|trial@/);
  assert.equal(note.type,"note");
  assert.ok(note.content.text.includes(label));
  assert.ok(note.content.text.includes("+91"+mobile));
  assert.ok(note.content.text.includes("No call, reply or follow-up"));
  assert.equal(put.assignee_id,owner.id);
  assert.equal((await f.run()).reason,"already_handled");
  assert.equal(f.writes.length,3);
});
test("fail closed on wrong scope, draft, stop, revoked session or private data in customer copy",async()=>{
  for(const o of [{inbox:42},{draft:true},{expired:true},{existing:444},{stop:true}]) {
    const f=exercise("onboarding",o);
    assert.notEqual((await f.run()).result,"assigned");
    assert.equal(f.writes.length,0);
  }
  const f=exercise("insurance");
  f.plan.send.content=f.plan.note.content;
  assert.equal((await f.run()).reason,"invalid_job");
  assert.equal(f.writes.length,0);
});
test("an uncertain send, missing note, missing button or silent assignment failure cannot qualify",async()=>{
  for(const o of [{timeout:true},{noteMissing:true},{stopAfterSend:true},{delivery:"sent"},{assignmentIgnored:true},{noButton:true}]){
    const f=exercise("tnpl",o);
    assert.notEqual((await f.run()).reason,"pilot_verified");
    assert.equal(f.writes.filter(w=>w.type==="whatsapp").length,1);
    if(o.timeout||o.stopAfterSend||o.delivery)assert.equal(f.writes.length,1);
    if(o.noteMissing)assert.equal(f.writes.length,2);
  }
});


test("expired chat uses one approved template compose and checks the unique reopened ticket",async()=>{
  const f=exercise("insurance",{closed:true,expired:true,existing:agents.nanci.id});
  assert.equal((await f.run()).reason,"pilot_verified");
  const [template,note,assign]=f.writes;
  assert.equal(template.chat_id,undefined);
  assert.equal(template.payload.to,"91"+mobile);
  assert.equal(template.to,template.payload.to);
  assert.equal(note.type,"note");
  assert.equal(note.chat_id,pin);
  assert.equal(assign.assignee_id,agents.nanci.id);
});
test("compose refuses a mismatched template destination before any write",async()=>{
  const f=exercise("insurance",{closed:true,expired:true,existing:agents.nanci.id});
  f.plan.send.payload.to="919000000009";
  assert.equal((await f.run()).reason,"invalid_job");
  assert.equal(f.writes.length,0);
});
test("closed-ticket pilot refuses cross-owner, STOP, active reply window or a second ticket",async()=>{
  for(const o of [{existing:agents.jaya.id},{stop:true},{expired:false},{extraOpen:true}]) {
    const f=exercise("insurance",{closed:true,expired:true,existing:agents.nanci.id,...o});
    assert.notEqual((await f.run()).reason,"pilot_verified");
    assert.equal(f.writes.length,0);
  }
});
