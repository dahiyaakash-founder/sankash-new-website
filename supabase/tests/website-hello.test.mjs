// Node 24. These tests never make a network request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { brief, processInbox, confirmedOwner } from "../functions/_shared/website-inbox.ts";
import { processJob, sender, template, generalTemplate, copyFor, acknowledgement } from "../functions/_shared/website-hello.ts";
import { parseEvent as inbound } from "../functions/_shared/website-events.ts";

const job = { lead_id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", lease:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", action:"send", firstName:"Test", destination:"Maldives", phone:"9000000000", route:"jaya", reference:"SK-17BB3D808618", channel_id:null };
const lookup = { ...job, action:"lookup" };
const channel = { origin:"whatsapp", inbox_ids:[{origin:"whatsapp",inbox_id:8102}], id:101, customer_number:"91"+job.phone,
  is_deleted:false, is_blocked:false, assignee_id:null, assignee_type:null, last_message_by:"client",
  last_message:{message:{text:"Hi SanKash, my enquiry is "+job.reference}} };
const owned = { ...channel, assignee_id:630635, assignee_type:"agent" };
const list = (...chat_channels) => ({ chat_channels, total_ticket_count:chat_channels.length });
const accepted = {status:"success",request_id:"synthetic123",hasError:false,errors:null};

function mock(...responses) {
  const calls = [];
  const http = async (url, opts) => {
    calls.push({url:new URL(url), json:opts.body ? JSON.parse(opts.body) : undefined, opts});
    const value=responses.shift();
    if(value instanceof Error) throw value;
    return value instanceof Response ? value : Response.json(value);
  };
  return { calls, http, run: (row=job)=>processJob(row,"fixture",async()=>true,http) };
}

for(const [route,name] of [["jaya","Jaya"],["shibani","Shibani"],["nanci","Nanci"]]) {
  test("a new "+route+" enquiry sends one minimal template and awaits a ticket", async()=>{
    const {calls, run}=mock(list(),accepted);
    const result=await run({...job,route,notes:"private",message:"private",quote_file_url:"secret"});
    assert.deepEqual(result,{result:"accepted",provider:"synthetic123",reason:"await_ticket"});
    assert.equal(calls.length,2);
    assert.equal(calls[0].url.searchParams.get("cc_inboxes"),"65514");
    assert.equal(calls[0].url.searchParams.get("queue"),"91"+job.phone);
    assert.equal(calls[1].opts.method,"POST");
    assert.equal(calls[1].opts.redirect,"error");
    assert.equal(calls[1].url.host,"api.msg91.com");
    assert.equal(calls[1].json.payload.messaging_product,"whatsapp");
    assert.equal(calls[1].json.integrated_number,"919289306006");
    assert.equal(calls[1].json.payload.template.name,route==="jaya"?template:generalTemplate);
    const parts=calls[1].json.payload.template.to_and_components;
    assert.deepEqual(parts.map(x=>x.to),[["91"+job.phone]]);
    assert.deepEqual(Object.values(parts[0].components).map(x=>x.value),route==="jaya" ?
      ["Test","the Maldives"] : ["Test",route==="nanci"?"travel insurance enquiry":"website enquiry",name]);
    assert.doesNotMatch(calls[1].opts.body,/SK-|reference/);
    assert.doesNotMatch(calls[1].opts.body,/private|secret|lead_id|quote_file/);
  });
}

test("no write for ambiguous, wrong inbox, missing owner, mismatched phone, agent or team",async()=>{
  for(const rows of [list(channel,channel), list({...channel,inbox_id:7}),list({...channel,customer_number:"918000000000"}),
    list({...channel,assignee_id:undefined}),list({...channel,assignee_type:"team",assignee_id:1}),
    list({...channel,is_blocked:true}),list({...channel,is_deleted:true}),list({...channel,origin:"mail"}),
    {chat_channels:[],total_ticket_count:3},{success:false,chat_channels:[]},new Response("",{status:403})]){
    const {calls,run}=mock(rows);
    assert.equal((await run()).result,"review");
    assert.equal(calls.length,1);
  }
});
test("an open conversation with a different RM is preserved",async()=>{
  for(const row of [job,lookup]) {
    const {calls,run}=mock(list({...owned,assignee_id:630640}));
    assert.deepEqual(await run(row),{result:"existing",channel:101,agent:630640,reason:"keep_owner"});
    assert.equal(calls.length,1);
  }
});
test("a chat with the intended RM alone does not prove a new lead reached that RM",async()=>{
  const {calls,run}=mock(list({...owned,last_message:{text:"Unrelated query"}}));
  assert.equal((await run(lookup)).result,"existing");
  assert.equal(calls.length,1);
});
test("unknown or rejected sends require review without replay",async()=>{
  for(const value of [new Error("timeout"),{status:"success"},{...accepted,hasError:true},new Response("",{status:429})]){
    const {calls,run}=mock(list(),value);
    assert.equal((await run()).result,"review");
    assert.equal(calls.filter(x=>x.opts.method==="POST").length,1);
  }
});
test("waiting for a reply never resends or invents a ticket",async()=>{
  for(const value of [list(),list({...channel,last_message:{message:"unrelated"}}),new Error("network")]){
    const {calls,run}=mock(value);
    assert.equal((await run(lookup)).result,"waiting");
    assert.equal(calls.length,1);
    assert.equal(calls[0].opts.method,"GET");
  }
});
test("only the matched ticket is assigned, with a second owner check and verified readback",async()=>{
  const {calls,run}=mock(list(channel),list(channel),{message:"Ticket Assigned"},list(owned));
  assert.deepEqual(await run(lookup),{result:"assigned",channel:101,agent:630635,reason:"owner_verified"});
  assert.deepEqual(calls.map(x=>x.opts.method),["GET","GET","PUT","GET"]);
  assert.deepEqual(calls[2].json,{channel:101,type:"chat",assignee_id:630635,assignee_type:"agent"});
});
test("ownership races, lost PUTs, permission failures and missing readback never report success",async()=>{
  for(const responses of [[list(owned)],[list({...channel,id:111})],[list(channel),new Error("timeout")],
    [list(channel),new Response('{"success":true}',{status:403})],[list(channel),{},list(channel)]]){
    const {calls,run}=mock(list(channel),...responses);
    assert.equal((await run(lookup)).result,"review");
    assert.ok(calls.filter(x=>x.opts.method==="PUT").length<=1);
  }
});
test("STOP wins, and the inbound webhook only matches the intended sender",async()=>{
  const result=await mock(list({...owned,last_message:{message:{text:"STOP"}}})).run();
  assert.equal(result.result,"suppressed");
  const body={kind:"website_whatsapp_inbound_v1",customerNumber:"91"+job.phone,integratedNumber:sender,text:" stop "};
  assert.deepEqual(inbound(body),{phone:job.phone,kind:"stop"});
  assert.equal(inbound({...body,integratedNumber:"other"}),null);
  assert.equal(inbound({...body,text:"please do not stop this booking"}),null);
  assert.equal(inbound({...body,kind:"outbound"}),null);
});

test("a customer-initiated chat with the exact enquiry reference is assigned without a template", async()=>{
  const {calls,run}=mock(list(channel),list(channel),{},list(owned));
  assert.deepEqual(await run(),{result:"assigned",channel:101,agent:630635,reason:"inbound_verified"});
  assert.deepEqual(calls.map(x=>x.opts.method),["GET","GET","PUT","GET"]);
  for (const other of [{...channel,last_message_by:"agent"},{...channel,last_message:{text:job.reference+"A"}}]) {
    const test=mock(list(other));
    assert.equal((await test.run()).result,"existing");
    assert.equal(test.calls.length,1);
  }
});
test("a revoked lease or STOP before either write prevents it",async()=>{
  for(const net of [mock(list()),mock(list(channel),list(channel))]) {
    const result=await processJob(job,"test",async()=>false,net.http);
    assert.equal(result.reason,"no_permission");
    assert.ok(net.calls.every(call=>call.opts.method==="GET"));
  }
});

const staffJob = {lead_id:job.lead_id,lease:job.lease,reference:job.reference,route:"jaya",mode:"live",
  action:"create",source:"traveler_emi_enquiry",tenure:"6 months",phone_tail:"0101",channel_id:null};
const chat = {id:177,origin:"chat",customer_name:"SanKash Web SK17BB3D808618",inbox_ids:[{origin:"chat",inbox_id:56619}],
  is_blocked:false,is_deleted:false,assignee_id:null,assignee_type:null};
const assigned = (id=630635) => ({...chat,assignee_id:id,assignee_type:"agent"});
const info={inbox_id:56619,chat_status:1,chatbot_enable:false,bot_id:null,name:"Website Enquiries",teams:[]};
const identity={channels:[],presence_channel:"fixture-presence",uuid:"650000000000000000000001"};
const submitted={success:true,data:{id:177,ticket_id:191}};
const verify={...staffJob,action:"verify",channel_id:177};
function widgetMock(...responses){
  const calls=[];
  const http=async(url,opts)=>{
    const json=opts.body && JSON.parse(opts.body);
    const path=new URL(url);
    calls.push({path,json,opts});
    const next=responses.shift();
    const response=typeof next==="function" ? next(calls) : next;
    if (response instanceof Error) throw response;
    if (response instanceof Response) return response;
    return Response.json(response===identity ? {...identity,customer_name:json.name,unique_id:json.unique_id}:response);
  };
  return {calls,http,run:(row=staffJob,allow=async()=>true)=>processInbox(row,"fixture","widget",allow,http)};
}
for(const [route,id,source,topic] of [
  ["jaya",630635,"traveler_emi_enquiry","Travel Now Pay Later"],
  ["shibani",630640,"agent_quote_review","agent"],
  ["nanci",630633,"insurance_query","insurance"],
  ["shibani",630640,"sandbox_access_request","sandbox"],
]) test("staff ticket for "+source+" before any WhatsApp activity",async()=>{
  const fixture=widgetMock(list(),info,identity,submitted,list(chat),list(chat),{success:true},list(assigned(id)));
  const result=await fixture.run({...staffJob,route,source,message:"private notes",email:"secret@example.com",mobile_number:job.phone});
  assert.deepEqual(result,{result:"assigned",reason:"owner_verified",agent:id,channel:177});
  const {calls}=fixture;
  assert.deepEqual(calls.map(x=>x.opts.method),["GET","GET","POST","POST","GET","GET","PUT","GET"]);
  assert.equal(calls[0].path.searchParams.get("cc_inboxes"),"65737");
  assert.equal(calls[0].path.searchParams.get("queue"),"SK17BB3D808618");
  assert.equal(calls[1].opts.headers.Authorization,"widget");
  assert.equal(calls[2].opts.headers.Authorization,"widget");
  assert.equal(calls[3].opts.headers.Authorization,"widget:"+identity.uuid);
  assert.equal(calls[3].json.type,"widget");
  assert.ok(calls[3].json.content.text.includes(topic));
  assert.ok(calls[3].json.content.text.includes(job.reference));
  assert.match(calls[2].json.unique_id,/^sanweb-/);
  assert.deepEqual(Object.keys(calls[2].json).sort(),["name","unique_id"]);
  assert.deepEqual(calls[6].json,{channel:177,type:"chat",assignee_id:id,assignee_type:"agent"});
  for(const c of calls) {
    assert.equal(c.opts.redirect,"error");
    assert.doesNotMatch(JSON.stringify(c.json??""),/private notes|secret@|9000000000|mailto|recipient|^mail$/);
    assert.ok(!c.path.pathname.includes("whatsapp"));
    if(c.path.hostname==="api.phone91.com") assert.equal(c.opts.headers.authkey,undefined);
    else {assert.equal(c.path.hostname,"control.msg91.com"); assert.equal(c.opts.headers.Authorization,undefined);}
  }
});
const pilot={...staffJob,mode:"pilot"};
const pilotChat={id:177,is_closed:false,assigned_type:"agent",assigned_id:"628583"};
const pilotRead=(changes={})=>calls=>({...identity,unique_id:calls[1].json.unique_id,
  customer_name:calls[1].json.name,channels:[pilotChat],...changes});
test("private pilot uses only the isolated widget, verifies the native rule and never calls the account API",async()=>{
  const f=widgetMock(info,identity,submitted,pilotRead());
  const result=await processInbox(pilot,"","widget",async()=>true,f.http);
  assert.deepEqual(result,{result:"existing",reason:"pilot_admin",channel:177,agent:628583});
  assert.deepEqual(f.calls.map(c=>c.path.pathname),[
    "/widget-info/","/v2/pubnub-channels/list/","/v2/send/","/v2/pubnub-channels/list/"]);
  assert.ok(f.calls.every(c=>c.path.hostname==="api.phone91.com" && !c.opts.headers.authkey));
  assert.deepEqual(f.calls[3].json,{});
  assert.deepEqual(f.calls.map(c=>c.opts.headers.Authorization),[
    "widget","widget","widget:"+identity.uuid,"widget:"+identity.uuid
  ]);
  const body=f.calls[2].json;
  assert.deepEqual(body,{
    type:"widget",message_type:"text",widget_msg_id:pilot.reference,chat_id:null,session_id:null,
    user_data:{},sessionVariables:{},content:{text:brief(pilot),attachment:[]},
    channelDetail:{
      uuid:identity.uuid,unique_id:f.calls[1].json.unique_id,presence_channel:identity.presence_channel,
      customer_name:f.calls[1].json.name,customer_number:null,customer_mail:null,team_id:null,
      new:true,chatInputSubmitted:false,call_enabled:null,country:null,country_iso2:null,
      pseudo_name:null,is_blocked:null
    }
  });
  assert.equal(f.calls[2].json.content.text.split("\n")[0],"INTERNAL TEST · Dummy form · No follow-up");
  assert.match(f.calls[2].json.content.text,/Hi Akash, .*Travel Now Pay Later/);
  assert.doesNotMatch(f.calls[2].json.content.text,/https:|0101|Jaya/);
  assert.ok(!JSON.stringify(f.calls.map(c=>c.json)).includes(pilot.lead_id));
});
test("accept a verified chat ID, never a ticket ID or conflicting identifiers",async()=>{
  for(const data of [{chat_id:177},{id:177,chat_id:177}]) {
    const f=widgetMock(info,identity,{success:true,data},pilotRead());
    assert.deepEqual(await f.run(pilot),{result:"existing",reason:"pilot_admin",channel:177,agent:628583});
  }
  for(const data of [{id:177,chat_id:178},{ticket_id:177},{id:"177"},{id:-1}]) {
    const f=widgetMock(info,identity,{success:true,data});
    assert.equal((await f.run(pilot)).result,"review");
    assert.equal(f.calls.length,3);
  }
});
test("a rejected or uncertain widget send stops the pilot without another write",async()=>{
  for(const status of [401,500]) {
    const f=widgetMock(info,identity,new Response("",{status}));
    assert.deepEqual(await f.run(pilot),{result:"review",reason:"create_unconfirmed"});
    assert.deepEqual(f.calls.map(c=>c.path.pathname),[
      "/widget-info/","/v2/pubnub-channels/list/","/v2/send/"]);
    assert.equal(f.calls[2].opts.headers.Authorization,"widget:"+identity.uuid);
  }
});
test("an unconfirmed or conflicting pilot owner never authorizes a handoff or a second send",async()=>{
  for(const evidence of [new Error("lost"),pilotRead({uuid:"different"}),pilotRead({unique_id:"different"}),
    pilotRead({customer_mail:"contact@example.invalid"}),pilotRead({channels:[]}),pilotRead({channels:[pilotChat,pilotChat]}),
    ...[{assigned_id:630635},{assigned_id:null},{id:911},{is_closed:true},{assigned_type:"team"},
      {assigned_id:["628583"]}].map(x=>pilotRead({channels:[{...pilotChat,...x}]}))]) {
    const f=widgetMock(info,identity,submitted,evidence);
    assert.deepEqual(await f.run(pilot),{result:"review",reason:"pilot_check_owner",channel:177});
    assert.equal(f.calls.filter(c=>c.path.pathname==="/v2/send/").length,1);
    assert.equal(f.calls.some(c=>c.opts.method==="PUT"),false);
  }
  const lost=widgetMock(info,identity,new Error("lost"));
  assert.equal((await lost.run(pilot)).reason,"create_unconfirmed");
  assert.equal(lost.calls.length,3);
  const verifyOnly=widgetMock();
  assert.equal((await verifyOnly.run({...pilot,action:"verify",channel_id:177})).result,"review");
  assert.equal(verifyOnly.calls.length,0);
});
test("pilot rejects another inbox, team, bot, contact or existing chat before a message",async()=>{
  for(const bad of [{name:"Other"},{teams:[1]},{teams:undefined},{bot_id:undefined},{bot_id:12},
    {chatbot_enable:true},{chatbot_enable:undefined},{inbox_id:8102},{chat_status:0},{chat_status:2}]) {
    const f=widgetMock({...info,...bad});
    assert.equal((await f.run(pilot)).reason,"widget_mismatch");
    assert.equal(f.calls.length,1);
  }
  let first;
  for(const changes of [{presence_channel:null},{presence_channel:" "},{is_blocked:true},
    {channels:[pilotChat]},{customer_number:"910000000000"},{customer_mail:"a@example.invalid"}]){
    const f=widgetMock(info,pilotRead({channels:[],...changes}));
    assert.equal((await f.run(pilot)).reason,"identity_mismatch");
    first??=f.calls[1].json.unique_id;
    assert.equal(f.calls[1].json.unique_id,first);
    assert.equal(f.calls.length,2);
  }
  const other=widgetMock(info,identity);
  await other.run({...pilot,lead_id:job.lease},async()=>other.calls.length<2);
  assert.notEqual(other.calls[1].json.unique_id,first);
  assert.equal(other.calls.length,2);
});
test("unknown or conflicting records, bots and permission failures stop writes",async()=>{
  for(const collection of [[list(chat)],[list(chat,chat)],[list(channel)],[list(),{...info,inbox_id:8102}],
    [list(),{...info,chatbot_enable:true}],[list(),info,{...identity,channels:[chat]}],
    [new Response("",{status:403})],[list({...chat,assignee_type:"team",assignee_id:14})]]) {
    const f=widgetMock(...collection);
    assert.equal((await f.run()).result,"review");
    assert.ok(f.calls.every(x=>!x.path.pathname.includes("/send") && x.opts.method!=="PUT"));
  }
  assert.throws(()=>brief({...staffJob,source:"__proto__"}));
  assert.doesNotMatch(brief({...staffJob,tenure:"6 months https://bad.invalid"}),/bad.invalid/);
});
test("later verification cannot submit a second form, steal an owner or select another channel",async()=>{
  for(const [rows,result] of [[list(),"waiting"],[list(assigned(630640)),"existing"],[list({...chat,id:178}),"review"],
    [list({...chat,inbox_ids:[{origin:"chat",inbox_id:5}]}),"review"],[list({...chat,customer_name:"different"}),"review"]]) {
    const f=widgetMock(rows);
    assert.equal((await f.run(verify)).result,result);
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0].opts.method,"GET");
  }
  const f=widgetMock(list(chat),list(assigned(630640)));
  assert.equal((await f.run(verify)).reason,"thread_changed");
  assert.ok(f.calls.every(x=>x.opts.method==="GET"));
});
test("indexing lag schedules only a pinned read. A lost create needs manual review",async()=>{
  const f=widgetMock(list(),info,identity,submitted,list());
  assert.deepEqual(await f.run(),{result:"waiting",reason:"await_inbox",channel:177});
  const g=widgetMock(list(),info,identity,new Error("network"),list());
  assert.equal((await g.run()).reason,"create_unconfirmed");
  assert.equal(g.calls.filter(x=>x.path.pathname==="/v2/send/").length,1);
  assert.equal(g.calls.at(-1).opts.method,"GET");
});
test("stop on lost permission before each external write or unverified owner",async()=>{
  for(const count of [0,1,2]){
    let left=count;
    const f=widgetMock(list(),info,identity,submitted,list(chat),list(chat));
    assert.equal((await f.run(staffJob,async()=>left-->0)).reason,"no_permission");
    assert.equal(f.calls.filter(x=>x.opts.method!=="GET").length,count);
  }
  assert.equal(await confirmedOwner(job,"test",widgetMock(list(assigned())).http),true);
  assert.equal(await confirmedOwner(job,"test",widgetMock(list(assigned(630640))).http),false);
  assert.equal(await confirmedOwner(job,"test",widgetMock(list()).http),false);
});
let handler;
const env={SUPABASE_SERVICE_ROLE_KEY:"website-only",SUPABASE_URL:"https://local.invalid",
  MSG91_WEBSITE_HOOK:"q".repeat(48),MSG91_AUTHKEY:"fixture",MSG91_WEBSITE_WIDGET_TOKEN:"widget",WEBSITE_INBOX_MODE:"pilot"};
const calls=[];
const seen=new Set();
let callbackData=null;
let available=null;
globalThis.Deno={env:{get:name=>env[name]},serve:fn=>{handler=fn;}};
globalThis.fixtureClient=()=>({
  auth:{getUser:async token=>({data:{user:token==="member"?{id:"staff",is_anonymous:false}:null}})},
  rpc:async (name,args)=>{
  calls.push({name,args});
  if (name==="take_website_hello_wake"){
    if (seen.has(args._token)) return {data:false};
    seen.add(args._token);
    return {data:true};
  }
  if(name==="website_hello_callback") return {data:callbackData};
  if(name==="claim_website_inbox") return {data:available};
  if(name==="claim_website_hello") return {data:job};
  return {data:true};
}});
const hooks=registerHooks({resolve(spec,ctx,next) {
  if(spec.startsWith("https://esm.sh/@supabase/")) return {shortCircuit:true,url:"data:text/javascript,export const createClient=globalThis.fixtureClient"};
  return next(spec,ctx);
}});
await import("../functions/website-hello/index.ts");
const dispatch=handler;
await import("../functions/website-hello-callback/index.ts");
const callback=handler;
await import("../functions/website-hello-events/index.ts");
hooks.deregister();
const url="https://local.invalid/functions/v1/website-hello";
const signal=(token)=>dispatch(new Request(url,{method:"POST",headers:{"x-website-dispatch":token},body:"{}"}));
const event=(payload,secret=env.MSG91_WEBSITE_HOOK)=>handler(new Request(url+"-events",{method:"POST",
  headers:{"x-sk-website-hook":secret,"Content-Type":"application/json"},body:JSON.stringify(payload)}));
const inboundMsg={kind:"website_whatsapp_inbound_v1",customerNumber:"91"+job.phone,integratedNumber:sender,text:"Hi "+job.reference};
test("no wake, no key, duplicate wake and pilot mismatch fail closed",async()=>{
  calls.length=0;
  assert.equal((await signal("")).status,403);
  const token=crypto.randomUUID();
  env.WEBSITE_INBOX_MODE="off";
  assert.equal((await signal(token)).status,503);
  assert.equal(calls.length,0);
  env.WEBSITE_INBOX_MODE="pilot";
  available=staffJob;
  assert.equal((await signal(token)).status,204);
  assert.equal((await signal(token)).status,403);
  assert.equal(calls.filter(x=>x.name==="claim_website_inbox").length,1);
  assert.equal(calls.find(x=>x.name==="finish_website_inbox").args._reason,"mode_mismatch");
  assert.equal(calls.some(x=>x.name==="claim_website_hello"),false);
  available=null;
});
test("edge refuses a missing live key and any WhatsApp-enabled private pilot",async()=>{
  const previous={...env};
  calls.length=0;
  try {
    delete env.MSG91_AUTHKEY;
    env.WEBSITE_INBOX_MODE="live";
    assert.equal((await signal(crypto.randomUUID())).status,503);
    env.WEBSITE_INBOX_MODE="pilot";
    env.WEBSITE_HELLO_MODE="live";
    assert.equal((await signal(crypto.randomUUID())).status,503);
    env.WEBSITE_HELLO_MODE="off";
    delete env.MSG91_WEBSITE_WIDGET_TOKEN;
    assert.equal((await signal(crypto.randomUUID())).status,503);
    assert.equal(calls.length,0);
  } finally {delete env.WEBSITE_HELLO_MODE;Object.assign(env,previous);}
});
test("edge runs the private pilot without an account key or customer communications",async()=>{
  const before=globalThis.fetch;
  const key=env.MSG91_AUTHKEY;
  delete env.MSG91_AUTHKEY;
  const f=widgetMock(info,identity,submitted,pilotRead());
  globalThis.fetch=f.http;
  available={...staffJob,mode:"pilot"};
  calls.length=0;
  try {
    const result=await signal(crypto.randomUUID());
    assert.equal(result.status,204);
    assert.equal(await result.text(),"");
    assert.equal(calls.at(-1).name,"finish_website_inbox");
    assert.equal(calls.at(-1).args._agent_id,628583);
    assert.equal(f.calls.filter(c=>c.path.pathname.includes("whatsapp")).length,0);
    assert.equal(calls.some(c=>c.name==="claim_website_hello"),false);
  } finally {globalThis.fetch=before;available=null;env.MSG91_AUTHKEY=key;}
});
test("inbound hook requires an independent secret and ignores unknown senders or unrelated traffic",async()=>{
  calls.length=0;
  assert.equal((await event(inboundMsg,"wrong")).status,403);
  assert.equal((await event({...inboundMsg,text:"x".repeat(20000)})).status,413);
  for(const payload of [{...inboundMsg,integratedNumber:"other"},{...inboundMsg,text:"hello"},
    {...inboundMsg,text:job.reference+" SK-000011112222"},{kind:"sent",...inboundMsg,text:"no"}]) {
    assert.equal((await event(payload)).status,204);
  }
  assert.equal(calls.length,0);
  await event(inboundMsg);
  assert.deepEqual(calls[0].args,{_kind:"reply",_phone:job.phone,_provider_id:null,_reference:job.reference});
  await event({...inboundMsg,text:"STOP"});
  assert.deepEqual(calls[1],{name:"suppress_website_hello",args:{_phone:job.phone}});
});
test("delivery events are limited to the website template and contain no transcripts",async()=>{
  calls.length=0;
  const report={integratedNumber:sender,customerNumber:"91"+job.phone,templateName:template,requestId:"synthetic123",text:"ignored"};
  await event({...report,kind:"sent",templateName:"otp"});
  await event({...report,kind:"unsupported"});
  assert.equal(calls.length,0);
  for (const kind of ["sent","delivered","read","failed"]) {
    await event({...report,kind});
    assert.deepEqual(calls.at(-1),{name:"website_hello_event",args:{_kind:kind,_phone:job.phone,_provider_id:"synthetic123",_reference:null}});
  }
});
test("EMI brief includes destination and month only with constrained input",()=>{
  const text=brief({...staffJob,month:"February",destination:"Maldives"});
  assert.match(text,/Trip to Maldives\nTravel in February/);
  assert.doesNotMatch(brief({...staffJob,destination:"https://evil.example",month:"March\nCALL HOST"}),/evil|CALL HOST/);
  assert.doesNotMatch(brief({...staffJob,mode:"pilot",destination:"Maldives",month:"June"}),/Maldives|June/);
});
test("callback requires staff login, scoped binding and revalidation of the same open ticket",async()=>{
  const prior=globalThis.fetch;
  const req=(token="member",body={reference:job.reference})=>callback(new Request(url+"-callback",{
    method:"POST",headers:{origin:"https://www.sankash.in",Authorization:"Bearer "+token},body:JSON.stringify(body)}));
  calls.length=0;
  try{
    const f=widgetMock(list(assigned(630640)),list({...assigned(),id:99}),list(assigned()));
    globalThis.fetch=f.http;
    assert.equal((await req()).status,403);
    env.WEBSITE_INBOX_MODE="live";
    env.WEBSITE_CALLBACK_MODE="enabled";
    assert.equal((await req("guest")).status,403);
    assert.equal((await req("member",{reference:job.reference,_staff:"someone"})).status,403);
    assert.equal(calls.length,0);
    assert.equal((await req()).status,403);
    assert.equal(f.calls.length,0);
    assert.deepEqual(calls[0].args,{_staff:"staff",_ref:job.reference});
    callbackData={reference:job.reference,route:"jaya",agent:630635,channel:177,phone:job.phone,can_view:false,
      lead_id:"should never leak",email:"private@example.com",notes:"private"};
    assert.equal((await req()).status,403);
    assert.equal((await req()).status,403);
    const result=await req();
    assert.equal(result.status,200);
    assert.match(result.headers.get("cache-control"),/no-store/);
    assert.deepEqual(await result.json(),{phone:job.phone,email:null,lead_id:null});
  }finally{globalThis.fetch=prior;env.WEBSITE_INBOX_MODE="pilot";delete env.WEBSITE_CALLBACK_MODE;callbackData=null;}
});
