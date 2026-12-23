// Node 24. No network, keys or real people.
import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {agents,copyFor,generalTemplate,template,sender} from "../functions/_shared/website-hello.ts";
import {runWake} from "../functions/_shared/website-desk.ts";
import {deliverLead} from "../functions/_shared/website-intake.ts";
import {routeReply} from "../functions/_shared/website-reply-job.ts";
import {staffCard,pilotRequest} from "../functions/_shared/website-staff-brief.ts";
import {assignTicket,assignUrl} from "../functions/_shared/website-assign.ts";
const phone="9000000003", id="45000000-0000-4000-8000-000000000001", lease="46000000-0000-4000-8000-000000000004";
const token="95000000-0000-4000-8000-000000000001", ref="SK-ABCD1234ABCD";
const now=Date.UTC(2026,6,1,12), acceptedAt=now-3600_000, meta="wamid.FixtureOne==", provider="synthetic-accept-01";
const settings={MSG91_WEBSITE_WIDGET_TOKEN:"synthetic-widget",MSG91_AUTHKEY:"synthetic-key",MSG91_WEBSITE_HOOK:"x".repeat(35),
  WEBSITE_HELLO_APPROVED_GENERAL:generalTemplate,WEBSITE_HELLO_APPROVED_TEMPLATE:template,
  WEBSITE_HELLO_MODE:"pilot",WEBSITE_INBOX_MODE:"off",WEBSITE_DESK_MODE:"pilot",
  WEBSITE_HELLO_PILOT_HASH:createHash("sha256").update(phone).digest("hex"),
  MSG91_WEBSITE_TEMPLATE_NAMESPACE:"00000000_0000_0000_0000_000000000000"};
const empty={chat_channels:[],total_chat_count:0}, ok=body=>Response.json(body);
const one=record=>ok({chat_channels:[record],total_ticket_count:1});
function world(changes={}) {
  const w={cardOwner:null,owner:null,steps:[],calls:[],customer:[],posts:[],delivered:false,assigned:0,cardPuts:0,reads:0,
    status:"delivered",last:{message_type:"button",content:{text:"Hi"},timetoken:now-800,replyMsgId:meta},...changes};
  const task=w.task={lead_id:id,lease,reference:ref,phone,agent:agents.nanci.id,firstName:"there",route:"nanci",
    action:"send",pilot:true,onboarding:false,opted:true,lead:{id,full_name:"there",email:"website-pilot@example.invalid",
      mobile_number:phone,message:pilotRequest,lead_source_type:"contact_form",lead_source_page:"contact",insurance_flag:true,
      audience_type:"traveler",metadata_json:{website_whatsapp:{version:"website_enquiry_v1",granted:true}}},
    provider,acceptedAt,staffTicket:17};
  w.env={...settings};
  w.claims=new Set();
  w.rpc=async(name,args)=>{
    if(name==="take_website_desk"){
      if(w.claims.has(args._nonce) || (args._kind==="card" && args._nonce!==token)) return null;
      w.claims.add(args._nonce);return task;
    }
    if(name==="suppress_website_hello"){w.stopped=true;return true;}
    assert.equal(name,"website_desk_step");
    w.steps.push([args._step,args._info]);
    return args._step!==w.deny;
  };
  w.http=async (url,init)=>{
    const u=new URL(url),data=init.body?JSON.parse(init.body):null;
    w.calls.push([init.method,u.pathname,data]);
    (w.seen??=[]).push(u.pathname.endsWith("/bulk/")?"send":u.searchParams.has("cc_inboxes")?u.searchParams.get("cc_inboxes")+" "+u.searchParams.get("type"):"other");
    assert.equal(init.redirect,init.method==="PUT"?"manual":"error");
    if(u.hostname==="api.phone91.com"){
      assert.equal(init.headers.authkey,undefined);
      if(u.pathname==="/widget-info/") return ok({inbox_id:56619,chat_status:1,bot_id:null,name:"Website Enquiries",chatbot_enable:!!w.bot,teams:[]});
      if(u.pathname==="/v2/pubnub-channels/list/"){
        if(data.unique_id)w.client={customer_name:data.name,unique_id:data.unique_id,uuid:"a".repeat(24),presence_channel:"fixture"};
        return ok({...w.client,customer_number:w.linked?"unexpected":null,channels:data.unique_id?[]:[
          {id:17,assigned_type:"agent",assigned_id:w.cardOwner,is_closed:false}]});
      }
      assert.equal(u.pathname,"/v2/send/");assert.equal(data.type,"widget");
      if(data.chat_id!==null){assert.equal(data.chat_id,17);assert.equal(w.cardOwner,task.agent);}
      w.posts.push(data.content.text);
      if(w.lostBrief && w.posts.length===2)throw Error("lost");
      if(w.receipt && w.posts.length===2)return w.receipt();
      return ok({success:true,data:{chat_id:17}});
    }
    assert.equal(init.headers.authkey,settings.MSG91_AUTHKEY);
    if(u.pathname.endsWith("/bulk/")){
      assert.equal(w.steps.some(([x])=>x==="card"),true);assert.equal(w.cardOwner,task.agent);
      assert.equal(w.posts.length,2);assert.equal(w.steps.at(-1)[0],"reserve_send");
      w.customer.push(data);
      return w.failure?new Response("",{status:500}):ok({status:"success",request_id:provider});
    }
    if(u.pathname.includes("ticket-assign")){
      // The canonical documented endpoint, one chat, one mapped agent and nothing else.
      assert.equal(String(url),"https://control.msg91.com/api/v5/hello/ticket-assign/");
      assert.equal(init.method,"PUT");assert.ok(init.signal instanceof AbortSignal);
      assert.deepEqual(Object.keys(init.headers).sort(),["Accept","Content-Type","authkey"]);
      const card=data.channel===17;
      assert.deepEqual(data,{channel:card?17:42,type:"chat",assignee_type:"agent",assignee_id:task.agent});
      card?w.cardPuts++:w.assigned++;
      const apply=()=>{
        if(w.unchanged)return;
        const set=()=>card?w.cardOwner=w.lands??task.agent:w.owner=w.lands??task.agent;
        w.lag?w.pending=set:set();
      };
      if(w.put)return w.put(apply);
      if(w.uncertain)throw Error("lost response");
      apply();
      return ok({success:true});
    }
    if(u.pathname.endsWith("/report/logs/wa")){
      if(u.searchParams.get("requestId")!==provider)return ok({data:[]});
      return ok({data:[{status:w.status,requestId:provider,uuid:meta,integratedNumber:sender,
        customerNumber:"91"+phone,direction:1,templateName:task.route==="jaya"?template:generalTemplate,
        sentTime:new Date(acceptedAt+1000).toISOString()}]});
    }
    assert.equal(init.method,"GET");
    assert.ok(u.pathname.endsWith("/tickets/"));
    const settle=()=>{if(w.pending && ++w.reads>w.lag){w.pending();w.pending=null;}};
    if(u.searchParams.get("cc_inboxes")==="65737"){
      if(!w.posts.length)return ok(empty);
      settle();
      // Reads after the one staff brief post can be replaced, to model what the inbox really shows.
      const seen=w.posts.length===2?(w.briefReads=(w.briefReads??0)+1):0;
      const shown=seen && w.briefRow?w.briefRow(w,seen):undefined;
      if(shown===null)return ok(empty);
      if(shown instanceof Response)return shown;
      return one({id:17,origin:"chat",customer_name:w.client.customer_name,inbox_ids:[{origin:"chat",inbox_id:56619}],
        is_blocked:false,is_deleted:false,assignee_type:w.cardOwner?"agent":null,assignee_id:w.cardOwner,
        last_message_by:"client",last_message:{message:{content:{text:w.posts.at(-1)}}},...w.override,...shown});
    }
    assert.equal(u.searchParams.get("cc_inboxes"),"65514");
    if(!w.reading || u.searchParams.get("type")!=="open" || !w.last)return ok(empty);
    settle();
    const row={id:42,origin:"whatsapp",state:"open",is_deleted:false,is_blocked:false,whatsapp_number:sender,
      customer_number:"91"+phone,inbox_ids:[{origin:"whatsapp",inbox_id:8102}],created_at:new Date(now-1300).toISOString(),
      last_message_by:"client",last_message:w.last,assignee_type:w.owner?"agent":null,assignee_id:w.owner,...w.wa,
      ...(w.owner && w.after),
      ...(w.assigned && w.readbackSequence && w.readbackSequence[Math.min(w.backReads=(w.backReads??-1)+1,w.readbackSequence.length-1)])};
    return w.two?ok({chat_channels:[row,row],total_chat_count:2}):one(row);
  };
  w.run=async(kind="card",nonce=kind==="card"?token:crypto.randomUUID())=>{
    w.reading=kind==="waiting";
    const req=new Request("https://test.invalid",{method:"POST",headers:{"x-desk-wake":nonce}});
    return (await runWake(req,kind,k=>w.env[k]??"",w.rpc,ctx=>w.reading?
      routeReply(ctx,w.http,()=>now):deliverLead(ctx,w.http))).status;
  };
  return w;
}

test("no response and then an hour-late Hi: staff first, one send, owner read-back on the inbound ticket",async()=>{
  const w=world({last:null});
  assert.equal(await w.run(),204);
  assert.equal(w.posts.length,2);assert.match(w.client.customer_name,/^Website TRAVEL INSURANCE/);assert.ok(!w.posts[0].includes(phone));
  for(const field of ["INTERNAL TEST ONLY","DIRECT CUSTOMER","there","+91"+phone,w.task.lead.email,pilotRequest,ref,"Nanci"])
    assert.ok(w.posts[1].includes(field),field);
  assert.equal(w.steps.at(-1)[0],"accepted");
  assert.equal(await w.run(),403);
  assert.equal(w.customer.length,1);
  const payload=w.customer[0].payload.template;
  assert.equal(payload.name,generalTemplate);assert.deepEqual(payload.to_and_components[0].to,["91"+phone]);
  assert.doesNotMatch(JSON.stringify(payload),/Singapore|INTERNAL|example.invalid|SK-ABCD/);
  assert.deepEqual(Object.values(payload.to_and_components[0].components).map(x=>x.value),["there","travel insurance enquiry","Nanci"]);
  assert.equal(await w.run("waiting"),204);
  assert.equal(w.steps.at(-1)[0],"waiting");assert.equal(w.assigned,0);
  w.last={message_type:"button",content:{text:"Hi"},timetoken:now-800,replyMsgId:meta};
  const nonce=crypto.randomUUID();
  assert.equal(await w.run("waiting",nonce),204);assert.equal(await w.run("waiting",nonce),403);
  assert.equal(w.owner,630633);assert.equal(w.assigned,1);assert.equal(w.customer.length,1);assert.equal(w.posts.length,2);
  assert.equal(w.steps.at(-1)[0],"assigned");assert.equal(w.steps.at(-1)[1].ticket,42);
});
test("typed free text after an hour opens the one fresh conversation with the mapped agent",async()=>{
  const w=world({last:{message_type:"text",content:{text:"Can I cover two people?"},timetoken:now-10}});
  assert.equal(await w.run("waiting"),204);
  assert.equal(w.owner,630633);assert.equal(w.steps.at(-1)[1].proof,"new_inbound_text");
  assert.ok(w.calls.every(c=>c[0]==="GET" || c[0]==="PUT"));
});
test("failed outbound does not erase the private brief or trigger another attempt",async()=>{
  const w=world({failure:true});await w.run();await w.run();
  assert.equal(w.customer.length,1);assert.equal(w.posts.length,2);assert.equal(w.cardOwner,630633);assert.equal(w.steps.at(-1)[0],"review");
});
for(const [label,chg] of Object.entries({bot:{bot:true},linked:{linked:true},wrongOwner:{cardOwner:630635},
  wrongInbox:{override:{inbox_ids:[{origin:"whatsapp",inbox_id:8102}]}},ambiguous:{override:{team_id:4}},unconfirmed:{lostBrief:true},
  noGate:{deny:"check"},noClaim:{deny:"reserve_send"}})) {
  test("does not send on "+label,async()=>{
    const w=world(chg);await w.run();await w.run();
    assert.equal(w.customer.length,0);
    if(!chg.lostBrief && !chg.deny) assert.ok(w.posts.every(s=>!s.includes(phone)));
  });
}
for(const [label,chg] of Object.entries({
  differentNumber:{wa:{customer_number:"919000000009"}},spam:{wa:{is_spam:true}},otherAgent:{owner:630635},
  team:{wa:{team_id:8}},echo:{wa:{is_echo:true}},stale:{wa:{created_at:new Date(acceptedAt-15000).toISOString()}},
  wrongQuote:{last:{message_type:"text",content:{text:"hello"},timetoken:now-10,replyMsgId:"wamid.Other"}},
  noDelivery:{status:"failed"},multiple:{two:true},ambiguousTime:{last:{message_type:"text",content:{text:"hello"}}},
  stop:{last:{message_type:"text",content:{text:"STOP"},timetoken:now-80}},withdrawal:{deny:"reserve_owner"}
})){
  test("no reassignment on "+label,async()=>{
    const w=world(chg);await w.run("waiting");assert.equal(w.assigned,0);assert.equal(w.posts.length+w.customer.length,0);
    if(label==="stop")assert.equal(w.stopped,true);
  });
}
test("existing ownership and uncertain assignments are not counted as automation success",async()=>{
  for(const opts of [{owner:630633},{unchanged:true},{uncertain:true}]){
    const w=world(opts);await w.run("waiting");
    assert.equal(w.steps.at(-1)[0],opts.owner?"existing":"review");
    assert.equal(w.assigned,opts.owner?0:1);
  }
});
test("default off, wrong pilot recipient and wrong test details cannot send",async()=>{
  for(const change of [w=>delete w.env.WEBSITE_DESK_MODE,w=>w.task.phone="9000000004",w=>w.task.lead.message="different"]){
    const w=world();change(w);assert.notEqual(await w.run(),204);assert.equal(w.calls.length,0);
  }
});
for(const [route,src,details,heading] of [["jaya","traveler_emi_enquiry",{},"TNPL · DIRECT CUSTOMER"],
  ["nanci","contact_form",{website_intent:"agent_onboarding"},"AGENT ONBOARDING"],
  ["shibani","support_request",{},"SUPPORT REQUEST"]]){
  test("full "+heading+" brief before reply, no consent means no WhatsApp",async()=>{
    const w=world();w.env.WEBSITE_HELLO_MODE=w.env.WEBSITE_DESK_MODE="live";delete w.env.WEBSITE_HELLO_PILOT_HASH;
    Object.assign(w.task,{pilot:false,route,agent:agents[route].id,opted:false});
    Object.assign(w.task.lead,{insurance_flag:false,lead_source_type:src,full_name:"Test Person",company_name:"Example",
      message:"Please call after 3",emi_tenure:"12",quote_file_url:"sensitive-file",notes:"private-notes",
      metadata_json:{...details,enquiry_destination:"Maldives",enquiry_travel_month:"June",enquiry_budget_label:"1 lakh",enquiry_trip_amount:85000}});
    await w.run();
    assert.equal(w.cardOwner,agents[route].id);assert.equal(w.customer.length,0);assert.equal(w.steps.at(-1)[0],"staff_only");
    const {text}=staffCard(w.task,w.task.lead,false);
    for(const item of [heading,"Test Person","Example","Please call after 3","June","Maldives","1 lakh","85,000","12 months",agents[route].name])
      assert.ok(text.includes(item),item);
    assert.doesNotMatch(text,/sensitive-file|private-notes/);
  });
}

// One assignment write per stage. Every case below is offline and synthetic.
const timeout=()=>{throw new DOMException("timed out","TimeoutError");};
const answers={
  messageOnly:[a=>{a();return ok({message:"Ticket Assigned"});},null],
  successAndMessage:[a=>{a();return ok({success:true,message:"Ticket Assigned"});},null],
  delayedOwner:[a=>{a();return ok({message:"Ticket Assigned"});},null,{lag:2}],
  falsePositive403:[()=>Response.json({success:true,message:"Ticket Assigned"},{status:403}),"assign_http_403"],
  redirect:[()=>new Response(null,{status:308,headers:{Location:"https://control.msg91.com/api/v5/hello/ticket-assign"}}),"assign_redirect"],
  timeout:[timeout,"assign_timeout"],
  network:[()=>{throw new TypeError("socket");},"assign_network"],
  malformed:[()=>new Response("<html>ok</html>"),"assign_bad_json"],
  notAnObject:[()=>ok(["Ticket Assigned"]),"assign_bad_json"],
  rejection:[()=>ok({success:false,message:"Ticket Assigned"}),"assign_rejected"],
  contradictory:[()=>ok({status:"success",hasError:true}),"assign_rejected"],
  unknownBody:[()=>ok({message:"Request received"}),"assign_rejected"],
  errorBody:[()=>ok({success:true,message:"Permission denied"}),"assign_rejected"],
  queuedSuccess:[()=>ok({success:true,message:"Request queued"}),"assign_rejected"],
  rejectedSuccess:[()=>ok({success:true,message:"Rejected"}),"assign_rejected"],
  nullSuccess:[()=>ok({success:null,message:"Ticket Assigned"}),"assign_rejected"],
  falseSuccessStatus:[()=>ok({success:false,status:"success"}),"assign_rejected"],
  nullMessage:[()=>ok({success:true,message:null}),"assign_rejected"],
  unknownFields:[()=>ok({success:true,queued:true}),"assign_rejected"],
  explicitStatus:[a=>{a();return ok({status:"success"});},null],
  serverError:[()=>new Response("",{status:502}),"assign_http_502"],
  lostResponse:[a=>{a();throw new TypeError("lost response");},"assign_network"],
  neverOwned:[()=>ok({message:"Ticket Assigned"}),"assign_readback_unowned",{unchanged:true}],
  wrongOwner:[a=>{a();return ok({message:"Ticket Assigned"});},"assign_readback_conflict",{lands:630635}],
};
for(const [label,[put,code,extra={}]] of Object.entries(answers)){
  test("staff ticket assignment: "+label,async()=>{
    const w=world({put,...extra});await w.run();
    assert.equal(w.cardPuts,1);
    if(code===null){
      assert.equal(w.posts.length,2);assert.equal(w.customer.length,1);assert.equal(w.steps.at(-1)[0],"accepted");
      return;
    }
    // No brief and no customer message on any uncertainty, and the reason is only a short code.
    assert.equal(w.posts.length,1);assert.equal(w.customer.length,0);
    assert.deepEqual(w.steps.at(-1),["review",{reason:code}]);assert.match(code,/^[a-z0-9_]{1,40}$/);
    assert.equal(await w.run(),403);assert.equal(w.cardPuts,1);assert.equal(w.posts.length,1);
  });
  test("reply assignment after a delayed Hi: "+label,async()=>{
    const w=world({put,...extra});
    const nonce=crypto.randomUUID();
    await w.run("waiting",nonce);assert.equal(await w.run("waiting",nonce),403);
    assert.equal(w.assigned,1);assert.equal(w.posts.length+w.customer.length,0);
    assert.equal(w.steps.filter(([x])=>x==="reserve_owner").length,1);
    const [step,info]=w.steps.at(-1);
    if(code===null){
      assert.equal(step,"assigned");assert.equal(info.ticket,42);assert.equal(info.proof,"meta_quote");assert.equal(w.owner,630633);
      return;
    }
    assert.equal(step,"review");assert.equal(info.reason,code);assert.equal(info.ticket,undefined);
    assert.doesNotMatch(JSON.stringify(info),/9000000003|synthetic-key|wamid|Ticket/);
  });
}
const activityText="This conversation is assigned to Nanci";
const clientActivity={last_message_by:"client",last_message:{message:{type:"chat",message_type:"activity",content:{text:activityText}}}};
const systemEvent={last_message_by:"system",last_message:{message_type:"event",content:{text:activityText}}};
const fullActivity={channel:"fixture-chat",last_message_by:"client",last_message:{timetoken:now-30,message:{
  _id:"0123456789abcdef01234567",type:"chat",chat_id:42,message_type:"activity",content:{text:activityText},
  sender:630633,company_id:123,channel:"fixture-chat",timetoken:now-30}}};
for(const delayed of [false,true]) test("full assignment envelope preserves reserved Hi"+(delayed?" after an unowned read":""),async()=>{
  const w=world({readbackSequence:delayed?[{assignee_type:null,assignee_id:null},fullActivity]:[fullActivity]});
  await w.run("waiting");assert.equal(w.steps.at(-1)[0],"assigned");assert.equal(w.assigned,1);
  assert.equal(w.steps.at(-1)[1].proof,"meta_quote");assert.equal(w.steps.at(-1)[1].at,new Date(now-800).toISOString());
  assert.equal(w.posts.length+w.customer.length,0);
});
const envelopeChanges={
  channel:m=>m.channel="other-chat",chatId:m=>m.chat_id=43,sender:m=>m.sender=630635,
  stale:m=>m.timetoken=now-801,future:m=>m.timetoken=now+5001,
  unknown:m=>m.unexpected_metadata=true,badId:m=>m._id="not-24-hex",
  company:m=>m.company_id=0,missing:m=>delete m.company_id,
  invalidTime:m=>m.timetoken=String(now-30),echo:m=>m.is_echo=true,deleted:m=>m.deleted=true,
  quote:m=>m.replyMsgId="wamid.Different",stop:m=>m.content.text="STOP",
};
for(const [label,change] of Object.entries(envelopeChanges)) {
  for(const delayed of [false,true]) test("full assignment envelope rejects "+label+(delayed?" after an unowned read":""),async()=>{
    const after=structuredClone(fullActivity);change(after.last_message.message);
    // Keep timestamps consistent so stale/future cases exercise the reserved-time bound.
    after.last_message.timetoken=after.last_message.message.timetoken;
    const w=world({readbackSequence:delayed?[{assignee_type:null,assignee_id:null},after]:[after]});
    const nonce=crypto.randomUUID();await w.run("waiting",nonce);
    assert.equal(w.steps.at(-1)[0],"review");
    assert.equal(w.steps.at(-1)[1].reason,label==="stop"?"stop_received":"assign_readback_proof");
    if(label==="stop")assert.equal(w.stopped,true);
    assert.equal(w.assigned,1);assert.equal(w.posts.length+w.customer.length,0);
    assert.equal(await w.run("waiting",nonce),403);assert.equal(w.assigned,1);
  });
}
for(const [label,change] of Object.entries({
  emptyRowChannel:e=>e.channel="",missingRowChannel:e=>delete e.channel,
  mismatchedTime:e=>e.last_message.timetoken=now-31,
  missingOuterTime:e=>delete e.last_message.timetoken,
  outerMetadata:e=>e.last_message.company_id=123,
  contentMetadata:e=>e.last_message.message.content.company_id=123,
})) test("full assignment envelope rejects "+label,async()=>{
  const after=structuredClone(fullActivity);change(after);
  const w=world({after});await w.run("waiting");
  assert.equal(w.steps.at(-1)[0],"review");assert.equal(w.steps.at(-1)[1].reason,"assign_readback_proof");
  assert.equal(w.assigned,1);assert.equal(w.posts.length+w.customer.length,0);
});
test("full assignment metadata cannot authorize a PUT before reservation",async()=>{
  const w=world({wa:fullActivity});await w.run("waiting");
  assert.equal(w.assigned,0);assert.ok(!w.steps.some(([x])=>x==="reserve_owner"));
  assert.equal(w.posts.length+w.customer.length,0);
});
for(const stamp of [now-800,now+5000]) test("full assignment envelope accepts inclusive timestamp bound "+stamp,async()=>{
  const after=structuredClone(fullActivity);
  after.last_message.timetoken=after.last_message.message.timetoken=stamp;
  const w=world({after});await w.run("waiting");
  assert.equal(w.steps.at(-1)[0],"assigned");assert.equal(w.assigned,1);
  assert.equal(w.posts.length+w.customer.length,0);
});
for (const [label,event] of [["client chat activity",clientActivity],["system event",systemEvent]]) {
  test("bounded Hello assignment "+label+" after reservation preserves customer proof",async()=>{
    const w=world({put:a=>{a();return ok({message:"Ticket Assigned"});},after:event});
    await w.run("waiting");
    assert.equal(w.assigned,1);assert.equal(w.steps.at(-1)[0],"assigned");
    assert.equal(w.steps.at(-1)[1].proof,"meta_quote");assert.equal(w.steps.at(-1)[1].ticket,42);
    assert.equal(w.posts.length+w.customer.length,0);
  });
  test("assignment "+label+" cannot establish evidence before reservation",async()=>{
    const w=world({wa:event});await w.run("waiting");
    assert.equal(w.assigned,0);assert.ok(!w.steps.some(([x])=>x==="reserve_owner"));
    assert.equal(w.posts.length+w.customer.length,0);
  });
}
const conflictingReadbacks={
  changedQuote:{last_message:{message_type:"button",content:{text:"Hi"},timetoken:now-800,replyMsgId:"wamid.Different"}},
  staleReply:{last_message:{message_type:"button",content:{text:"Hi"},timetoken:acceptedAt-6000,replyMsgId:meta}},
  arbitraryAgent:{last_message_by:"agent",last_message:{message_type:"text",content:{text:"All done"}}},
  clientText:{last_message_by:"client",last_message:{message_type:"text",content:{text:activityText},timetoken:now-800}},
  missingSource:{...systemEvent,last_message_by:undefined},
  unknownSource:{...systemEvent,last_message_by:"unknown"},
  unrelatedActivity:{last_message_by:"client",last_message:{message:{type:"chat",message_type:"activity",content:{text:"Conversation was opened"}}}},
  missingChatType:{last_message_by:"client",last_message:{message:{message_type:"activity",content:{text:activityText}}}},
  echoActivity:{...clientActivity,is_echo:true},
  deletedEvent:{...systemEvent,last_message:{...systemEvent.last_message,deleted:true}},
  conflictingEventQuote:{...systemEvent,last_message:{...systemEvent.last_message,replyMsgId:"wamid.Different"}},
  rowQuoteConflict:{...systemEvent,replyMsgId:"wamid.Different"},
  nestedContentConflict:{...clientActivity,last_message:{...clientActivity.last_message,content:{text:"Other activity"}}},
  extraEventText:{...systemEvent,last_message:{...systemEvent.last_message,text:"Other activity"}},
  nestedEventData:{...systemEvent,last_message:{...systemEvent.last_message,content:{text:activityText,message:{text:"Other"}}}},
  contradictoryTypes:{...clientActivity,last_message:{...clientActivity.last_message,message_type:"text"}},
  unknownEventFields:{...systemEvent,last_message:{...systemEvent.last_message,arbitrary:true}},
  ordinarySystemText:{last_message_by:"system",last_message:{message_type:"text",content:{text:activityText}}},
  eventNullFlag:{...systemEvent,last_message:{...systemEvent.last_message,is_echo:null}},
  eventFuture:{...systemEvent,last_message:{...systemEvent.last_message,timetoken:now+6000}},
  wrongInbox:{...systemEvent,inbox_ids:[{origin:"whatsapp",inbox_id:9999}]},
  wrongIdentity:{...systemEvent,customer_number:"919000000009"},
  wrongTicket:{...systemEvent,id:43},
  wrongOwner:{...systemEvent,assignee_id:630635},
};
for (const [label,after] of Object.entries(conflictingReadbacks)) {
  for (const delayed of [false,true]) test("reply readback rejects "+label+(delayed?" after an unowned read":""),async()=>{
    const w=world({put:a=>{a();return ok({message:"Ticket Assigned"});},
      readbackSequence:delayed?[{assignee_type:null,assignee_id:null},after]:[after]});
    const nonce=crypto.randomUUID();await w.run("waiting",nonce);
    assert.equal(w.steps.at(-1)[0],"review");assert.match(w.steps.at(-1)[1].reason,/^assign_readback_/);
    assert.equal(w.assigned,1);assert.equal(w.posts.length+w.customer.length,0);
    assert.equal(await w.run("waiting",nonce),403);assert.equal(w.assigned,1);
  });
}
test("unchanged customer proof and timestamp remain required across unowned reads",async()=>{
  const w=world({readbackSequence:[{assignee_type:null,assignee_id:null},{}]});await w.run("waiting");
  assert.equal(w.steps.at(-1)[0],"assigned");assert.equal(w.assigned,1);
  assert.equal(w.posts.length+w.customer.length,0);
});
for(const [label,event] of [["client",clientActivity],["system",systemEvent]]) {
  test("assignment "+label+" event remains bounded after an earlier unowned read",async()=>{
    const w=world({readbackSequence:[{assignee_type:null,assignee_id:null},event]});await w.run("waiting");
    assert.equal(w.steps.at(-1)[0],"assigned");assert.equal(w.assigned,1);
    assert.equal(w.posts.length+w.customer.length,0);
  });
}
test("STOP in contradictory outer activity content suppresses before event acceptance",async()=>{
  const w=world({after:{...clientActivity,last_message:{...clientActivity.last_message,content:{text:"STOP"}}}});
  await w.run("waiting");assert.equal(w.steps.at(-1)[1].reason,"stop_received");assert.equal(w.stopped,true);
  assert.equal(w.assigned,1);assert.equal(w.posts.length+w.customer.length,0);
});
for (const source of ["client","system"]) test("STOP takes priority over assignment event from "+source,async()=>{
  const event=source==="client"?clientActivity:systemEvent;
  const w=world({after:{...event,last_message:{message_type:"event",content:{text:"STOP"}}}});
  await w.run("waiting");assert.equal(w.steps.at(-1)[0],"review");
  assert.equal(w.steps.at(-1)[1].reason,"stop_received");assert.equal(w.stopped,true);
  assert.equal(w.assigned,1);assert.equal(w.posts.length+w.customer.length,0);
});
test("a STOP or a different reply seen at read-back is never accepted as the assignment",async()=>{
  for(const [last,reason] of [[{message_type:"text",content:{text:"STOP"},timetoken:now-5},"stop_received"],
    [{message_type:"button",content:{text:"Hi"},timetoken:now-7,replyMsgId:meta},"assign_readback_proof"]]){
    const w=world({put:a=>{a();return ok({message:"Ticket Assigned"});},after:{last_message:last}});
    await w.run("waiting");
    assert.equal(w.assigned,1);assert.equal(w.steps.at(-1)[0],"review");assert.equal(w.steps.at(-1)[1].reason,reason);
    assert.equal(w.stopped,reason==="stop_received"?true:undefined);
  }
});
test("the helper refuses bulk, unmapped or unkeyed input before any request",async()=>{
  assert.equal(assignUrl,"https://control.msg91.com/api/v5/hello/ticket-assign/");
  let calls=0;const http=async()=>{calls++;return ok({success:true});};
  for(const [channel,agent,key] of [[[42],630633,"k"],["42",630633,"k"],[0,630633,"k"],[42.5,630633,"k"],
    [42,628583,"k"],[42,"630633","k"],[42,630633,""]])
    assert.equal(await assignTicket(channel,agent,key,http),"assign_bad_input");
  assert.equal(calls,0);
  assert.equal(await assignTicket(42,630633,"k",async()=>({type:"opaqueredirect",status:0})),"assign_redirect");
});

// The second widget post on the already verified, assigned private ticket.
// Its answer is only a receipt: the independent strict read decides. All synthetic.
const noConsent=w=>{
  w.env.WEBSITE_HELLO_MODE=w.env.WEBSITE_DESK_MODE="live";delete w.env.WEBSITE_HELLO_PILOT_HASH;
  Object.assign(w.task,{pilot:false,opted:false});
  Object.assign(w.task.lead,{full_name:"Test Person",message:"Please call after 3",metadata_json:{enquiry_destination:"Maldives"}});
};
const briefWrites=w=>w.calls.filter(c=>c[0]!=="GET" && !(c[1]==="/v2/pubnub-channels/list/"));
const readsAfterBrief=w=>{
  const at=w.calls.findLastIndex(c=>c[1]==="/v2/send/");
  return w.calls.slice(at+1).filter(c=>c[0]==="GET" && c[1].endsWith("/tickets/")).length;
};
const onceOnly=async w=>{
  // One placeholder, one assignment, one brief. A second wake is refused and adds nothing.
  const before=briefWrites(w).length;
  assert.equal(w.posts.length,2);assert.equal(w.cardPuts,1);assert.equal(w.assigned,0);
  assert.equal(await w.run(),403);
  assert.equal(briefWrites(w).length,before);assert.equal(w.posts.length,2);assert.equal(w.cardPuts,1);
};
const goodReceipts={
  noData:{success:true},nullData:{success:true,data:null},emptyData:{success:true,data:{}},
  noIds:{success:true,data:{message_type:"text",created:true}},nullIds:{success:true,chat_id:null,data:{id:null,chat_id:null}},
  dataChatId:{success:true,data:{chat_id:17}},dataId:{success:true,data:{id:17}},
  topChatId:{success:true,chat_id:17},everyIdAgrees:{success:true,status:"success",id:17,chat_id:17,data:{id:17,chat_id:17}},
};
for(const [label,body] of Object.entries(goodReceipts)){
  test("staff brief receipt "+label+": opt-in sends once only after the strict read-back",async()=>{
    const w=world({receipt:()=>ok(body)});
    assert.equal(await w.run(),204);
    assert.equal(w.posts[1],staffCard(w.task,w.task.lead,true).text);assert.ok(w.posts[1].includes(ref));
    assert.equal(w.cardOwner,630633);assert.equal(w.customer.length,1);assert.equal(w.steps.at(-1)[0],"accepted");
    // Staff first: assignment, then the full brief, then its read-back, and only then the customer message.
    const at=name=>w.calls.findIndex(c=>c[1].includes(name)), brief=w.calls.findLastIndex(c=>c[1]==="/v2/send/");
    assert.ok(at("ticket-assign")<brief && brief<at("/bulk/"));
    assert.ok(w.calls.slice(brief+1,at("/bulk/")).some(c=>c[0]==="GET" && c[1].endsWith("/tickets/")));
    assert.deepEqual(w.steps.map(([x])=>x).filter(x=>["card","reserve_send"].includes(x)),["card","reserve_send"]);
    assert.ok(w.calls.slice(0,brief).every(c=>!c[1].includes("whatsapp")));
    assert.equal(w.briefReads>=1,true);
    await onceOnly(w);assert.equal(w.customer.length,1);
  });
  test("staff brief receipt "+label+": no consent keeps it staff only",async()=>{
    const w=world({receipt:()=>ok(body)});noConsent(w);
    assert.equal(await w.run(),204);
    const {text}=staffCard(w.task,w.task.lead,false);
    assert.equal(w.posts[1],text);
    for(const item of ["Test Person","Please call after 3","Maldives","Nanci",ref])assert.ok(text.includes(item),item);
    assert.equal(w.cardOwner,630633);assert.equal(w.customer.length,0);
    assert.deepEqual(w.steps.at(-1),["staff_only",{reason:"no_opt_in"}]);
    assert.ok(w.calls.every(c=>!c[1].includes("whatsapp") && !c[1].endsWith("/bulk/")));
    assert.ok(readsAfterBrief(w)>=1);
    await onceOnly(w);assert.equal(w.customer.length,0);
  });
}
test("a delayed inbox view is covered by bounded read-only retries, never by another write",async()=>{
  const w=world({receipt:()=>ok({success:true}),briefRow:(x,n)=>n<3?{last_message:{message:{content:{text:x.posts[0]}}}}:{}});
  assert.equal(await w.run(),204);
  assert.equal(w.briefReads,3);assert.equal(w.steps.at(-1)[0],"accepted");assert.equal(w.customer.length,1);
  await onceOnly(w);
});
const html=()=>new Response("<html>ok</html>");
const badReceipts={
  explicitFalse:[()=>ok({success:false}),"brief_receipt_rejected"],
  falseWithId:[()=>ok({success:false,data:{chat_id:17}}),"brief_receipt_rejected"],
  failureStatus:[()=>ok({status:"Failure",success:true,data:{chat_id:17}}),"brief_receipt_rejected"],
  failureMessage:[()=>ok({success:true,message:"Invalid chat",data:{chat_id:17}}),"brief_receipt_rejected"],
  errorField:[()=>ok({success:true,error:"x",data:{chat_id:17}}),"brief_receipt_rejected"],
  errorsList:[()=>ok({success:true,errors:["x"]}),"brief_receipt_rejected"],
  contradictory:[()=>ok({success:true,hasError:true,data:{chat_id:17}}),"brief_receipt_rejected"],
  nestedFalse:[()=>ok({success:true,data:{success:false,chat_id:17}}),"brief_receipt_rejected"],
  nestedFailure:[()=>ok({success:true,data:{status:"failed"}}),"brief_receipt_rejected"],
  nestedError:[()=>ok({success:true,data:{error:{code:1}}}),"brief_receipt_rejected"],
  statusOnly:[()=>ok({data:{chat_id:17}}),"brief_receipt_rejected"],
  emptyObject:[()=>ok({}),"brief_receipt_rejected"],
  successText:[()=>ok({success:"true",data:{chat_id:17}}),"brief_receipt_rejected"],
  successNumber:[()=>ok({success:1}),"brief_receipt_rejected"],
  successNull:[()=>ok({success:null}),"brief_receipt_rejected"],
  listBody:[()=>ok(["ok"]),"brief_receipt_rejected"],
  dataList:[()=>ok({success:true,data:[]}),"brief_receipt_malformed"],
  dataListWithId:[()=>ok({success:true,data:[{chat_id:17}]}),"brief_receipt_malformed"],
  dataText:[()=>ok({success:true,data:"ok"}),"brief_receipt_malformed"],
  dataNumber:[()=>ok({success:true,data:17}),"brief_receipt_malformed"],
  otherChat:[()=>ok({success:true,data:{chat_id:18}}),"brief_receipt_conflict"],
  otherId:[()=>ok({success:true,data:{id:18}}),"brief_receipt_conflict"],
  splitIds:[()=>ok({success:true,data:{chat_id:17,id:18}}),"brief_receipt_conflict"],
  topOtherChat:[()=>ok({success:true,chat_id:18}),"brief_receipt_conflict"],
  topOtherId:[()=>ok({success:true,id:18,data:{chat_id:17}}),"brief_receipt_conflict"],
  textId:[()=>ok({success:true,data:{chat_id:"17"}}),"brief_receipt_conflict"],
  zeroId:[()=>ok({success:true,data:{id:0}}),"brief_receipt_conflict"],
  objectId:[()=>ok({success:true,data:{chat_id:{id:17}}}),"brief_receipt_conflict"],
  timeout:[timeout,"brief_unconfirmed"],
  redirect:[()=>{throw new TypeError("redirect");},"brief_unconfirmed"],
  redirectStatus:[()=>new Response(null,{status:308,headers:{Location:"https://api.phone91.com/v2/send"}}),"brief_unconfirmed"],
  serverError:[()=>new Response("",{status:502}),"brief_unconfirmed"],
  notJson:[html,"brief_unconfirmed"],
  forbidden:[()=>Response.json({success:true,data:{chat_id:17}},{status:403}),"permission"],
};
for(const [label,[receipt,code]] of Object.entries(badReceipts)){
  for(const consent of [true,false]) test("staff brief receipt refused: "+label+(consent?"":" without consent"),async()=>{
    const w=world({receipt});if(!consent)noConsent(w);
    await w.run();
    // Nothing is read as proof, nothing is resent or reassigned, and no customer is contacted.
    assert.deepEqual(w.steps.at(-1),["review",{reason:code}]);assert.match(code,/^[a-z0-9_]{1,40}$/);
    assert.equal(readsAfterBrief(w),0);assert.equal(w.briefReads,undefined);
    assert.equal(w.customer.length,0);assert.ok(!w.steps.some(([x])=>x==="card" || x==="reserve_send"));
    await onceOnly(w);assert.equal(w.customer.length,0);
  });
}
const shows=(change,by="client")=>x=>{
  const message={content:{text:x.posts[1]}};const row={last_message_by:by,last_message:{message}};
  change?.(row,message,x);return row;
};
const badReadbacks={
  stale:[shows((r,m,x)=>m.content.text=x.posts[0]),"brief_readback_mismatch",3],
  lostWrite:[x=>({last_message:{message:{content:{text:x.posts[0]}}}}),"brief_readback_mismatch",3],
  wrongText:[shows(r=>r.last_message.message.content.text="INTERNAL TEST ONLY"),"brief_readback_mismatch",3],
  extraText:[shows((r,m)=>m.content.text+=" "),"brief_readback_mismatch",3],
  truncated:[shows((r,m)=>m.content.text=m.content.text.slice(0,-ref.length-14)),"brief_readback_mismatch",3],
  noReference:[shows((r,m)=>m.content.text=m.content.text.replace(ref,"")),"brief_readback_mismatch",3],
  partial:[shows((r,m)=>m.show_more=true),"brief_readback_mismatch",3],
  partialContent:[shows((r,m)=>m.content.show_more=true),"brief_readback_mismatch",3],
  partialOuter:[shows(r=>r.last_message.show_more=true),"brief_readback_mismatch",3],
  deleted:[shows((r,m)=>m.deleted=true),"brief_readback_mismatch",3],
  deletedFlag:[shows((r,m)=>m.is_deleted=true),"brief_readback_mismatch",3],
  deletedOuter:[shows(r=>r.last_message.deleted=true),"brief_readback_mismatch",3],
  missingContent:[shows(r=>r.last_message={}),"brief_readback_mismatch",3],
  noLastMessage:[shows(r=>r.last_message=undefined),"brief_readback_mismatch",3],
  fromAgent:[shows(null,"agent"),"brief_readback_mismatch",3],
  messageOtherChat:[shows((r,m)=>m.chat_id=18),"brief_readback_mismatch",3],
  outerOtherChat:[shows(r=>r.last_message.chat_id=18),"brief_readback_mismatch",3],
  otherTicket:[shows(r=>r.id=18),"wrong_ticket",1],
  otherTitle:[shows(r=>r.customer_name="Website OTHER SKABCD1234ABCD"),"wrong_ticket",1],
  otherInbox:[shows(r=>r.inbox_ids=[{origin:"whatsapp",inbox_id:8102}]),"wrong_ticket",1],
  closed:[shows(r=>r.is_closed=true),"wrong_ticket",1],
  linkedContact:[shows(r=>r.customer_number="unexpected"),"wrong_ticket",1],
  otherOwner:[shows(r=>r.assignee_id=630635),"brief_readback_thread",1],
  unowned:[shows(r=>{r.assignee_id=null;r.assignee_type=null;}),"brief_readback_thread",1],
  teamOwner:[shows(r=>r.assignee_type="team"),"protected_owner",1],
  gone:[()=>null,"brief_readback_thread",1],
  twoTickets:[()=>ok({chat_channels:[],total_ticket_count:2}),"ambiguous_match",1],
  readError:[()=>new Response("",{status:502}),"brief_readback_failed",1],
  readNotJson:[html,"brief_readback_failed",1],
};
for(const [label,[briefRow,code,reads]] of Object.entries(badReadbacks)){
  for(const body of [{success:true},{success:true,data:{chat_id:17}}])
  test("staff brief read-back refused: "+label+(body.data?" with a matching receipt ID":" with no receipt ID"),async()=>{
    const w=world({receipt:()=>ok(body),briefRow});
    await w.run();
    // The receipt alone is never accepted: without the exact brief on the pinned ticket nobody is contacted.
    assert.deepEqual(w.steps.at(-1),["review",{reason:code}]);assert.match(code,/^[a-z0-9_]{1,40}$/);
    assert.equal(w.briefReads,reads);assert.equal(readsAfterBrief(w),reads);
    assert.equal(w.customer.length,0);assert.ok(!w.steps.some(([x])=>x==="card" || x==="reserve_send"));
    await onceOnly(w);assert.equal(w.customer.length,0);
  });
}
test("a lost answer to the staff brief is never repeated or treated as sent",async()=>{
  const w=world({lostBrief:true});await w.run();
  assert.deepEqual(w.steps.at(-1),["review",{reason:"brief_unconfirmed"}]);
  assert.equal(readsAfterBrief(w),0);assert.equal(w.customer.length,0);
  await onceOnly(w);
});

// Live mode: Nanci's two Contact topics, and further down Jaya's holiday EMI form.
// Offline and synthetic like everything above.
const live=(changes={},lead={},task={})=>{
  const w=world(changes);
  w.env.WEBSITE_HELLO_MODE=w.env.WEBSITE_DESK_MODE="live";delete w.env.WEBSITE_HELLO_PILOT_HASH;
  Object.assign(w.task,{pilot:false,firstName:"Asha Rao",...task});
  Object.assign(w.task.lead,{full_name:"Asha Rao",email:"asha@example.invalid",message:"Cover for a family trip",...lead});
  return w;
};
const onboarding={insurance_flag:false,audience_type:"agent",company_name:"Example Travels",
  metadata_json:{website_intent:"agent_onboarding",website_whatsapp:{version:"website_enquiry_v1",granted:true}}};
for(const [label,lead,task,topic,heading] of [
  ["travel insurance",{},{},"travel insurance enquiry","TRAVEL INSURANCE · DIRECT CUSTOMER"],
  ["agent onboarding",onboarding,{onboarding:true},"agent onboarding enquiry","AGENT ONBOARDING"]]){
  test("live "+label+" with a fresh opt-in: verified private brief first, then exactly one acknowledgement",async()=>{
    const w=live({last:null},lead,task);
    assert.equal(await w.run(),204);
    assert.equal(w.posts.length,2);assert.ok(w.posts[1].startsWith("🟠 WEBSITE LEAD · "+heading));
    assert.doesNotMatch(w.posts[1],/INTERNAL TEST ONLY/);
    assert.ok(w.posts[1].includes("Continue in the customer's WhatsApp chat when they reply."));
    assert.deepEqual(w.steps.map(([s])=>s).filter(s=>s!=="check"),["card","reserve_send","accepted"]);
    assert.equal(w.customer.length,1);
    const sent=w.customer[0].payload.template;
    assert.equal(sent.name,generalTemplate);assert.deepEqual(sent.to_and_components[0].to,["91"+phone]);
    assert.deepEqual(Object.values(sent.to_and_components[0].components).map(x=>x.value),["Asha",topic,"Nanci"]);
    assert.doesNotMatch(JSON.stringify(sent),/family trip|example\.invalid|SK-ABCD|Example Travels/);
    assert.equal(await w.run(),403);assert.equal(w.customer.length,1);
    // The reply is routed to Nanci in the customer's own thread, never the private ticket.
    w.last={message_type:"button",content:{text:"Hi"},timetoken:now-800,replyMsgId:meta};
    assert.equal(await w.run("waiting"),204);
    assert.equal(w.owner,630633);assert.equal(w.assigned,1);assert.equal(w.customer.length,1);assert.equal(w.posts.length,2);
    assert.equal(w.steps.at(-1)[0],"assigned");assert.equal(w.steps.at(-1)[1].ticket,42);
  });
  test("live "+label+" without opt-in: full private brief and never a WhatsApp message",async()=>{
    const meta={...(lead.metadata_json??{}),website_whatsapp:{version:"website_enquiry_v1",granted:false}};
    const w=live({},{...lead,metadata_json:meta},{...task,opted:false});
    assert.equal(await w.run(),204);
    assert.equal(w.cardOwner,630633);assert.equal(w.customer.length,0);
    assert.ok(w.posts[1].includes("No WhatsApp opt-in. Do not message on WhatsApp."));
    assert.deepEqual(w.steps.at(-1),["staff_only",{reason:"no_opt_in"}]);
    assert.ok(w.calls.every(([,path])=>!path.includes("whatsapp")));
  });
}
test("live: when the database withholds the message (earlier attempt, day cap or hold) the ticket is kept and nothing is sent",async()=>{
  const w=live({},{},{opted:false}); // consent on the form, but the database says no message
  assert.equal(await w.run(),204);
  assert.equal(w.posts.length,2);assert.equal(w.cardOwner,630633);assert.equal(w.customer.length,0);
  assert.equal(w.steps.at(-1)[0],"staff_only");
  assert.ok(w.calls.every(([,path])=>!path.includes("whatsapp") && !path.includes("65514")));
});
test("live: a refused reservation after the brief cannot reach the provider",async()=>{
  const w=live({deny:"reserve_send"});await w.run();
  assert.equal(w.posts.length,2);assert.equal(w.customer.length,0);assert.equal(w.steps.at(-1)[0],"review");
});
test("live: a failed acknowledgement is reported once for review and never repeated",async()=>{
  const w=live({failure:true});await w.run();await w.run();
  assert.equal(w.customer.length,1);assert.equal(w.posts.length,2);assert.equal(w.cardOwner,630633);
  assert.deepEqual(w.steps.filter(([s])=>s==="reserve_send").length,1);
  assert.equal(w.steps.at(-1)[0],"review");assert.match(w.steps.at(-1)[1].reason,/^whatsapp_send_http_500$/);
});
test("live: a brief that cannot be confirmed stops before any customer message",async()=>{
  const w=live({lostBrief:true});await w.run();
  assert.equal(w.customer.length,0);assert.equal(w.steps.at(-1)[0],"review");
  assert.ok(!w.steps.some(([s])=>s==="card" || s==="reserve_send"));
});
test("live: STOP is recorded and ends the lead without an assignment or a message",async()=>{
  const w=live({last:{message_type:"text",content:{text:"STOP"},timetoken:now-80}});
  assert.equal(await w.run("waiting"),204);
  assert.equal(w.stopped,true);assert.equal(w.assigned,0);assert.equal(w.posts.length+w.customer.length,0);
  assert.deepEqual([w.steps.at(-1)[0],w.steps.at(-1)[1].reason],["review","stop_received"]);
});
test("live: a customer who has not replied just keeps waiting",async()=>{
  const w=live({last:null});assert.equal(await w.run("waiting"),204);
  assert.equal(w.steps.at(-1)[0],"waiting");assert.equal(w.assigned,0);
});
test("live refuses to run with a leftover pilot pin, the old inbox on, a pilot chat or mixed modes",async()=>{
  for(const change of [w=>w.env.WEBSITE_HELLO_PILOT_HASH="0".repeat(64),w=>w.env.WEBSITE_INBOX_MODE="live",
    w=>w.env.WEBSITE_HELLO_PILOT_CHAT="1",w=>w.env.WEBSITE_HELLO_MODE="pilot",w=>w.env.WEBSITE_DESK_MODE="off",
    w=>delete w.env.MSG91_AUTHKEY]){
    const w=live();change(w);assert.equal(await w.run(),503);assert.equal(w.calls.length,0);assert.equal(w.steps.length,0);
  }
});
test("live never sends for a task whose owner does not match its route or that claims to be a pilot",async()=>{
  for(const task of [{agent:630635},{pilot:true},{route:"other"}]){
    const w=live({},{},task);assert.equal(await w.run(),403);assert.equal(w.calls.length,0);
    assert.deepEqual(w.steps.at(-1),["review",{reason:"binding_mismatch"}]);
  }
});

// Live TNPL: the /for-travelers holiday EMI form for Jaya, exactly as the public form saves it.
const granted={version:"website_enquiry_v1",granted:true};
const tnplLead={full_name:"Traveler Enquiry",email:null,lead_source_type:"traveler_emi_enquiry",lead_source_page:"/for-travelers",
  insurance_flag:false,emi_flag:true,audience_type:"traveler",destination_type:"Maldives",
  message:"Holiday EMI enquiry: Maldives, budget ₹1,00,000 – ₹2,00,000, travel month February, selected trip ₹1,50,000",
  metadata_json:{website_whatsapp:granted,enquiry_destination:"Maldives",enquiry_budget_label:"₹1,00,000 – ₹2,00,000",
    enquiry_trip_amount:150000,enquiry_travel_month:"February"}};
const tnplTask={route:"jaya",agent:630635,firstName:"Traveler Enquiry",destination:"Maldives"};
const tnpl=(changes={},lead={},task={})=>live(changes,{...tnplLead,...lead},{...tnplTask,...task});
const hi={message_type:"button",content:{text:"Hi"},timetoken:now-800,replyMsgId:meta};
test("live TNPL with opt-in: Jaya's verified private brief first, one sk_website_tnpl_v2, then an hour-late reply on the same WhatsApp ticket goes to Jaya without a second send",async()=>{
  const w=tnpl({last:null});
  assert.equal(await w.run(),204);
  // The private ticket: created, owned by Jaya and carrying the full brief before anything else.
  assert.equal(w.cardOwner,630635);assert.equal(w.cardPuts,1);assert.equal(w.posts.length,2);
  const brief=w.posts[1];
  assert.ok(brief.startsWith("🟠 WEBSITE LEAD · TNPL · DIRECT CUSTOMER\n"));
  for(const line of ["Traveler Enquiry · +91"+phone,"Maldives · February","Budget ₹1,00,000 – ₹2,00,000","Trip estimate ₹1,50,000",
    "Assigned to Jaya · "+ref+" (staff only)","Internal lead. Continue in the customer's WhatsApp chat when they reply."])
    assert.ok(brief.split("\n").includes(line),line);
  assert.doesNotMatch(brief,/INTERNAL TEST ONLY|Nanci|Shibani/);
  assert.doesNotMatch(w.posts[0],/9000000003|Maldives|Traveler/);
  assert.deepEqual(w.steps.map(([s])=>s).filter(s=>s!=="check"),["card","reserve_send","accepted"]);
  assert.deepEqual(w.steps.find(([s])=>s==="card")[1],{ticket:17,agent:630635});
  // Exactly one acknowledgement, with the approved TNPL template and nothing from the form but the place.
  assert.equal(w.customer.length,1);
  const sent=w.customer[0].payload.template;
  assert.equal(template,"sk_website_tnpl_v2");assert.equal(sent.name,template);
  assert.deepEqual(sent.to_and_components[0].to,["91"+phone]);
  assert.deepEqual(Object.values(sent.to_and_components[0].components).map(x=>x.value),["there","the Maldives"]);
  assert.doesNotMatch(JSON.stringify(w.customer[0]),/Traveler|1,50,000|150000|February|Budget|SK-ABCD|Jaya/);
  // The three WhatsApp inbox checks all came before the one send; nothing was written to that inbox.
  const order=w.calls.map(([method,path])=>method+" "+path);
  const send=order.findIndex(x=>x.endsWith("/bulk/"));
  assert.equal(order.filter(x=>x.endsWith("/bulk/")).length,1);
  assert.deepEqual(w.seen.slice(0,w.seen.indexOf("send")).filter(x=>x.startsWith("65514")),["65514 open","65514 snooze","65514 close"]);
  assert.ok(order.slice(send+1).every(x=>!x.startsWith("PUT") && !x.startsWith("POST")));
  assert.equal(await w.run(),403);assert.equal(w.customer.length,1);
  // Silence changes nothing for Jaya: she keeps the ticket and the check just waits.
  assert.equal(await w.run("waiting"),204);
  assert.equal(w.steps.at(-1)[0],"waiting");assert.equal(w.assigned,0);assert.equal(w.cardOwner,630635);
  // An hour after acceptance the customer taps Hi: same WhatsApp ticket, one assignment, no new message.
  assert.equal(now-acceptedAt,3600_000);
  w.last=hi;
  assert.equal(await w.run("waiting"),204);
  assert.equal(w.owner,630635);assert.equal(w.assigned,1);assert.equal(w.customer.length,1);assert.equal(w.posts.length,2);
  assert.equal(w.steps.at(-1)[0],"assigned");assert.equal(w.steps.at(-1)[1].ticket,42);
  assert.deepEqual(w.steps.find(([s])=>s==="reserve_owner")[1].ticket,42);
  assert.equal(w.steps.filter(([s])=>s==="reserve_send").length,1);
});
test("live TNPL without opt-in: Jaya gets the full private brief and the customer is never messaged",async()=>{
  const w=tnpl({},{metadata_json:{...tnplLead.metadata_json,website_whatsapp:{...granted,granted:false}}},{opted:false});
  assert.equal(await w.run(),204);
  assert.equal(w.cardOwner,630635);assert.equal(w.posts.length,2);assert.equal(w.customer.length,0);
  assert.ok(w.posts[1].startsWith("🟠 WEBSITE LEAD · TNPL · DIRECT CUSTOMER\n"));
  assert.ok(w.posts[1].includes("Maldives · February") && w.posts[1].includes("Assigned to Jaya"));
  assert.ok(w.posts[1].endsWith("No WhatsApp opt-in. Do not message on WhatsApp."));
  assert.deepEqual(w.steps.at(-1),["staff_only",{reason:"no_opt_in"}]);
  assert.ok(w.calls.every(([,path])=>!path.includes("whatsapp")) && w.seen.every(x=>!x.startsWith("65514")));
});
test("live TNPL: when the database withholds the message (earlier attempt, day cap or hold) Jaya keeps the ticket and nothing is sent",async()=>{
  const w=tnpl({},{},{opted:false});
  assert.equal(await w.run(),204);
  assert.equal(w.posts.length,2);assert.equal(w.cardOwner,630635);assert.equal(w.customer.length,0);
  assert.equal(w.steps.at(-1)[0],"staff_only");
  assert.ok(w.seen.every(x=>!x.startsWith("65514") && x!=="send"));
});
test("live TNPL: without the approved TNPL template setting the ticket is kept and nothing is sent",async()=>{
  for(const value of [undefined,generalTemplate,"sk_website_tnpl_v1"]){
    const w=tnpl();value===undefined?delete w.env.WEBSITE_HELLO_APPROVED_TEMPLATE:w.env.WEBSITE_HELLO_APPROVED_TEMPLATE=value;
    assert.equal(await w.run(),204);
    assert.equal(w.cardOwner,630635);assert.equal(w.customer.length,0);
    assert.deepEqual(w.steps.at(-1),["staff_only",{reason:"no_template"}]);
  }
});
test("live TNPL: an existing WhatsApp chat blocks the acknowledgement and keeps Jaya's ticket",async()=>{
  const w=tnpl({last:hi});w.reading=true; // the customer already has an open conversation
  const run=async()=>{
    const req=new Request("https://test.invalid",{method:"POST",headers:{"x-desk-wake":token}});
    return (await runWake(req,"card",k=>w.env[k]??"",w.rpc,ctx=>deliverLead(ctx,w.http))).status;
  };
  await run();
  assert.equal(w.cardOwner,630635);assert.equal(w.posts.length,2);assert.equal(w.customer.length,0);
  assert.equal(w.steps.at(-1)[0],"review");assert.ok(!w.steps.some(([s])=>s==="reserve_send"));
});
test("live TNPL: a refused reservation, a failed send and an unconfirmed brief each stop without a repeat",async()=>{
  let w=tnpl({deny:"reserve_send"});await w.run();
  assert.equal(w.posts.length,2);assert.equal(w.customer.length,0);assert.equal(w.steps.at(-1)[0],"review");
  w=tnpl({failure:true});await w.run();await w.run();
  assert.equal(w.customer.length,1);assert.equal(w.cardOwner,630635);
  assert.equal(w.steps.filter(([s])=>s==="reserve_send").length,1);
  assert.deepEqual(w.steps.at(-1),["review",{reason:"whatsapp_send_http_500"}]);
  w=tnpl({lostBrief:true});await w.run();
  assert.equal(w.customer.length,0);assert.equal(w.steps.at(-1)[0],"review");
  assert.ok(!w.steps.some(([s])=>s==="card" || s==="reserve_send"));
});
test("live TNPL: STOP, another owner and a reply that is not on one fresh ticket never reach Jaya by assignment",async()=>{
  let w=tnpl({last:{message_type:"text",content:{text:"STOP"},timetoken:now-80}});
  assert.equal(await w.run("waiting"),204);
  assert.equal(w.stopped,true);assert.equal(w.assigned,0);assert.equal(w.posts.length+w.customer.length,0);
  assert.deepEqual([w.steps.at(-1)[0],w.steps.at(-1)[1].reason],["review","stop_received"]);
  w=tnpl({owner:630633});
  assert.equal(await w.run("waiting"),204);
  assert.equal(w.owner,630633);assert.equal(w.assigned,0);
  assert.deepEqual([w.steps.at(-1)[0],w.steps.at(-1)[1].reason],["review","protected_owner"]);
  w=tnpl({two:true});
  assert.equal(await w.run("waiting"),204);
  assert.equal(w.assigned,0);assert.notEqual(w.steps.at(-1)[0],"assigned");
  w=tnpl({owner:630635});
  assert.equal(await w.run("waiting"),204);
  assert.equal(w.assigned,0);assert.equal(w.steps.at(-1)[0],"existing");
});
test("live TNPL never runs for the wrong owner, the wrong route or a lead that is not the holiday EMI form",async()=>{
  for(const task of [{agent:630633},{pilot:true},{route:"nanci",agent:630633},{route:"shibani",agent:630640}]){
    const w=tnpl({},{},task);const status=await w.run();
    assert.notEqual(status,204);assert.equal(w.customer.length,0);assert.equal(w.posts.length,0);assert.equal(w.steps.at(-1)[0],"review");
  }
  const w=tnpl({},{lead_source_type:"contact_form",lead_source_page:"contact"});
  assert.notEqual(await w.run(),204);assert.equal(w.customer.length+w.posts.length,0);
});
test("the placeholder name of the public EMI form is never used as a greeting",()=>{
  const job={lead_id:id,lease,action:"send",phone,reference:ref,channel_id:null,route:"jaya",destination:"Bali"};
  assert.ok(copyFor({...job,firstName:"Traveler Enquiry"}).text.startsWith("Hi there 👋\n\nWe’ve received your holiday EMI enquiry for Bali."));
  assert.deepEqual(copyFor({...job,firstName:"Asha Rao"}).fields,["Asha","Bali"]);
  assert.deepEqual(copyFor({...job,route:"nanci",firstName:"Asha Rao"}).fields,["Asha","travel insurance enquiry","Nanci"]);
});

// Live, private only: every other public form for Shibani, and the Contact page insurance_query
// for Nanci. The database hands these over without a WhatsApp choice and with opted false.
// Offline and synthetic like everything above.
const privateOnly=(lead={},task={},changes={})=>live(changes,
  {insurance_flag:false,audience_type:"other",message:"A question",metadata_json:{},...lead},
  {route:"shibani",agent:630640,opted:false,...task});
for(const [label,lead,heading] of [
  ["general Contact enquiry",{lead_source_type:"contact_form"},"CONTACT FORM"],
  ["demo request",{lead_source_type:"demo_request",audience_type:"agent",company_name:"Example Travels"},"DEMO REQUEST"],
  ["support request",{lead_source_type:"support_request"},"SUPPORT REQUEST"],
  ["agent quote review",{lead_source_type:"agent_quote_review",lead_source_page:"for-travel-agents",audience_type:"agent",message:null},"AGENT QUOTE REVIEW"],
  ["traveller quote or trip callback",{lead_source_type:"traveler_quote_unlock",lead_source_page:"for-travelers",audience_type:"traveler",message:null},"TRAVELER QUOTE UNLOCK"],
  ["developer question",{lead_source_type:"integration_query",lead_source_page:"developers",audience_type:"developer"},"INTEGRATION QUERY"],
  ["sandbox access request",{lead_source_type:"sandbox_access_request",lead_source_page:"integrations",audience_type:"developer"},"SANDBOX ACCESS REQUEST"],
  ["production access request",{lead_source_type:"production_access_request",lead_source_page:"integrations",audience_type:"developer"},"PRODUCTION ACCESS REQUEST"]]){
  test("live "+label+": Shibani's verified private brief and never a customer message",async()=>{
    const w=privateOnly(lead);
    assert.equal(await w.run(),204);
    assert.equal(w.cardOwner,630640);assert.equal(w.cardPuts,1);assert.equal(w.posts.length,2);assert.equal(w.customer.length,0);
    assert.ok(w.posts[1].startsWith("🟠 WEBSITE LEAD · "+heading+"\n"));
    assert.ok(w.posts[1].includes("Asha Rao · +91"+phone+" · asha@example.invalid"));
    assert.ok(w.posts[1].includes("Assigned to Shibani · "+ref+" (staff only)"));
    assert.ok(w.posts[1].endsWith("No WhatsApp opt-in. Do not message on WhatsApp."));
    assert.doesNotMatch(w.posts[0],/Asha|example\.invalid|9000000003/); // the placeholder carries no customer detail
    assert.deepEqual(w.steps.map(([s])=>s).filter(s=>s!=="check"),["card","staff_only"]);
    assert.deepEqual(w.steps.at(-1),["staff_only",{reason:"no_opt_in"}]);
    assert.ok(w.calls.every(([,path])=>!path.includes("whatsapp")) && w.seen.every(x=>!x.startsWith("65514") && x!=="send"));
    assert.equal(await w.run(),403);assert.equal(w.posts.length,2);assert.equal(w.cardPuts,1); // one brief, never repeated
  });
}
test("live email-only enquiry: Shibani's brief carries the email, no mobile, and nothing is sent",async()=>{
  const w=privateOnly({lead_source_type:"integration_query",lead_source_page:"developers",mobile_number:null},{phone:""});
  assert.equal(await w.run(),204);
  assert.equal(w.cardOwner,630640);assert.equal(w.customer.length,0);
  assert.ok(w.posts[1].includes("\nAsha Rao · asha@example.invalid\n"));assert.doesNotMatch(w.posts[1],/\+91/);
  assert.deepEqual(w.steps.at(-1),["staff_only",{reason:"no_opt_in"}]);
  assert.ok(w.calls.every(([,path])=>!path.includes("whatsapp")) && w.seen.every(x=>!x.startsWith("65514")));
});
test("live: an enquiry with neither a callable mobile nor an email is refused before any ticket",async()=>{
  const w=privateOnly({lead_source_type:"contact_form",mobile_number:null,email:null},{phone:""});
  await w.run();
  assert.equal(w.calls.length,0);assert.equal(w.customer.length,0);assert.equal(w.steps.at(-1)[0],"review");
});
test("live insurance_query: Nanci's private brief only, with or without a mobile",async()=>{
  for(const [lead,task] of [[{},{}],[{mobile_number:null},{phone:""}]]){
    const w=privateOnly({lead_source_type:"insurance_query",insurance_flag:true,audience_type:"traveler",message:"Cover",...lead},
      {route:"nanci",agent:630633,...task});
    assert.equal(await w.run(),204);
    assert.equal(w.cardOwner,630633);assert.equal(w.posts.length,2);assert.equal(w.customer.length,0);
    assert.ok(w.posts[1].startsWith("🟠 WEBSITE LEAD · TRAVEL INSURANCE · DIRECT CUSTOMER\n"));
    assert.ok(w.posts[1].includes("Assigned to Nanci") && w.posts[1].endsWith("No WhatsApp opt-in. Do not message on WhatsApp."));
    assert.deepEqual(w.steps.at(-1),["staff_only",{reason:"no_opt_in"}]);
    assert.ok(w.calls.every(([,path])=>!path.includes("whatsapp")) && w.seen.every(x=>!x.startsWith("65514")));
  }
});
test("live: even a task wrongly marked as opted in can never message a customer on Shibani's route",async()=>{
  const w=privateOnly({lead_source_type:"demo_request",metadata_json:{website_whatsapp:{version:"website_enquiry_v1",granted:true}}},{opted:true});
  assert.equal(await w.run(),204);
  assert.equal(w.cardOwner,630640);assert.equal(w.posts.length,2);assert.equal(w.customer.length,0);
  assert.deepEqual(w.steps.at(-1),["staff_only",{reason:"no_template"}]);
  assert.ok(!w.steps.some(([s])=>s==="reserve_send"));
  assert.ok(w.calls.every(([,path])=>!path.includes("whatsapp")) && w.seen.every(x=>!x.startsWith("65514")));
});
test("live: when the database refuses the reservation a private-only insurance_query cannot reach the provider",async()=>{
  // The worker trusts the database for Nanci's route. The database test proves it refuses; this proves a refusal is final.
  const w=privateOnly({lead_source_type:"insurance_query",insurance_flag:true,audience_type:"traveler",
    metadata_json:{website_whatsapp:{version:"website_enquiry_v1",granted:true}}},{route:"nanci",agent:630633,opted:true},{deny:"reserve_send"});
  await w.run();
  assert.equal(w.posts.length,2);assert.equal(w.customer.length,0);assert.equal(w.steps.at(-1)[0],"review");
  assert.ok(w.calls.every(([,path])=>!path.includes("/bulk/")));
});
test("live: Shibani's brief that cannot be confirmed, or lands with another owner, is held for review and never repeated",async()=>{
  for(const change of [{lostBrief:true},{lands:630633},{unchanged:true}]){
    const w=privateOnly({lead_source_type:"contact_form"},{},change);
    await w.run();await w.run();
    assert.equal(w.customer.length,0);assert.ok(w.cardPuts<=1);assert.ok(w.posts.length<=2);
    assert.equal(w.steps.at(-1)[0],"review");assert.ok(!w.steps.some(([s])=>s==="card" || s==="reserve_send"));
  }
});
test("live never runs a Shibani task for another owner, another route's kind or a pilot",async()=>{
  for(const task of [{agent:630633},{agent:630635},{pilot:true}]){
    const w=privateOnly({lead_source_type:"contact_form"},task);
    assert.equal(await w.run(),403);assert.equal(w.calls.length,0);
    assert.deepEqual(w.steps.at(-1),["review",{reason:"binding_mismatch"}]);
  }
  for(const lead of [{lead_source_type:"traveler_emi_enquiry"},{lead_source_type:"insurance_query"},{lead_source_type:"contact_form",insurance_flag:true},
    {lead_source_type:"contact_form",metadata_json:{website_intent:"agent_onboarding"}}]){
    const w=privateOnly(lead);await w.run();
    assert.equal(w.calls.length,0);assert.equal(w.customer.length,0);assert.equal(w.steps.at(-1)[0],"review");
  }
});
