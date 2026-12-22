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
      return one({id:17,origin:"chat",customer_name:w.client.customer_name,inbox_ids:[{origin:"chat",inbox_id:56619}],
        is_blocked:false,is_deleted:false,assignee_type:w.cardOwner?"agent":null,assignee_id:w.cardOwner,
        last_message_by:"client",last_message:{message:{content:{text:w.posts.at(-1)}}},...w.override});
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
