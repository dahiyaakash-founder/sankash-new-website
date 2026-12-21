import { test } from "node:test";
import assert from "node:assert/strict";
import { sender, template, generalTemplate, agents } from "../functions/_shared/website-hello.ts";
import { parseV5 } from "../functions/_shared/website-wa-receipt.ts";
import { inspectHistory, runThread } from "../functions/_shared/website-thread.ts";
const accepted = Date.now()-5000;
const t = new Date(accepted+2800).toISOString();
const kind = "website_whatsapp_v5";
const mobile="9000000002";
const msg = "wamid.FakeForReceiptTest123==";
const base={kind,customerNumber:"91"+mobile,integratedNumber:sender,ts:t};
const delivery={...base,direction:"1",eventName:"Delivered",requestId:"web-test-1",templateName:template,uuid:msg};
const inbound={...base,direction:0,replyMsgId:msg,contentType:"button",button:JSON.stringify({text:"Hi",payload:"Hi"})};
const job={lead_id:"QA",lease:"lease",action:"lookup",route:"jaya",phone:mobile,reference:"SK-0123456789AB",
  firstName:"Test",destination:"Maldives",channel_id:null,namespace:"11111111_2222_3333_4444_555555555555"};
const lead={id:job.lead_id,mobile_number:mobile,full_name:"Test",lead_source_type:"traveler_emi_enquiry",
  metadata_json:{website_whatsapp:{version:"website_enquiry_v1",granted:true},enquiry_destination:"Maldives"}};
const receipt={created_at:new Date(accepted-6000).toISOString(),accepted_at:new Date(accepted).toISOString(),
  provider_id:delivery.requestId,delivery:"delivered",confirmedReply:{when:t,kind:"button"}};
const row={channel:"synthetic",timetoken:Date.parse(t),message:{type:"whatsapp",message_type:"button",sender_id:null,content:{text:"Hi"}}};
const history=(data=[row])=>({success:true,data:{window_expired:false,data}});

test("keep MSG91 request and Meta message IDs separate, discard unrelated or unquoted events",()=>{
  const a=parseV5(delivery),b=parseV5(inbound);
  assert.equal(a.request,delivery.requestId);
  assert.equal(a.kind,"delivered");
  assert.equal(a.metaId,b.metaId);
  assert.equal(b.kind,"button");
  assert.equal(b.request,null);
  assert.equal(parseV5({...inbound,contentType:"text",text:"my private message",button:""}).kind,"reply");
  assert.ok(!JSON.stringify(b).includes("payload"));
  for(const q of [{...delivery,templateName:"other"},{...inbound,integratedNumber:"other"},
    {...inbound,customerNumber:"invalid"},{...inbound,ts:"untrusted"},{...inbound,replyMsgId:"web-test-1"},
    {...inbound,replyMsgId:""},{...inbound,button:"invalid"},{...inbound,contentType:"image"}])
      assert.equal(parseV5(q),null);
  for(const s of [{text:"Stop",ts:null},{button:'{"text":"STOP"}',replyMsgId:""}])
    assert.deepEqual(parseV5({...inbound,...s}),{kind:"stop",phone:mobile});
});

test("a Hi alone, echo, stale, duplicate, wrong reply type or expired chat cannot authorize handoff",()=>{
  const inspect=(r,h)=>inspectHistory(job,r,"synthetic",h);
  assert.ok(inspect(receipt,history()).hasReference);
  for(const r of [{confirmedReply:null},{provider_id:null},{delivery:"sent"},{delivery:"failed"},
    {confirmedReply:{when:new Date(accepted+32000).toISOString(),kind:"button"}}])
      assert.equal(inspect({...receipt,...r},history()).hasReference,false);
  for(const update of [{sender_id:42},{is_echo_message:true},{is_deleted:true},{status:"sent"},
    {message_type:"text"},{content:{text:"No"}}])
      assert.equal(inspect(receipt,history([{...row,message:{...row.message,...update}}])).hasReference,false);
  assert.equal(inspect(receipt,{success:true,data:{data:[row],window_expired:true}}).hasReference,false);
  assert.throws(()=>inspect(receipt,history([row,row])),/ambiguous/);
});

for (const scenario of ["tnpl","insurance","onboarding","stop","owned","wrong-inbox","no-reply","no-proof","repeated"]) {
  test("V5 without a mirrored template — "+scenario,async()=>{
    const nanci=["insurance","onboarding"].includes(scenario);
    const j=nanci?{...job,route:"nanci"}:job;
    const l=nanci?{...lead,lead_source_type:"contact_form",insurance_flag:scenario==="insurance",
      metadata_json:{...lead.metadata_json,website_intent:scenario==="onboarding"?"agent_onboarding":null}}:lead;
    const rm=agents[j.route].id;
    const writes=[];
    let owner=null,rows=null;
    const ticket={id:987,channel:"synthetic",origin:"whatsapp",state:"open",is_blocked:false,is_deleted:false,
      whatsapp_number:sender,customer_number:"+91"+mobile,inbox_ids:[{inbox_id:scenario==="wrong-inbox"?999:8102,origin:"whatsapp"}]};
    const http=async(url,opts)=>{
      const u=new URL(url),body=opts.body?JSON.parse(opts.body):null;
      if(u.host==="api.msg91.com"){
        assert.equal(u.pathname,"/api/v5/whatsapp/whatsapp-outbound-message/bulk/");
        assert.equal(opts.headers.authkey,"web-only");
        assert.equal(body.payload.template.name,nanci?generalTemplate:template);
        assert.deepEqual(body.payload.template.to_and_components.map(r=>r.to),[["91"+mobile]]);
        assert.ok(!opts.headers["hello-session"] && !JSON.stringify(body).includes(j.reference));
        writes.push("template");return Response.json({status:"success",request_id:delivery.requestId});
      }
      assert.equal(u.host,"api.phone91.com");
      assert.equal(opts.headers["hello-session"],"verified-operator");
      assert.equal(opts.headers.authkey,undefined);
      if(u.pathname==="/v3/pubnub-channels/"){
        assert.equal(u.searchParams.get("cc_inboxes"),"65514");
        return Response.json({total_chat_count:rows?1:0,chat_channels:rows?[ticket]:[]});
      }
      if(u.pathname==="/v3/get-history/")return Response.json(history(rows));
      if(u.pathname==="/v3/pubnub-channels/987"){
        if(opts.method==="PUT"){
          assert.deepEqual(body,{assignee_type:"agent",assignee_id:rm});
          writes.push("assign");owner=rm;return Response.json({success:true});
        }
        return Response.json({...ticket,assignee_id:owner,assignee_type:owner?"agent":null});
      }
      assert.equal(u.pathname,"/v2/send/");
      assert.equal(body.type,"note");
      assert.equal(body.chat_id,ticket.id);
      assert.ok(body.content.text.includes(j.reference)&&body.content.text.includes("+91"+mobile));
      assert.ok(body.content.text.includes(nanci?(scenario==="insurance"?"TRAVEL INSURANCE":"AGENT ONBOARDING"):"TNPL · DIRECT CUSTOMER"));
      assert.ok(body.content.text.includes("Acknowledgement sent to customer"));
      writes.push("note");
      rows.unshift({...row,message:body});
      return Response.json({success:true});
    };
    const run=(j,r)=>runThread(j,l,r,"web-only","verified-operator",false,async()=>true,http);
    const out=await run({...j,action:"send"},{created_at:receipt.created_at});
    assert.equal(out.result,"accepted");
    assert.equal((await run(j,{...receipt,confirmedReply:null})).result,"waiting");
    assert.deepEqual(writes,["template"]);
    if(scenario!=="no-reply")rows=[row];
    if(scenario==="owned")owner=630640;
    if(scenario==="stop")rows.unshift({...row,message:{...row.message,message_type:"text",content:{text:"STOP"}}});
    const done=await run(j,scenario==="no-proof"?{...receipt,confirmedReply:null}:receipt);
    if(["owned","wrong-inbox","stop","no-reply","no-proof"].includes(scenario)){
      assert.notEqual(done.result,"assigned");assert.deepEqual(writes,["template"]);return;
    }
    assert.equal(done.result,"assigned");
    assert.equal(done.agent,rm);
    if(scenario==="repeated")assert.equal((await run(j,receipt)).result,"assigned");
    assert.deepEqual(writes,["template","assign","note"]);
  });
}

import {deliveryTrial} from "../functions/_shared/website-v5-trial.ts";
test("the opt-in delivery trial checks all queues and cannot write a note, assign or replay",async()=>{
  for(const scenario of ["fresh","previous","blocked","expired","unknown","lookup","revoke"]) {
    const calls=[];
    const http=async(url,opts)=>{
      const u=new URL(url);
      calls.push([u.pathname,opts.method]);
      assert.equal(opts.headers["hello-session"],undefined);
      if(opts.method==="GET") {
        assert.equal(u.searchParams.get("queue"),"91"+mobile);
        assert.equal(u.searchParams.get("cc_inboxes"),"65514");
        if(scenario==="blocked")return new Response("",{status:403});
        if(scenario==="unknown")return Response.json({chat_channels:[]});
        if(scenario==="previous"&&u.searchParams.get("type")==="close")return Response.json({chat_channels:[{}],total_ticket_count:1});
        return Response.json({chat_channels:[],total_ticket_count:0});
      }
      assert.equal(u.host,"api.msg91.com");
      assert.equal(calls.length,4);
      return Response.json({status:"success",request_id:"trial-001"});
    };
    const j={...job,action:scenario==="lookup"?"lookup":"send"};
    const result=await deliveryTrial(j,lead,"test",async()=>scenario!=="expired" && (scenario!=="revoke"||calls.length===0),http);
    assert.equal(result.result,scenario==="fresh"?"accepted":"review");
    assert.equal(result.reason,{
      fresh:"await_ticket",previous:"ambiguous_match",blocked:"hello_open_http_403",expired:"no_permission",
      unknown:"ambiguous_match",lookup:"no_permission",revoke:"no_permission",
    }[scenario]);
    assert.match(result.reason,/^[a-z0-9_]{1,40}$/);
    assert.equal(calls.filter(c=>c[1]!=="GET").length,scenario==="fresh"?1:0);
    if(scenario==="fresh")assert.deepEqual(result,{result:"accepted",provider:"trial-001",reason:"await_ticket"});
  }
});

test("delivery trial reports only the exact sanitized Hello GET or WhatsApp POST HTTP failure",async()=>{
  const sendJob={...job,action:"send"};
  const empty=()=>Response.json({chat_channels:[],total_ticket_count:0,total_chat_count:0});
  for(const [at,type] of ["open","snooze","close"].entries()) {
    for(const status of [401,403,503]) {
      const calls=[];
      const http=async(url,opts)=>{
        const u=new URL(url);
        calls.push(opts.method);
        if(opts.method==="POST")return new Response("private provider body",{status:500});
        if(u.searchParams.get("type")===type)return new Response("private provider body",{status});
        return empty();
      };
      const out=await deliveryTrial(sendJob,lead,"sensitive-key",async()=>true,http);
      assert.deepEqual(out,{result:"review",reason:`hello_${type}_http_${status}`});
      assert.equal(calls.length,at+1);
      assert.equal(calls.filter(method=>method==="POST").length,0);
      assert.match(out.reason,/^[a-z0-9_]{1,40}$/);
      assert.doesNotMatch(JSON.stringify(out),/private|sensitive|9000000002|SK-|https?:|authkey/);
    }
  }
  for(const status of [401,403,429,500]) {
    const calls=[];
    const http=async(url,opts)=>{
      calls.push(opts.method);
      return opts.method==="POST" ? new Response("private provider body",{status}) : empty();
    };
    const out=await deliveryTrial(sendJob,lead,"sensitive-key",async()=>true,http);
    assert.deepEqual(out,{result:"review",reason:`whatsapp_send_http_${status}`});
    assert.deepEqual(calls,["GET","GET","GET","POST"]);
    assert.match(out.reason,/^[a-z0-9_]{1,40}$/);
    assert.doesNotMatch(JSON.stringify(out),/private|sensitive|9000000002|SK-|https?:|authkey/);
  }
});

test("delivery trial keeps malformed or ambiguous sends contained with exactly one POST",async()=>{
  for(const response of [Response.json({status:"success"}),new Error("synthetic lost response")]) {
    const calls=[];
    const http=async(_url,opts)=>{
      calls.push(opts.method);
      if(opts.method!=="POST")return Response.json({chat_channels:[],total_ticket_count:0,total_chat_count:0});
      if(response instanceof Error)throw response;
      return response.clone();
    };
    const out=await deliveryTrial({...job,action:"send"},lead,"sensitive-key",async()=>true,http);
    assert.deepEqual(out,{result:"review",reason:"send_unconfirmed"});
    assert.deepEqual(calls,["GET","GET","GET","POST"]);
    assert.doesNotMatch(JSON.stringify(out),/sensitive|9000000002|SK-|https?:|authkey/);
  }
});
