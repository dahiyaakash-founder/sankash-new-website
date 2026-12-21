// Node 24. These tests never make a network request.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { generateKeyPairSync, createHash } from "node:crypto";
import { processJob, inbound, sender, template } from "../../services/website-hello/provider.ts";
import { makeRelay, messageHints, runOne, hookHandler } from "../../services/website-hello/worker.mjs";

const job = { lead_id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", lease:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", action:"send", phone:"9000000000", route:"jaya", reference:"SK-17BB3D808618", channel_id:null };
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

for(const [route,name] of [["jaya","Jaya"],["shibani","Shibani"],["ayushi","Ayushi"]]) {
  test("a new "+route+" enquiry sends one minimal template and awaits a ticket", async()=>{
    const {calls, run}=mock(list(),accepted);
    const result=await run({...job,route,notes:"private",message:"private",quote_file_url:"secret"});
    assert.deepEqual(result,{result:"accepted",provider:"synthetic123",reason:"await_ticket"});
    assert.equal(calls.length,2);
    assert.equal(calls[0].url.searchParams.get("cc_inboxes"),"65514");
    assert.equal(calls[0].url.searchParams.get("queue"),"91"+job.phone);
    assert.equal(calls[1].opts.method,"POST");
    assert.equal(calls[1].opts.redirect,"error");
    assert.equal(calls[1].url.host,"control.msg91.com");
    assert.equal(calls[1].json.integrated_number,"919289306006");
    assert.equal(calls[1].json.payload.template.name,"sk_website_enquiry_v1");
    assert.deepEqual(calls[1].json.payload.template.to_and_components,[{to:["91"+job.phone],
      components:{body_1:{type:"text",value:job.reference},body_2:{type:"text",value:name}}}]);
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
  assert.deepEqual(inbound(body),{phone:job.phone,stop:true});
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
let handler;
const { publicKey, privateKey }=generateKeyPairSync("ed25519");
const publicPart=Buffer.from(publicKey.export({format:"jwk"}).x,"base64url").toString("base64");
const env={SUPABASE_SERVICE_ROLE_KEY:"website-only",SUPABASE_URL:"https://local.invalid",
  WEBSITE_HELLO_WORKER_PUBLIC_KEY:publicPart};
const calls=[];
let claimed=job;
const seen=new Set();
globalThis.Deno={env:{get:name=>env[name]},serve:fn=>{handler=fn;}};
globalThis.fixtureClient=()=>({rpc:async (name,args)=>{
  calls.push({name,args});
  if (name!=="website_hello_claim_once") return {data:true};
  if (seen.has(args._nonce)) return {data:null};
  seen.add(args._nonce);
  return {data:claimed};
}});
const hooks=registerHooks({resolve(spec,ctx,next) {
  if(spec.startsWith("https://esm.sh/@supabase/")) return {shortCircuit:true,url:"data:text/javascript,export const createClient=globalThis.fixtureClient"};
  return next(spec,ctx);
}});
await import("../functions/website-hello/index.ts");
hooks.deregister();
const url="https://local.invalid/functions/v1/website-hello";
const record=[];
const transport=async(endpoint,opts)=>{
  assert.equal(endpoint,url);
  assert.equal(opts.redirect,"error");
  assert.doesNotMatch(JSON.stringify(opts),/provider-key|website-only/);
  record.push(opts);
  return handler(new Request(endpoint,opts));
};
const relay=makeRelay(url,privateKey,transport);
const pilotHash=createHash("sha256").update(job.phone).digest("hex");
const config={auth:"provider-key",approved:template,mode:"pilot",pilotHash};

test("a browser, a different signer, an altered request and a stale signature cannot access the queue",async()=>{
  calls.length=0;
  assert.equal((await handler(new Request(url,{method:"POST",body:"{}"}))).status,403);
  await assert.rejects(makeRelay(url,generateKeyPairSync("ed25519").privateKey,transport)({op:"claim"}));
  assert.equal(calls.length,0);
  const old=Date.now;
  try {
    Date.now=()=>old()-60_000;
    await makeRelay(url,privateKey,async(_,opts)=>{record.push(opts);return new Response(null,{status:204})})({op:"claim"});
  } finally { Date.now=old; }
  assert.equal((await handler(new Request(url,record.at(-1)))).status,403);
  assert.equal(calls.length,0);
  await assert.rejects(relay({op:"claim",phone:"other"}));
  assert.equal(calls.length,0);
  await relay({op:"claim"});
  const saved=record.at(-1);
  assert.equal((await handler(new Request(url,{...saved,body:saved.body.replace("claim","other")}))).status,403);
  assert.equal((await handler(new Request(url,saved))).status,204);
  assert.equal(calls[0].args._nonce,calls[1].args._nonce);
});
test("both switches and a pilot allowlist are required before outbound access",async()=>{
  calls.length=0;
  const net=mock();
  for(const setting of [{mode:"off"},{auth:""},{pilotHash:""},{approved:"other"}]) {
    assert.equal(await runOne({...config,...setting},relay,messageHints(),net.http),"off");
  }
  assert.equal(calls.length,0);
  assert.equal(await runOne({...config,pilotHash:"a".repeat(64)},relay,messageHints(),net.http),"review");
  assert.equal(calls.at(-1).args._reason,"pilot_mismatch");
  assert.equal(net.calls.length,0);
});
test("signed handoff contacts only the provider with its key and verifies assignment in a second job",async()=>{
  calls.length=0;
  claimed=job;
  const net=mock(list(),accepted,list(channel),list(channel),{success:true},list(owned));
  assert.equal(await runOne(config,relay,messageHints(),net.http),"accepted");
  assert.deepEqual(calls.map(x=>x.name),["website_hello_claim_once","website_hello_permitted","finish_website_hello"]);
  assert.equal(calls[2].args._lead_id,job.lead_id);
  assert.equal(calls[2].args._lease,job.lease);
  assert.equal(calls[2].args._provider_id,"synthetic123");
  claimed=lookup;
  assert.equal(await runOne(config,relay,messageHints(),net.http),"assigned");
  assert.equal(calls.at(-1).args._agent_id,630635);
  assert.equal(calls.at(-1).args._channel_id,101);
  assert.deepEqual(net.calls.map(x=>x.opts.method),["GET","POST","GET","GET","PUT","GET"]);
  assert.ok(net.calls.every(x=>x.url.host==="control.msg91.com" && x.opts.headers.authkey==="provider-key"));
  claimed=null;
  assert.equal(await runOne(config,relay,messageHints(),net.http),"idle");
  claimed=job;
});
test("unauthenticated hooks are refused, STOP is durable, other text stays out of the website",async()=>{
  const hints=messageHints();
  const secret="h".repeat(36);
  const handle=hookHandler(secret,relay,hints);
  const body={kind:"website_whatsapp_inbound_v1",customerNumber:"91"+job.phone,integratedNumber:sender,text:"STOP"};
  const deliver=async (key,payload=body)=>{
    const req=Object.assign([Buffer.from(JSON.stringify(payload))],{method:"POST",url:"/website-hello/inbound",headers:{"x-sk-website-hook":key}});
    let code;
    await handle(req,{writeHead:n=>{code=n;},end(){}});
    return code;
  };
  calls.length=0;
  assert.equal(await deliver(""),403);
  assert.equal(await deliver(secret,{...body,text:"hello"}),200);
  assert.equal(await deliver(secret,{...body,text:"Hi "+job.reference}),200);
  assert.equal(calls.length,0);
  assert.equal(hints.matches(job.phone,job.reference),true);
  assert.equal(hints.matches("8000000000",job.reference),false);
  assert.equal(await deliver(secret),200);
  assert.deepEqual(calls,[{name:"suppress_website_hello",args:{_phone:job.phone}}]);
});
