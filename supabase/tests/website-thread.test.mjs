import test from "node:test";
import assert from "node:assert/strict";
import { acknowledgement, copyFor, agents, sender } from "../functions/_shared/website-hello.ts";
import { inspectHistory, runThread } from "../functions/_shared/website-thread.ts";
import { privateNote } from "../functions/_shared/website-brief.ts";

const now=Date.now();
const j={lead_id:"a",lease:"b",action:"lookup",phone:"9000000002",route:"jaya",firstName:"Test",
  destination:"Maldives",reference:"SK-0123456789AB",channel_id:null};
const lead={id:j.lead_id,full_name:"Test",mobile_number:j.phone,lead_source_type:"traveler_emi_enquiry",
  metadata_json:{website_whatsapp:{granted:true,version:"website_enquiry_v1"},enquiry_destination:"Maldives",
  enquiry_travel_month:"February",enquiry_budget_label:"₹1–2 lakh",enquiry_trip_amount:150000}};
const receipt={created_at:new Date(now-5000).toISOString(),accepted_at:new Date(now).toISOString(),delivery:"delivered",provider_id:"fixture-1"};
const channel={id:1001,channel:"test",origin:"whatsapp",whatsapp_number:sender,customer_number:"+91"+j.phone,
  is_blocked:false,is_deleted:false,state:"open",inbox_ids:[{origin:"whatsapp",inbox_id:8102}],draft_exist:false};
const allow=async()=>true;
const row=(m,time=now)=>({channel:"test",timetoken:time,message:{type:"whatsapp",...m}});
const reply=row({message_type:"text",sender_id:null,content:{text:"Hi"}},now+2000);
const ack=(job=j)=>row({message_type:"template",content:[{type:"BODY",text:copyFor(job).text}],status:"delivered"});
const history=(...rows)=>({success:true,data:{window_expired:false,data:rows}});

test("the customer sees one action, no reference, no loan details, and a spaced opt-out",()=>{
  assert.equal(copyFor(j).text,"Hi Test 👋\n\nWe’ve received your holiday EMI enquiry for the Maldives.\n\n*Reply Hi* to discuss your EMI options with Jaya right here.\n\nReply STOP to opt out.");
  const unsafe={...j,firstName:"A\nSTOP",destination:"https://example.com/SK-0123456789AB"};
  assert.doesNotMatch(JSON.stringify(acknowledgement(unsafe)),/https|SK-|STOP|1,50,000/);
  assert.match(copyFor(unsafe).text,/Hi there/);
  assert.equal(privateNote(j,1001,lead,true).type,"note");
  assert.throws(()=>privateNote(j,1001,{...lead,mobile_number:"9999999999"},false));
  assert.throws(()=>privateNote(j,1001,{...lead,metadata_json:{}},false));
});

test("Hi is bound to the delivered template. A WhatsApp business echo is never a customer reply",()=>{
  const read=(rows,r=receipt)=>inspectHistory(j,r,"test",history(...rows));
  assert.equal(read([reply,ack()]).replied,true);
  assert.equal(read([reply]).hasReference,false);
  assert.equal(read([reply,ack()],{...receipt,provider_id:null}).hasReference,false);
  assert.equal(read([reply,ack()],{...receipt,delivery:"sent"}).hasReference,false);
  assert.equal(read([reply,ack()],{...receipt,accepted_at:new Date(now-200000).toISOString()}).hasReference,false);
  assert.equal(read([reply,ack({...j,destination:"France"})]).hasReference,false);
  assert.equal(read([row({...reply.message,is_echo_message:true},now+2000),ack()]).replied,false);
  assert.throws(()=>read([ack(),ack()]));
  assert.throws(()=>read([{...ack(),channel:"another"}]));
});

function fixture({job=j,owner=null,existing=false,conflict={},stop=false,delayed=false,fail=false,missing=false,empty=false,composer=null}={}){
  const writes=[];
  let posted=existing;
  const http=async(url,options)=>{
    const path=new URL(url).pathname;
    const data=options.body && JSON.parse(options.body);
    if(path.startsWith("/api/")) {
      assert.equal(options.headers["hello-session"],undefined);
      assert.equal(options.headers.authkey,"v5");
    } else {
      assert.equal(options.headers.authkey,undefined);
      assert.equal(options.headers["hello-session"],"service");
    }
    if(path==="/v3/pubnub-channels/")return Response.json({chat_channels:empty?[]:[channel],total_chat_count:empty?0:1});
    if(path==="/v3/pubnub-channels/1001" && options.method==="PUT"){
      assert.deepEqual(Object.keys(data).sort(),["assignee_id","assignee_type"]);
      assert.equal(data.assignee_type,"agent");
      owner=data.assignee_id;
      writes.push({...data,channel:1001});
      return Response.json({success:true});
    }
    if(path==="/v3/pubnub-channels/1001")return Response.json({...channel,assignee_id:owner?String(owner):null,
      assignee_type:owner?"agent":null,...conflict});
    if(path==="/v3/get-history/") {
      assert.equal(data.channel,"test");
      const delivered=ack(job);
      delivered.message.sender_id=composer;
      const rows=[reply,...(delayed?[]:[delivered])];
      if(stop)rows.unshift(row({...reply.message,content:{text:"STOP"}}));
      if(posted)rows.unshift(row({type:"note",content:{text:"WEBSITE LEAD "+job.reference}}));
      return Response.json(history(...rows));
    }
    writes.push(data);
    if(path==="/api/v5/whatsapp/whatsapp-outbound-message/bulk/")return Response.json({status:"success",request_id:"fixture-1"});
    if(path==="/v2/send/" && data.type==="note") {
      if(fail)throw Error("uncertain");
      posted=!missing;
      return Response.json({success:true});
    }
    throw Error("unexpected HTTP");
  };
  return {http,writes};
}

test("a new opted-in enquiry sends only the v2 template, no widget, and waits for proof",async()=>{
  const f=fixture({empty:true});
  const r=await runThread({...j,action:"send"},lead,{created_at:receipt.created_at},"v5","service",true,allow,f.http);
  assert.equal(r.result,"accepted");
  assert.deepEqual(f.writes,[acknowledgement(j)]);
});

for (const route of ["jaya","nanci","shibani"]) test("one verified WhatsApp assignment and one private brief for "+route,async()=>{
  const job={...j,route};
  const f=fixture({job});
  const data=route==="jaya" ? lead : {...lead,lead_source_type:"contact_form",insurance_flag:route==="nanci",
    email:"test@example.invalid",message:"Please get in touch"};
  const r=await runThread(job,data,receipt,"v5","service",true,allow,f.http);
  assert.equal(r.result,"assigned");
  assert.equal(r.agent,agents[route].id);
  assert.equal(f.writes.length,2);
  const [assignment,note]=f.writes;
  assert.equal(assignment.assignee_id,agents[route].id);
  assert.equal(note.type,"note");
  assert.equal(note.chat_id,assignment.channel);
  assert.ok(note.content.text.includes(job.reference));
  assert.ok(note.content.text.includes("+91"+job.phone));
  if(route==="jaya")for(const field of ["TNPL · DIRECT CUSTOMER","Maldives","1,50,000","February","No call"]) assert.ok(note.content.text.includes(field));
  else assert.match(note.content.text,/test@example.invalid/);
  if(route==="nanci")assert.match(note.content.text,/TRAVEL INSURANCE/);
  assert.equal((await runThread(job,data,receipt,"v5","service",true,allow,f.http)).result,"assigned");
  assert.equal(f.writes.length,2);
});

test("no incorrect or duplicate writes after conflict, stop, lost permission or unconfirmed note",async()=>{
  for(const state of [{owner:630633},{conflict:{whatsapp_number:"other"}},{conflict:{inbox_ids:[]}},
    {delayed:true},{conflict:{is_blocked:true}},{stop:true},{conflict:{customer_number:"919000000000"}}]){
    const f=fixture(state);
    const r=await runThread(j,lead,receipt,"v5","service",true,allow,f.http);
    assert.notEqual(r.result,"assigned");
    assert.equal(f.writes.length,0);
  }
  for(const state of [{fail:true},{missing:true}]){
    const f=fixture({...state,owner:agents.jaya.id});
    assert.equal((await runThread(j,lead,receipt,"v5","service",true,allow,f.http)).reason,"note_unconfirmed");
    assert.equal(f.writes.length,1);
  }
  const f=fixture();
  assert.equal((await runThread(j,lead,receipt,"v5","service",true,async()=>false,f.http)).reason,"no_permission");
  assert.equal(f.writes.length,0);
});

test("an existing Jaya conversation is pinned for a new consented acknowledgement, with no ticket creation",async()=>{
  const f=fixture({owner:agents.jaya.id});
  const r=await runThread({...j,action:"send"},lead,{created_at:receipt.created_at},"v5","service",true,allow,f.http);
  assert.equal(r.result,"accepted");
  assert.equal(r.channel,1001);
  assert.deepEqual(f.writes,[acknowledgement(j)]);
  const delayed=fixture({owner:agents.jaya.id});
  const pending=await runThread(j,lead,{...receipt,delivery:"sent"},"v5","service",true,allow,delayed.http);
  assert.equal(pending.result,"waiting");
  assert.equal(delayed.writes.length,0);
});

test("matches Hello HTML line breaks, ignores a business echo and recognizes the Hi button",()=>{
  const template=ack();
  template.message.content[0].text=copyFor(j).text.replaceAll("\n","<br />");
  template.message.content.push({type:"BUTTONS",buttons:[{text:"Hi",type:"QUICK_REPLY"}]});
  const h=history(row({...reply.message,message_type:"button"},now+2000),template);
  assert.equal(inspectHistory(j,receipt,"test",h).replied,true);
});

test("only the configured service composer can give up automatic ownership",async()=>{
  for (const [owner,composer,configured,expected] of [
    [777,777,777,true],[777,777,undefined,false],[777,778,777,false],
    [778,777,777,false],[agents.nanci.id,agents.nanci.id,agents.nanci.id,false],
  ]) {
    const f=fixture({owner,composer});
    const r=await runThread(j,lead,receipt,"v5","service",true,allow,f.http,configured);
    assert.equal(r.result,expected?"assigned":"existing");
    assert.equal(f.writes.length,expected?2:0);
  }
});

for (const [topic,expected,owner,label] of [
  ["tnpl","the Maldives",agents.jaya,"TNPL · DIRECT CUSTOMER"],
  ["insurance","travel insurance enquiry",agents.nanci,"TRAVEL INSURANCE"],
  ["onboarding","agent onboarding enquiry",agents.nanci,"AGENT ONBOARDING"],
]) test("first contact, receipt and assignment for "+topic+" without a pilot pin",async()=>{
  const namespace="aaaaaaaa_bbbb_cccc_dddd_eeeeeeeeeeee";
  const job={...j,namespace,route:topic==="tnpl"?"jaya":"nanci"};
  const data=topic==="tnpl"?lead:{...lead,lead_source_type:"contact_form",insurance_flag:topic==="insurance",
    metadata_json:{website_whatsapp:lead.metadata_json.website_whatsapp,
      website_intent:topic==="onboarding"?"agent_onboarding":null}};
  const empty=fixture({empty:true});
  const accepted=await runThread({...job,action:"send"},data,{created_at:receipt.created_at},"v5","service",false,allow,empty.http);
  assert.equal(accepted.result,"accepted");
  assert.equal(empty.writes.length,1);
  const outbound=empty.writes[0].payload;
  assert.equal(outbound.messaging_product,"whatsapp");
  assert.equal(outbound.template.namespace,namespace);
  assert.equal(outbound.template.to_and_components.length,1);
  const fields=outbound.template.to_and_components[0];
  assert.deepEqual(fields.to,["91"+job.phone]);
  assert.equal(fields.components.body_2.value,expected);
  if(topic!=="tnpl")assert.equal(fields.components.body_3.value,"Nanci");
  const after=fixture({job:{...job,onboarding:topic==="onboarding"}});
  const r=await runThread(job,data,receipt,"v5","service",false,allow,after.http);
  assert.equal(r.result,"assigned");
  assert.equal(r.agent,owner.id);
  assert.equal(after.writes.length,2);
  assert.equal(after.writes[0].assignee_id,owner.id);
  assert.equal(after.writes[1].type,"note");
  assert.ok(after.writes[1].content.text.includes(label));
  assert.doesNotMatch(after.writes[1].content.text,/INTERNAL TEST/);
});

