// Synthetic mailbox and mocked HTTP only. No live account, email content or provider call.
import { describe, it, expect } from "vitest";
import { allowed, credentials, reader, position, syncMailbox as readNew, syncOlder, normalise, GATEWAY, BATCH, type Http } from "../../supabase/functions/_shared/work/gmail";
import { triage } from "../../supabase/functions/_shared/work/triage";
import { ingest, ingestBatch, tick } from "../../supabase/functions/_shared/work/engine";
import { buildAiInput, refreshSummary } from "../../supabase/functions/_shared/work/ai";
import { DEFAULT_HOURS as H } from "../../supabase/functions/_shared/work/sla";
import { MemoryStore } from "./work/memory-store";
// One whole run as the worker does it: new mail first, then (when asked) one small page of older mail from the position new mail left behind.
const syncMailbox=async(r:ReturnType<typeof reader>,src:{cursor:string|null;activation_at:string},at:Date,_pages=1,older=0):Promise<Awaited<ReturnType<typeof readNew>>&{older:string}>=>{
 const a=await readNew(r,src,at);if(!older||!a.complete)return {...a,older:"reading"};
 const b=await syncOlder(r,{...src,cursor:a.cursor},at);return {...a,events:[...a.events,...b.events],cursor:b.cursor,older:b.older};
};
const ACT = "2026-12-23T04:30:00Z", now = new Date("2026-12-23T06:00:00Z"), sec = (s: Date | string) => Math.floor(new Date(s).getTime()/1000);
const m = (id: string, text: string, heads: Record<string,string> = {}, mins = 5, labels: string[] = []) => ({ id, labelIds: labels, internalDate: String(Date.parse(ACT)+mins*60000),
  payload: { mimeType: "text/plain", body: { data: btoa(text) }, headers: Object.entries({"Message-ID": `<${id}@synthetic.example>`, From: "Person <requester@synthetic.example>", To: "support@sankash.in", ...heads}).map(([name,value])=>({name,value})) }});
type Options = { account?: any; pages?: string[][]; pageFailure?: boolean; batchFailure?: boolean; drop?: string; extra?: any; badToken?: boolean; olderFailure?: boolean; busy?: boolean; byTime?: boolean };
function gateway(box: Record<string,any>, o: Options={}) {
 const calls: string[] = [], read: string[] = []; let retried=false;
 const http: Http = async (url, init) => {
  expect(init.redirect).toBe("error"); expect(allowed(init.method,url,init.body)).toBe(true);
  calls.push(init.method+" "+url); const json=(x:any,status=200)=>Response.json(x,{status});
  if(url.includes("/profile"))return json("account" in o ? o.account : {emailAddress:"akash@sankash.in"});
  if(url.includes("/messages?")) {
   const p=new URL(url).searchParams, i=Number(p.get("pageToken")||0), q=p.get("q")!;
   if(o.badToken&&i)return json({},400); if(o.pageFailure&&i)return json({},503);
   const before=Number(/before:(\d+)/.exec(q)![1]), from=Number(/after:(\d+)/.exec(q)![1]); if(o.olderFailure&&from<sec(ACT)-8*86400)return json({},503);
   const size=Number(p.get("maxResults")), all=Object.keys(box).filter(id=>!o.byTime||(Number(box[id].internalDate)/1000>from&&Number(box[id].internalDate)/1000<before)), pages=o.pages ?? Array.from({length:Math.ceil(all.length/size)},(_,k)=>all.slice(k*size,(k+1)*size)); if(!all.length)return new Response(null,{status:204});return json({messages:(pages[i]??[]).map(id=>({id})), ...(i+1<pages.length?{nextPageToken:String(i+1)}:{})});
  }
  if(url===BATCH){
   if(o.batchFailure)return json({},500);
   const ids=[...init.body!.matchAll(/messages\/([A-Za-z0-9_-]+)\?/g)].map(x=>x[1]);read.push(...ids);
   const busy=o.busy&&!retried;retried=true;
   const out=ids.filter((id,i)=>id!==o.drop&&!(busy&&i%2)).map(id=>box[id]);if(o.extra)out.push(o.extra);
   return new Response(out.map(x=>`--test\r\nContent-Type: application/http\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(x)}\r\n`).join("")+"--test--",{headers:{"Content-Type":"multipart/mixed; boundary=test"}});
  }throw Error("unmocked request");
 };
 return {r:reader(http,"synthetic-key","synthetic-key",async()=>{}),calls,read};
}
const src=(cursor: string|null=null)=>({cursor,activation_at:ACT});
const put=async(s:MemoryStore,x:any)=>{const ev=normalise(x,new Date(ACT));return ev?await ingest(s,H,ev,now):{result:"excluded",reason:"not_business"};};
const local=(text:string,x:Partial<Parameters<typeof triage>[0]>={})=>triage({text,groups:[],bulk:false,staff:false,...x},now);

describe("fixed private read boundary",()=>{
 it("pins only the confirmed mapping without dynamic selection or fallback",()=>{
  const get=(v:Record<string,string>)=>credentials(n=>v[n]);
  expect(get({LOVABLE_API_KEY:"a",GOOGLE_MAIL_API_KEY:"b",GOOGLE_MAIL_API_KEY_1:"c",OPS_EMAIL_CONNECTION_KEY_NAME:"GOOGLE_MAIL_API_KEY_1"})).toEqual({lovableKey:"a",connectionKey:"b"});
  expect(get({LOVABLE_API_KEY:"a",GOOGLE_MAIL_API_KEY_1:"c"})).toBeNull();expect(get({GOOGLE_MAIL_API_KEY:"a"})).toBeNull();
 });
 it("accepts only the exact account check and one fixed bounded query, with explicit field masks",()=>{
  const url=(q:string)=>GATEWAY+"/users/me/messages?"+new URLSearchParams({q,fields:"messages(id),nextPageToken",maxResults:"100"});
  expect(allowed("GET",GATEWAY+"/users/me/profile?fields=emailAddress")).toBe(true);
  const groups="{to:insurance@sankash.in cc:insurance@sankash.in list:insurance@sankash.in deliveredto:insurance@sankash.in to:support@sankash.in cc:support@sankash.in list:support@sankash.in deliveredto:support@sankash.in to:insuranceclaims@sankash.in cc:insuranceclaims@sankash.in list:insuranceclaims@sankash.in deliveredto:insuranceclaims@sankash.in} -in:drafts -in:chats",range=" after:1796063399 before:1796469600";
  expect(allowed("GET",url(groups+range))).toBe(true);
  expect(allowed("GET",url(groups+" after:1796063398 before:1796469600"))).toBe(false); // one second before 1 December in India
  expect(allowed("GET",url("-in:drafts -in:chats"+range))).toBe(false); // the whole mailbox
  for(const q of ["", "in:anywhere", "list:support@sankash.in after:1796063399 before:1766469600", groups+range+" OR from:someone", groups, groups.replace("support@","ceo@")+range] )expect(allowed("GET",url(q))).toBe(false);
  for(const path of ["history", "threads/abc123", "messages/abc123/attachments/a", "labels", "drafts", "profile"] )expect(allowed("GET",GATEWAY+"/users/me/"+path)).toBe(false);
  expect(allowed("POST",BATCH,"GET /gmail/v1/users/me/threads/abc12345?format=minimal HTTP/1.1")).toBe(false);
  expect(allowed("POST",GATEWAY+"/users/me/messages/send","{}")).toBe(false);
  expect(allowed("GET",url(groups+range)+"&includeSpamTrash=true")).toBe(false);
 });
 it("fails before any search on a wrong or missing account and checks it each run",async()=>{
  for(const account of [{emailAddress:"unapproved@synthetic.example"},{},null]){
   const g=gateway({}, {account});await expect(syncMailbox(g.r,src(),now,1,0)).rejects.toThrow("connection_unverified");expect(g.calls).toHaveLength(1);
  }
  const g=gateway({});await syncMailbox(g.r,src(),now,1,0);await syncMailbox(g.r,src(),now,1,0);expect(g.calls.filter(x=>x.includes("/profile"))).toHaveLength(2);
 });
});

describe("content route, never category by recipient",()=>{
 for(const groups of [[],["support@sankash.in"],["insurance@sankash.in"],["insuranceclaims@sankash.in"],["support@sankash.in","insuranceclaims@sankash.in"]]){
  it(`real claim goes through regardless of provenance ${groups.join("+")||"direct"}`,()=>expect(local("Please register my insurance claim; medical bills attached",{groups})).toMatchObject({keep:true,queue:"claims"}));
  it(`issuance CC'd to claims stays issuance ${groups.join("+")||"direct"}`,()=>expect(local("Please issue travel insurance for two adults",{groups})).toMatchObject({keep:true,queue:"issuance"}));
 }
 it("keeps direct, sensitive, ambiguous and possibly medical cover requests with the owner",()=>{
  expect(local("Please register my motor insurance claim")).toMatchObject({queue:"claims",privacy:"private"}); // may be the owner's own cover
  expect(local("Portal login not working")).toMatchObject({queue:"support",privacy:"private"});
  expect(local("Please issue travel insurance, confidential client details",{groups:["insurance@sankash.in"]})).toMatchObject({queue:"issuance",privacy:"private"});
  expect(local("Please look into our passenger's travel matter",{groups:["support@sankash.in"]})).toMatchObject({keep:true,queue:"general",privacy:"private",unclear:true});
  expect(local("Need travel insurance; does it cover pre-existing medical illness?")).toMatchObject({queue:"issuance",privacy:"private"});
 });
 it("uses current unquoted words before an old claim subject or quoted request",()=>{
  expect(local("Please issue a new travel policy\nOn yesterday someone wrote:\n> Please register my claim",{subject:"Re: Claim status",groups:["support@sankash.in"]})).toMatchObject({queue:"issuance"});
  expect(local("Still waiting, please check\nOn yesterday someone wrote:\n> Please register my claim",{subject:"Re: Claim status"})).toMatchObject({queue:"claims",unclear:true});
 });
 it("flags explicit and repeated escalation including a claim",()=>{
  expect(local("Escalate my claim status, this is my third reminder")).toMatchObject({queue:"claims",escalate:"asked"});
  expect(local("Still waiting for my policy to be issued")).toMatchObject({queue:"issuance",escalate:"chased"});
 });
 for(const text of ["Dinner with family tonight?","Payroll salary and candidate interview","Investor cap table, term sheet, valuation","Accounting audit ledger and GST tax return", "OTP is 123456. Do not share this code", "Claim your free voucher now, limited-time sale", "Insurance webinar newsletter, unsubscribe", "Group membership: you have been added", "Delivery status notification: undeliverable", "Automatic reply: out of office"])
  it("leaves nonbusiness mail without individual records: "+text.split(" ").slice(0,3).join(" "),async()=>{
   const s=new MemoryStore();s.owner="owner-only";await put(s,m("private01",text,{Subject:text}));expect(s.cases).toHaveLength(0);expect(s.events).toHaveLength(0);expect(s.contacts.size).toBe(0);
  });
 it("does not reject a legitimate machine cancellation request merely for noreply",()=>expect(local("Please cancel the travel insurance policy",{from:"noreply@partner.example",subject:"Policy cancellation request"})).toMatchObject({keep:true,queue:"support"}));
});

describe("case privacy and replies",()=>{
 it("uses sanitized facts only, never raw email text, subject, identifiers or participant names in cases, events or AI",async()=>{
  const s=new MemoryStore();s.owner="owner-only";
  await put(s,m("claim001","Please update my insurance claim status. Patient Synthetic Alice is in Test Hospital. Policy POL-123456",{From:"Private Person <requester@synthetic.example>"}));
  expect(s.cases[0]).toMatchObject({queue:"claims",classification:"claims",owner_id:null,display_name:"Claim",reason:"Claim — asks for status"});
  expect(JSON.stringify([s.cases,s.events])).not.toMatch(/Synthetic Alice|Test Hospital|Patient|Private Person|POL-123456|requester@/);
  expect(buildAiInput(s.cases[0],s.events)).toBeNull();
  let called=false;await refreshSummary(s,s.cases[0],async()=>{called=true;return {}},now);expect(called).toBe(false);
 });
 it("group copies dedupe once, direct replies count only if linked and addressed to requester",async()=>{
  const s=new MemoryStore();s.owner="owner-only";
  const first=m("group001","Portal login is not working",{To:"support@sankash.in"});await put(s,first);
  expect((await put(s,{...first,id:"group009",payload:{...first.payload,headers:[...first.payload.headers,{name:"List-Id",value:"<insurance.sankash.in>"}]}})).result).toBe("duplicate");
  const reply={From:"Member <member@sankash.in>",Subject:"Re: Portal help",References:"<group001@synthetic.example>","In-Reply-To":"<group001@synthetic.example>","Authentication-Results":"mx; dmarc=pass header.from=sankash.in"};
  expect((await put(s,m("reply001","Access reset",{...reply,To:"partner@synthetic.example",Cc:"support@sankash.in"},15))).reason).toBe("internal_note");
  expect((await put(s,m("reply002","Access reset",{...reply,To:"requester@synthetic.example",Cc:"support@sankash.in","Authentication-Results":""},16))).reason).toBe("reply_unverified");
  await put(s,m("reply003","This is an automated message",{...reply,To:"requester@synthetic.example",Cc:"support@sankash.in"},17));expect(s.cases[0].first_human_response_at).toBeNull();
  expect(normalise(m("reply005","Access reset",{...reply,To:"requester@synthetic.example"},18),new Date(ACT))).toBeNull(); // not copied to a group: never read
  await put(s,m("reply004","Access reset",{...reply,To:"requester@synthetic.example",Cc:"support@sankash.in"},18));expect(s.cases).toHaveLength(1);expect(s.cases[0].first_human_response_at).not.toBeNull();expect(s.cases[0].state).toBe("in_progress");
  expect(JSON.stringify(s.events)).not.toContain("member@sankash");expect(s.cases[0].state).not.toBe("resolved");
 });
 it("the connected account's sent reply is trusted only with thread and correct recipient",async()=>{
  const s=new MemoryStore();await put(s,m("direct01","Please issue travel insurance"));
  await put(s,m("sent0001","Sent the quote",{From:"Owner <akash@sankash.in>",To:"requester@synthetic.example",Cc:"support@sankash.in",References:"<direct01@synthetic.example>",Subject:"Re: Request"},20,["SENT"]));
  expect(s.cases).toHaveLength(1);expect(s.cases[0].first_human_response_at).not.toBeNull();expect(JSON.stringify([s.cases,s.events])).not.toContain("akash");
 });
 it("same requester with a separate genuine need gets two cases; an uncertain same need stays together",async()=>{
  const s=new MemoryStore();s.owner="owner-only";
  await put(s,m("root0001","Please issue travel insurance"));
  await put(s,m("newneed1","Portal login is not working",{References:"<root0001@synthetic.example>",Subject:"Re: request"},10));
  expect(s.cases.map(c=>c.queue)).toEqual(["issuance","support"]);
  await put(s,m("chase001","Please issue travel insurance, still waiting",{References:"<root0001@synthetic.example>",Subject:"Re: request"},20));expect(s.cases).toHaveLength(2);
 });
 it("a private late copy protects previously linked safe work without rerouting other genuine needs",async()=>{
  const s=new MemoryStore();s.owner="owner-only";await put(s,m("root0002","Please issue travel insurance",{To:"insurance@sankash.in"}));
  expect(s.cases[0].classification).toBe("standard");
  await put(s,m("sensitive1","Please issue travel insurance. Confidential client details",{References:"<root0002@synthetic.example>",Subject:"Re: Request"},10));
  expect(s.cases[0].classification).toBe("private");expect(s.cases[0].queue).toBe("issuance");expect(s.events.every(e=>!e.snippet)).toBe(true);
 });
 it("unseen replies remain unknown, escalations dedupe and go only to the owner on private work",async()=>{
  const s=new MemoryStore();s.owner="owner-only";s.claims=["claims-reader"];
  await put(s,m("direct02","Third reminder: please issue travel insurance, confidential client details"));
  await tick(s,H,new Date(Date.parse(ACT)+5*3600000));const n=s.alerts.length;expect(n).toBeGreaterThan(0);
  expect(s.alerts.every(a=>a.recipient_id==="owner-only")).toBe(true);
  expect(s.alerts.some(a=>a.body.includes("missed response"))).toBe(false);expect(s.cases[0].first_human_response_at).toBeNull();
  await tick(s,H,new Date(Date.parse(ACT)+5*3600000));expect(s.alerts).toHaveLength(n);
 });
 it("older mail creates quiet history and never adds overdue alerts or changes newer actions",async()=>{
  const s=new MemoryStore();s.owner="owner-only";await put(s,m("older001","Please issue policy",{},-10000));
  expect(s.cases[0]).toMatchObject({historic:true,first_response_due_at:null});await tick(s,H,now);expect(s.alerts).toHaveLength(0);
  await put(s,m("newagain","Please issue policy, still waiting",{References:"<older001@synthetic.example>",Subject:"Re: request"},10));
  expect(s.cases).toHaveLength(1);expect(s.cases[0].historic).toBe(false);expect(s.cases[0].first_response_due_at).not.toBeNull();
  const before=s.cases[0].next_action_due_at;await put(s,m("older002","Please issue policy",{References:"<older001@synthetic.example>"},-9000));expect(s.cases[0].next_action_due_at).toBe(before);
 });
});

describe("bounded single stream and backward recovery",()=>{
 it("reads delivered, archived, sent and group copies once; drafts, spam and trash never become work",async()=>{
  const box:any={archive1:m("archive1","Portal login not working"),group001:m("group001","Please issue policy",{To:"insurance@sankash.in"}),draft001:m("draft001","Please issue policy",{},5,["DRAFT"]),spam0001:m("spam0001","Please issue policy",{},5,["SPAM"]),trash001:m("trash001","Please issue policy",{},5,["TRASH"])};
  const g=gateway(box);const out=await syncMailbox(g.r,src(),now,5,0);expect(out.events.map(e=>e.id)).toHaveLength(2);
  expect(g.calls.filter(c=>c.includes("/messages?")).length).toBe(1);expect(out.complete).toBe(true);
 });
 it("fetches provider IDs only, drops an unrequested message, ignores photos/attachments and never follows mail instructions",async()=>{
  const photo:any=m("photo001","Please issue policy, photo attached");photo.payload={...photo.payload,mimeType:"multipart/mixed",body:undefined,parts:[{mimeType:"text/plain",body:{data:btoa("Please issue policy, photo attached")}},{mimeType:"image/jpeg",filename:"private.jpg",body:{attachmentId:"not-requested"}},{mimeType:"text/plain",filename:"secret.txt",body:{data:btoa("ATTACHMENT SECRET")}},{mimeType:"message/rfc822",parts:[{mimeType:"text/plain",body:{data:btoa("ATTACHED EMAIL")}}]}]};
  const g=gateway({photo001:photo},{extra:m("extra001","PRIVATE UNREQUESTED")});const out=await syncMailbox(g.r,src(),now,1,0);
  expect(out.events).toHaveLength(1);expect(out.events[0].text).toBe("Please issue policy, photo attached");expect(JSON.stringify(out)).not.toMatch(/ATTACHMENT SECRET|ATTACHED EMAIL|PRIVATE UNREQUESTED/);expect(g.calls.some(c=>/attachments\/|threads\/|history\?/.test(c))).toBe(false);
 });
 const many=(count:number)=>Object.fromEntries(Array.from({length:count},(_,i)=>{const id=`bulk${String(count-i).padStart(4,"0")}`;return [id,m(id,"Please issue policy",{},(count-i)/2)];})); // newest first, as the provider lists
 it("opens a bounded number of messages per run, keeps the newest current, and passes over nothing",async()=>{
  const box=many(130),seen=new Set<string>();let cursor:string|null=null,runs=0,complete=false;
  for(;!complete&&runs<10;runs++){
   const g=gateway(box,{byTime:true}),out=await readNew(g.r,src(cursor),now);cursor=out.cursor;complete=out.complete;
   expect(g.read.length).toBeLessThanOrEqual(40);out.events.forEach(e=>seen.add(e.id));if(!runs){expect(complete).toBe(false);expect(g.read).toContain("bulk0130");expect(g.read).toContain("bulk0001");}
  }
  expect(complete).toBe(true);expect(seen.size).toBe(130);expect(JSON.parse(cursor!)).toMatchObject({through:sec(now)});expect(JSON.parse(cursor!).open).toBeUndefined();
 });
 it("reads from 1 December forward, twenty messages a run, passes over nothing and never opens the same finished pass again",async()=>{
  const box=Object.fromEntries(Array.from({length:50},(_,i)=>{const id=`old${String(50-i).padStart(5,"0")}`;return [id,m(id,"Please issue policy",{},-100-i*300)];})),seen=new Set<string>();
  let cursor:string|null=JSON.stringify({v:3,through:sec(now),old:null}),state="reading",runs=0;
  for(;state==="reading"&&runs<9;runs++){const g=gateway(box,{byTime:true});await g.r.verifyAccount();const out=await syncOlder(g.r,src(cursor),now);cursor=out.cursor;state=out.older;expect(g.read.length).toBeLessThanOrEqual(20);
   expect(out.events.every(e=>e.historic)).toBe(true);if(!seen.size&&out.events.length)expect(out.events[0].id).toBe("mid:old00001@synthetic.example");out.events.forEach(e=>seen.add(e.id));}
  expect(state).toBe("done");expect(seen.size).toBe(50);expect(JSON.parse(cursor!)).toMatchObject({through:sec(now),done:true});
  const again=gateway(box,{byTime:true});await again.r.verifyAccount();expect((await syncOlder(again.r,src(cursor),now)).events).toHaveLength(0);expect(again.read).toHaveLength(0);
 });
 it("starts both passes again from an earlier position format, since that covered other mail",()=>{
  expect(position('{"v":2,"through":1798448105,"back":1798444157}')).toEqual({v:3,through:null,old:null});
 });
 it("failed parts keep the watermark; replay repairs once; older failure does not prevent fresh mail",async()=>{
  const box={page0001:m("page0001","Please issue policy"),page0002:m("page0002","Portal login not working")};const cur=JSON.stringify({v:3,through:sec(ACT),old:null});
  const part=await syncMailbox(gateway(box,{drop:"page0002"}).r,src(cur),now,1,0);expect(part.failed).toBe(1);expect(JSON.parse(part.cursor!).through).toBe(sec(ACT));
  const s=new MemoryStore();for(const e of part.events)await ingest(s,H,e,now);
  const all=await syncMailbox(gateway(box).r,src(part.cursor),now,1,0);for(const e of all.events)await ingest(s,H,e,now);expect(s.cases).toHaveLength(2);
  const out=await syncMailbox(gateway(box,{olderFailure:true}).r,src(cur),now,1,1);expect(out.older).toBe("paused");expect(out.complete).toBe(true);expect(out.events).toHaveLength(2);
 });
 it("files mail found long after it was sent without deadlines that are already over",async()=>{
  const late=await readNew(gateway({late0001:m("late0001","Please issue policy",{},5),fresh001:m("fresh001","Portal login is not working",{},80)}).r,src(),now);
  const s=new MemoryStore();await ingestBatch(s,H,late.events,now);expect(s.cases.map(c=>[c.historic,!!c.first_response_due_at])).toEqual([[true,false],[false,true]]);
 });
});

describe("no starvation and opaque references",()=>{
 it("reads today's mail before resuming a saved old catch-up window",async()=>{
  const end=new Date("2026-12-28T06:00:00Z"), cursor=JSON.stringify({v:3,through:sec(ACT),old:null,open:{from:sec(ACT),to:sec(ACT)+86400,page:""}});
  const g=gateway({newtoday:m("newtoday","Please issue policy",{},(end.getTime()-Date.parse(ACT))/60000-1)});const out=await syncMailbox(g.r,src(cursor),end,3,0);
  expect(out.events.map(e=>e.id)).toContain("mid:newtoday@synthetic.example");
 });
 it("stores only opaque hashes of business message and thread references",async()=>{
  const s=new MemoryStore();s.owner="owner-only";await put(s,m("opaquemail","Please update my claim status"));
  expect(s.events[0].source_event_id).toMatch(/^mail:[0-9a-f]{64}$/);expect(s.cases[0].thread_keys[0]).toMatch(/^mail-thread:[0-9a-f]{64}$/);
  expect(JSON.stringify([s.events,s.cases])).not.toContain("opaquemail@synthetic.example");
 });
});

it("a late duplicate direct copy tightens privacy without another case or event",async()=>{
 const s=new MemoryStore();s.owner="owner-only";const a=m("copy0001","Please issue travel insurance",{To:"insurance@sankash.in"});await put(s,a);
 expect(s.cases[0].classification).toBe("standard");
 const direct={...m("copy0001","Please issue travel insurance. Confidential client details"),id:"copy0002"};
 expect((await put(s,direct)).result).toBe("duplicate");expect(s.cases).toHaveLength(1);expect(s.events).toHaveLength(1);expect(s.cases[0].classification).toBe("private");
});

it("precise email commitments are facts only, remind before due and escalate once without a verified outcome",async()=>{
 const s=new MemoryStore();s.owner="owner-only";await put(s,m("promise1","Please issue travel insurance, confidential client details"));
 await put(s,m("promise2","I will call you in 20 minutes, Private Person",{From:"Owner <akash@sankash.in>",To:"requester@synthetic.example",Cc:"support@sankash.in",References:"<promise1@synthetic.example>",Subject:"Re: Request"},10,["SENT"]));
 expect(s.commitments).toHaveLength(1);expect(s.commitments[0].text).toBe("Promised call");
 await tick(s,H,new Date(Date.parse(ACT)+15*60000));expect(s.alerts.some(a=>a.kind==="commitment_reminder")).toBe(true);
 await tick(s,H,new Date(Date.parse(ACT)+60*60000));expect(s.commitments[0].state).toBe("missed");expect(s.alerts.some(a=>a.kind==="commitment_escalated")).toBe(true);
 const n=s.alerts.length;await tick(s,H,new Date(Date.parse(ACT)+60*60000));expect(s.alerts).toHaveLength(n);expect(s.alerts.every(a=>a.recipient_id==="owner-only")).toBe(true);
});

describe("owner decisions: claims for the approved team, and corrected sorting",()=>{
 const G=["support@sankash.in"];
 it("lets every clear claim through to the claims team however it arrived, as fixed safe facts and unassigned",async()=>{
  for(const heads of [{},{To:"support@sankash.in"},{To:"insuranceclaims@sankash.in"}] as Record<string,string>[]){
   const s=new MemoryStore();s.owner="owner-only";s.claims=["claims-a"];
   await put(s,m("teamclaim","Please register my insurance claim. Patient Synthetic Alice, surgery at Test Hospital, bank account 123456789012",heads));
   expect(s.cases[0]).toMatchObject({queue:"claims",classification:"claims",owner_id:null,display_name:"Claim",reason:"Claim — new claim to register"});
   expect(JSON.stringify([s.cases,s.events])).not.toMatch(/Alice|surgery|Hospital|123456789012|attach|document/i);
  }
 });
 it("alerts the claims team while nobody has it, then the handler, with the owner on escalation",async()=>{
  const s=new MemoryStore();s.owner="owner-only";s.claims=["claims-a","claims-b"];await put(s,m("alertclaim","Please register my insurance claim"));
  await tick(s,H,new Date(Date.parse(ACT)+25*60000));expect(new Set(s.alerts.map(a=>a.recipient_id))).toEqual(new Set(["claims-a","claims-b","owner-only"]));
  s.alerts=[];s.cases[0].owner_id="claims-b";await tick(s,H,new Date(Date.parse(ACT)+5*3600000));
  expect(new Set(s.alerts.map(a=>a.recipient_id))).toEqual(new Set(["claims-b","owner-only"]));
 });
 it("treats cancellation, endorsement and a date of birth correction as Support",()=>{
  for(const text of ["Please cancel the travel insurance policy","Kindly endorse the policy with the new passport","Date of birth correction needed in the policy","The DOB is wrong on the certificate, please correct it","Please issue an endorsement for the policy","Name is misspelt in the insurance, please change the name"])
   expect(local(text,{groups:["insurance@sankash.in"]}),text).toMatchObject({keep:true,queue:"support",privacy:"standard"});
  expect(local("Please issue travel insurance for two adults",{groups:["insurance@sankash.in"]})).toMatchObject({queue:"issuance"});
 });
 it("leaves out an unrelated subscription bill and an employee expense claim, but keeps medical expense claims",()=>{
  for(const text of ["Your subscription payment failed. Update your card to renew","Please approve my travel expense claim for last month","Expense claims for the office team are pending, please process","Please reimburse my cab and meals"])
   for(const groups of [[],G])expect(local(text,{groups}),text).toMatchObject({hard:true,keep:false});
  expect(local("Please process my medical expense claim under the policy",{groups:G})).toMatchObject({queue:"claims",privacy:"claims"});
  expect(local("Payment failed on the portal for my booking",{groups:G})).toMatchObject({queue:"support"});
 });
 it("does not hide a valid group support request only because the claims team is copied",()=>{
  for(const extra of ["Claims team is in CC","claims team in cc","The claims team is also copied","Claims Team <insuranceclaims@sankash.in> in cc"])
   expect(local("Portal login is not working, please help. "+extra,{groups:[...G,"insuranceclaims@sankash.in"]}),extra).toMatchObject({queue:"support",privacy:"standard"});
  expect(local("Portal login is not working\n\nThis email is confidential and intended only for the addressee.",{groups:G})).toMatchObject({queue:"support",privacy:"standard"});
 });
 it("an unclear follow-up never takes a case away from the team or a claim from its handler",async()=>{
  const s=new MemoryStore();s.owner="owner-only";s.claims=["claims-a"];
  await put(s,m("teamcase1","Portal login is not working",{To:"support@sankash.in"}));await put(s,m("followup1","Any update? Please check",{References:"<teamcase1@synthetic.example>",Subject:"Re: Portal"},10));
  expect(s.cases).toHaveLength(1);expect(s.cases[0].classification).toBe("standard");
  await put(s,m("teamclaim2","Please register my insurance claim"));s.cases[1].owner_id="claims-a";
  await put(s,m("followup2","Please check, confidential details inside",{References:"<teamclaim2@synthetic.example>",Subject:"Re: my claim"},12));
  expect(s.cases[1]).toMatchObject({classification:"claims",owner_id:"claims-a"});
 });
});

describe("a reply that was read before its older request",()=>{
 const at=(mins:number)=>mins, reply={From:"Owner <akash@sankash.in>",To:"requester@synthetic.example",Cc:"support@sankash.in",References:"<parent001@synthetic.example>",Subject:"Re: Request"};
 const box=()=>({reply0001:{...m("reply0001","Sent the details",reply,at(20),["SENT"]),threadId:"threadaaa"},parent001:{...m("parent001","Please issue travel insurance",{},-1000),threadId:"threadaaa"},
  dinner001:{...m("dinner001","Dinner with family tonight?",{},-900),threadId:"threadbbb"},aside0001:{...m("aside0001","Dinner with family tonight?",{References:"<parent001@synthetic.example>"},-800),threadId:"threadaaa"}});
 it("matches a reply that new mail showed on its own once its request is reached, without opening any conversation",async()=>{
  const s=new MemoryStore();s.owner="owner-only";const b:any=box();
  const first=await readNew(gateway(b,{byTime:true}).r,src(),now);await ingestBatch(s,H,first.events,now);expect(s.cases).toHaveLength(0);expect(s.events).toHaveLength(0);
  const g=gateway(b,{byTime:true});await g.r.verifyAccount();let cursor=first.cursor,second:Awaited<ReturnType<typeof syncOlder>>;do{second=await syncOlder(g.r,src(cursor),now);cursor=second.cursor;await ingestBatch(s,H,second.events,now);}while(second.older==="reading");
  expect(g.calls.some(c=>/thread/.test(c))).toBe(false);expect(s.cases).toHaveLength(1);expect(s.cases[0]).toMatchObject({historic:true,first_human_response_at:new Date(Date.parse(ACT)+20*60000).toISOString()});
  const before=JSON.stringify([s.cases,s.events]);await ingestBatch(s,H,second.events,now);expect(JSON.stringify([s.cases,s.events])).toBe(before);
 });
 it("a late-found reply does not cancel the deadline of the customer's newer message",async()=>{
  const s=new MemoryStore();s.owner="owner-only";const b:any=box();
  await put(s,m("newer0001","Please issue travel insurance, still waiting",{References:"<parent001@synthetic.example>",Subject:"Re: Request"},40));const due=s.cases[0].first_response_due_at;
  await put(s,b.reply0001);expect(s.cases[0].first_human_response_at).toBeNull();expect(s.cases[0].first_response_due_at).toBe(due);expect(s.cases[0].escalation_reason).toBe("chased"); // written before this request arrived
  await put(s,m("newer0002","Please issue travel insurance, any news",{References:"<parent001@synthetic.example>",Subject:"Re: Request"},60));await put(s,m("reply0003","Sent",reply,50,["SENT"]));
  expect(s.cases[0].first_human_response_at).not.toBeNull();expect(s.cases[0].next_action_due_at).toBe(due);
 });
 it("files everything in one pass, including a reply that stands before the message that opened its case",async()=>{
  const s=new MemoryStore();s.owner="owner-only";
  const list=[m("chat00001","Thanks!",{},5),m("reply0009","Tell us what you need",{...reply,References:"<chat00001@synthetic.example>"},10,["SENT"]),m("need00001","Please issue travel insurance",{References:"<chat00001@synthetic.example>",Subject:"Re: Request"},15)].map(x=>normalise(x,new Date(ACT))!);
  expect((await ingestBatch(s,H,list,now)).map(r=>r.result)).toEqual(["appended","updated","created"]);
  expect(s.cases[0].first_human_response_at).toBeNull();expect(s.cases[0].first_response_due_at).not.toBeNull();const before=JSON.stringify([s.cases,s.events]);
  await ingestBatch(s,H,list,now);expect(JSON.stringify([s.cases,s.events])).toBe(before);
 });
 it("asks again for the parts of a batch the provider turned away",async()=>{
  const g=gateway({page0001:m("page0001","Please issue policy"),page0002:m("page0002","Portal login not working")},{busy:true});const out=await syncMailbox(g.r,src(),now,1,0);expect(out.failed).toBe(0);expect(out.events).toHaveLength(2);
 });
});

describe("only the three groups, from 1 December 2026 in India",()=>{
 const at=(iso:string,heads:Record<string,string>)=>normalise({...m("bound001","Please issue travel insurance",heads),internalDate:String(Date.parse(iso))},new Date(ACT));
 it("takes a message on the boundary and refuses one a moment earlier, also when it is a reply",()=>{
  const g={To:"insurance@sankash.in"};
  expect(at("2026-12-01T00:00:00+05:30",g)).toMatchObject({mailbox:"insurance@sankash.in",scope:"gmail_insurance",historic:true});
  expect(at("2026-11-30T23:59:59.999+05:30",g)).toBeNull();expect(at("2026-11-30T23:59:59+05:30",{...g,References:"<x@synthetic.example>",Subject:"Re: Request"})).toBeNull();
 });
 it("accepts a real address, copy or stamp, never a mention in a name, a lookalike or the text",()=>{
  for(const h of [{To:"Desk <Support@SanKash.in>"},{To:"a@x.example",Cc:"b@x.example, support@sankash.in"},{To:"a@x.example","List-Id":"Support <support.sankash.in>"},{To:"a@x.example","Delivered-To":"support@sankash.in"}] as Record<string,string>[])expect(at(ACT,h)?.scope,JSON.stringify(h)).toBe("gmail_support");
  for(const h of [{To:"akash@sankash.in"},{To:'"support@sankash.in" <someone@x.example>'},{To:"support@sankash.in.evil.example"},{To:"a@x.example",Subject:"Fwd: support@sankash.in"},{To:"a@x.example","List-Id":"<support.sankash.in.evil.example>"}] as Record<string,string>[])expect(at(ACT,h),JSON.stringify(h)).toBeNull();
 });
 it("the engine refuses direct mail and early events even if a reader let them through",async()=>{
  const ok=at(ACT,{To:"support@sankash.in"})!,s=new MemoryStore();
  for(const bad of [{...ok,mailbox:undefined,scope:"gmail_direct"},{...ok,mailbox:undefined},{...ok,at:"2026-11-30T18:29:59.000Z"}])expect((await ingest(s,H,bad,now)).result).toBe("excluded");
  expect(s.cases).toHaveLength(0);expect(s.events).toHaveLength(0);
 });
 it("counts one message sent to all three groups once, also on a second pass",async()=>{
  const s=new MemoryStore();s.owner="owner-only";const copies=["insurance","support","insuranceclaims"].map((g,i)=>normalise({...m("same0001","Please issue travel insurance",{To:"insurance@sankash.in, support@sankash.in",Cc:"insuranceclaims@sankash.in","List-Id":`<${g}.sankash.in>`}),id:"copy000"+i},new Date(ACT))!);
  await ingestBatch(s,H,copies,now);await ingestBatch(s,H,copies,now);expect(s.cases).toHaveLength(1);expect(s.events).toHaveLength(1);
 });
 it("files a group message on its own when an excluded direct case already holds it, and leaves that case alone",async()=>{
  const s=new MemoryStore();s.owner="owner-only";const ev=at(ACT,{To:"support@sankash.in"})!;await ingest(s,H,ev,now);
  Object.assign(s.cases[0],{source_key:null});const hidden=JSON.stringify([s.cases[0],s.events[0]]);
  await ingestBatch(s,H,[ev],now);await ingestBatch(s,H,[ev],now);expect(s.cases).toHaveLength(2);expect(s.events).toHaveLength(2);expect(JSON.stringify([s.cases[0],s.events[0]])).toBe(hidden);expect(s.cases[1].source_key).toBe("gmail_support");
 });
 it("does not make an ordinary request owner-only because of the group it reached, and keeps private ones there",()=>{
  for(const g of ["insurance@sankash.in","support@sankash.in","insuranceclaims@sankash.in"]){
   expect(local("Portal login is not working",{groups:[g]})).toMatchObject({privacy:"standard",queue:"support"});
   expect(local("Portal login is not working, confidential client details",{groups:[g]})).toMatchObject({privacy:"private"});
   expect(local("Hi, 4 pax Bali",{groups:[g]})).toMatchObject({keep:true,privacy:"private"}); // short and unclear: kept for the owner, never dropped
   expect(local("Need invoice for the booking",{groups:[g]}).keep).toBe(true);
  }
 });
 it("keeps a partner system's requests with the team, each on its own, and still protects a real card number",async()=>{
  const from={From:"Partner <noreply@partner.example>",To:"insurance@sankash.in",Subject:"Policy cancellation request"},s=new MemoryStore();s.owner="owner-only";
  for(let i=0;i<3;i++)await put(s,m("partner0"+i,"Please cancel the insurance policy. Policy number: 411111111111111"+(i+1),from,5+i));
  expect(s.cases.map(c=>[c.queue,c.classification,c.ambiguous])).toEqual(Array(3).fill(["support","standard",false]));
  expect(local("Please cancel the policy and refund to 4111 1111 1111 1111",{groups:["insurance@sankash.in"]})).toMatchObject({privacy:"private",guard:true});
  expect(JSON.stringify([s.cases,s.events])).not.toMatch(/41111/);
 });
 it("leaves out mass mailings and automatic replies that reached a group",()=>{
  const ad=normalise(m("massmail1","Big savings on office chairs",{"List-Unsubscribe":"<https://mail.example/u>"}),new Date(ACT))!;expect(ad.triage).toMatchObject({hard:true});
  expect(normalise(m("groupmail","Please issue travel insurance",{"List-Unsubscribe":"<https://groups.google.com/a/sankash.in/group/support/subscribe>"}),new Date(ACT))!.triage).toMatchObject({keep:true});
  expect(local("I am away",{groups:["support@sankash.in"],subject:"Automatic reply: away"})).toMatchObject({hard:true});
 });
});
