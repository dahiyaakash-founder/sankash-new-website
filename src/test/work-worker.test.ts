import { describe, it, expect, vi } from "vitest";
import { runWork } from "../../supabase/functions/_shared/work/worker";
import { readHello } from "../../supabase/functions/_shared/work/hello";
import { provider, row, said } from "./work/hello-fixture";
import { DEFAULT_HOURS as H } from "../../supabase/functions/_shared/work/sla";
import { MemoryStore } from "./work/memory-store";
import { ingest } from "../../supabase/functions/_shared/work/engine";
const now = new Date("2026-12-23T04:30:00Z");
describe("disabled worker and read boundary", () => {
  it("returns off before it looks up credentials, reads any source or writes a record", async () => {
    const select = vi.fn().mockReturnThis(), eq = vi.fn().mockReturnThis(), single = vi.fn().mockResolvedValue({ data: { workers_enabled: false }, error: null });
    const from = vi.fn(() => ({ select, eq, single })), rpc = vi.fn();
    const http = vi.fn(), emailCredentials = vi.fn(), helloKey = vi.fn(), summarise = vi.fn();
    expect(await runWork({ from, rpc }, { http, emailCredentials, helloKey, summarise, now: () => now })).toEqual({ result: "off" });
    expect(from).toHaveBeenCalledExactlyOnceWith("work_settings");
    expect(rpc).not.toHaveBeenCalled(); expect(http).not.toHaveBeenCalled(); expect(emailCredentials).not.toHaveBeenCalled(); expect(helloKey).not.toHaveBeenCalled(); expect(summarise).not.toHaveBeenCalled();
  });
  it("classifies a full WhatsApp conversation into separate needs without inventing a human reply", async () => {
    const p = provider([{ id: 502, rows: [said("2026-12-23T04:31:00Z", "Hi"), said("2026-12-23T04:33:00Z", "Please call me for a holiday EMI plan"), said("2026-12-23T04:35:00Z", "My commission payout is also pending")] }]);
    const out = await readHello(p.http, "fixture-not-a-key", now);
    expect(out.events).toHaveLength(3);
    const s = new MemoryStore(); for (const e of out.events) await ingest(s, H, e, now);
    expect(s.cases).toHaveLength(2); expect(s.cases.map(c => c.intent)).toEqual(["holiday_emi", "commission"]);
    expect(s.cases.every(c => c.first_human_response_at === null)).toBe(true);
    const reply = await readHello(provider([{ id: 502, rows: [row("2026-12-23T04:40:00Z", { sender_id: 630635, status: "delivered", content: { text: "Sharing the plan now" } })] }]).http, "fixture-not-a-key", now);
    for (const e of reply.events) await ingest(s, H, e, now);
    expect(s.cases.some(c => c.first_human_response_at)).toBe(true); expect(s.cases.every(c => c.state !== "resolved")).toBe(true);
  });
});

describe("verified owner, never inferred sender identity",()=>{
  it("keeps a verified existing owner and never overwrites a staff handover on later sync",async()=>{
    const {http}=provider([{id:502,detail:{assignee_type:"agent",assignee_id:"630633"},rows:[said("2026-12-23T04:31:00Z","Need insurance")]}]);
    const ownerOf=vi.fn(async(agent:number)=>agent===630633?"owner-1":null);
    const out=await readHello(http,"fixture-not-a-key",now,ownerOf);
    expect(out.events[0].owner_id).toBe("owner-1");expect(ownerOf).toHaveBeenCalledExactlyOnceWith(630633);
    const s=new MemoryStore();await ingest(s,H,out.events[0],now);s.cases[0].owner_id="handover-owner";
    await ingest(s,H,{...out.events[0],id:"wa:w2",text:"Please call",at:"2026-12-23T04:35:00Z"},now);
    expect(s.cases).toHaveLength(1);expect(s.cases[0].owner_id).toBe("handover-owner");
  });
});

describe("email connection in the worker", () => {
  const run = async (account: string, chosen = true) => {
    const writes: any[] = [], source = { key: "gmail_stream", kind: "gmail", address: null, enabled: true, connected: true, activation_at: "2026-12-23T03:00:00Z", sync_cursor: null, last_good_sync_at: null, gap_from: null };
    const from = (table: string) => { const data = table === "work_settings" ? { workers_enabled: true, ai_enabled: false } : table === "work_sources" ? [source] : []; const q: any = new Proxy({}, { get: (_t, k) =>
      k === "then" ? (ok: any) => ok({ data, error: null }) : (...a: any[]) => { if (k === "insert" || k === "update") writes.push([table, a[0]]); return q; } }); return q; };
    const rpc = async (name: string) => ({ data: name === "work_claim_worker" ? "lease-1" : name === "work_private_owner" ? "owner-only" : null, error: null });
    const http = vi.fn(async (url: string) => Response.json(url.includes("/profile") ? { emailAddress: account } : {}));
    const out = await runWork({ from, rpc }, { http, emailCredentials: () => chosen ? { lovableKey: "fixture", connectionKey: "fixture" } : null, helloKey: () => null, summarise: vi.fn(), now: () => now });
    return { out, http, writes };
  };
  it("records only a neutral reason and makes no search when the wrong account is connected", async () => {
    const { out, http, writes } = await run("wrong.person@sankash.in");
    expect(http).toHaveBeenCalledTimes(1); expect(out.sources!.gmail_stream).toMatchObject({ ok: false, error: "connection_unverified" });
    expect(JSON.stringify([out, writes])).not.toMatch(/wrong\.person|akash/); expect(writes.some(([, w]) => "sync_cursor" in w)).toBe(false);
  });
  it("makes no request at all when the approved connection was not chosen", async () => {
    const { out, http } = await run("", false);
    expect(http).not.toHaveBeenCalled(); expect(out.sources!.gmail_stream.error).toBe("not_connected");
  });
  it("leaves reply coverage unknown after a good read", async () => {
    const { out, writes } = await run("akash@sankash.in"), saved = writes.find(([, w]) => "sync_cursor" in w)![1];
    expect(out.sources!.gmail_stream.ok).toBe(true); expect(saved.inbound_coverage).toBe("verified"); expect("reply_coverage" in saved).toBe(false); expect(JSON.stringify(writes)).not.toContain("akash");
  });
});

it("no verified private owner stops the mailbox before looking up its credentials or calling a provider",async()=>{
 const source={key:"gmail_stream",kind:"gmail",address:null,enabled:true,connected:true,activation_at:"2026-12-23T03:00:00Z"};
 const db={from:(table:string)=>{const q:any=new Proxy({}, {get:(_t,k)=>k==="then"?(ok:any)=>ok({data:table==="work_settings"?{workers_enabled:true,ai_enabled:false}:table==="work_sources"?[source]:[],error:null}):()=>q});return q;},rpc:async(name:string)=>({data:name==="work_claim_worker"?"lease":null,error:null})};
 const http=vi.fn(), keys=vi.fn(()=>({lovableKey:"fixture",connectionKey:"fixture"}));
 const out=await runWork(db,{http,emailCredentials:keys,helloKey:()=>null,summarise:vi.fn(),now:()=>now});
 expect(out.sources!.gmail_stream.error).toBe("owner_unverified");expect(http).not.toHaveBeenCalled();
});

it("reconciles opaque email IDs against durable records without false gaps and forgets unrelated mail",async()=>{
 const source={key:"gmail_stream",kind:"gmail",address:null,enabled:true,connected:true,activation_at:"2026-12-23T03:00:00Z",sync_cursor:null,last_good_sync_at:null};
 const tables:any={work_settings:[{id:true,workers_enabled:true,ai_enabled:false}],work_sources:[source],work_cases:[],work_events:[],work_links:[],work_contacts:[],work_stops:[],work_sync_runs:[],work_alerts:[],user_roles:[],work_claims_staff:[],work_commitments:[]};
 const db={rpc:async(name:string)=>({data:name==="work_claim_worker"?"lease":name==="work_private_owner"?"owner-only":name==="work_claims_members"?[]:true,error:null}),from:(table:string)=>{
  let mode="select",value:any,one=false,filters:((r:any)=>boolean)[]=[];
  const finish=()=>{let rows=(tables[table]??[]).filter((r:any)=>filters.every(f=>f(r)));
   if(mode==="insert"){const v={...value,id:value.id??"synthetic-row",reference:value.reference??"WK-SYNTHETIC",recorded_at:now.toISOString()};tables[table].push(v);rows=[v];}
   if(mode==="update"){rows.forEach((r:any)=>Object.assign(r,value));}
   if(mode==="upsert"){tables[table].push(value);rows=[value];}
   return {data:one?rows[0]??null:rows,error:null};};
  const q:any=new Proxy({}, {get:(_t,k)=>k==="then"?(resolve:any)=>resolve(finish()):(...args:any[])=>{
   if(k==="eq")filters.push((r:any)=>r[args[0]]===args[1]);if(k==="in")filters.push((r:any)=>args[1].includes(r[args[0]]));
   if(k==="insert"||k==="update"||k==="upsert"){mode=String(k);value=args[0];}
   if(k==="single"||k==="maybeSingle"){one=true;return Promise.resolve(finish());}return q;}});return q;
 }};
 const http=vi.fn(async(url:string,init:any)=>{
  if(url.includes("/profile"))return Response.json({emailAddress:"akash@sankash.in"});
  if(url.includes("/messages?"))return Response.json({messages:[{id:"request1"},{id:"private1"},{id:"other1"}]});
  const ids=[...init.body.matchAll(/messages\/([^?]+)\?/g)].map((m:any)=>m[1]);
  return new Response(ids.map((id:string)=>`--synthetic\r\nContent-Type: application/http\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({id,internalDate:String(now.getTime()-1000),payload:{mimeType:"text/plain",body:{data:btoa(id==="request1"?"Please issue travel insurance":"Dinner with family")},headers:[{name:"Message-ID",value:`<${id}@synthetic.example>`},{name:"From",value:"requester@synthetic.example"},{name:"To",value:id==="other1"?"desk@company.example":"support@sankash.in"}]}})}\r\n`).join("")+"--synthetic--",{headers:{"Content-Type":"multipart/mixed; boundary=synthetic"}});
 });
 const out=await runWork(db,{http,emailCredentials:()=>({lovableKey:"fixture",connectionKey:"fixture"}),helloKey:()=>null,summarise:vi.fn(),now:()=>now});
 expect(out.sources!.gmail_stream).toMatchObject({ok:true,new:1});expect(tables.work_cases).toHaveLength(1);expect(tables.work_events).toHaveLength(1);
 expect(tables.work_events[0].source_event_id).toMatch(/^mail:[0-9a-f]{64}$/);expect(tables.work_sources[0].gap_from).toBeNull();
 expect(tables.work_sync_runs[0].unexplained_missing).toBe(0);expect(JSON.stringify(tables)).not.toMatch(/private1|Dinner/);
});

it("reads WhatsApp through the report when history is not permitted, keeps coverage honest, and a refusal never blocks email", async () => {
  const go = async (status: number, slow = 0) => {
    const writes: any[] = [], base = { enabled: true, connected: true, activation_at: "2026-12-23T03:00:00Z", sync_cursor: null, last_good_sync_at: null, gap_from: null };
    const sources = [{ ...base, key: "whatsapp_8102", kind: "whatsapp", address: "919289306006" }, { ...base, key: "gmail_stream", kind: "gmail", address: null }];
    const from = (table: string) => { const data = table === "work_settings" ? { workers_enabled: true, ai_enabled: false } : table === "work_sources" ? sources : []; const q: any = new Proxy({}, { get: (_t, k) =>
      k === "then" ? (ok: any) => ok({ data, error: null }) : (...a: any[]) => { if (k === "insert" || k === "update") writes.push([table, a[0]]); return q; } }); return q; };
    const rpc = async (name: string) => ({ data: name === "work_claim_worker" ? "lease-1" : name === "work_private_owner" ? "owner-only" : null, error: null });
    const read: string[] = [], http = async (url: string) => (read.push(url), url).includes("msg91") ? Response.json(url.includes("/report/") ? { data: [], metadata: { total: 0 } } : { chat_channels: [] }, { status }) : Response.json(url.includes("/profile") ? { emailAddress: "akash@sankash.in" } : {});
    return { writes, out: await runWork({ from, rpc }, { http, emailCredentials: () => ({ lovableKey: "fixture", connectionKey: "fixture" }), helloKey: () => null, reportKey: () => "fixture", summarise: vi.fn(), now: (() => { let t = now.getTime() - slow; return () => new Date(t += slow); })() }), read };
  };
  const from1Dec = (u: string) => u.includes("after%3A1796063399") || u.includes("after:1796063399"), firstWindow = (u: string) => u.includes("startDate=2026-12-01&endDate=2026-12-03");
  const good = await go(200), order = [good.read.findIndex((u) => u.includes("endDate=2026-12-23")), good.read.findIndex((u) => u.includes("google_mail") && u.includes("/messages?")), good.read.findIndex(from1Dec), good.read.findIndex(firstWindow)];
  expect(order.every((x) => x >= 0)).toBe(true); expect([...order].sort((a, b) => a - b)).toEqual(order); // today's WhatsApp, new mail, then one step each from 1 December
  const tight = await go(200, 9000); expect(tight.read.some((u) => u.includes("maxResults=100"))).toBe(true); expect(tight.read.some(from1Dec) || tight.read.some(firstWindow)).toBe(false); // no time left: earlier days wait
  expect(tight.out.sources!.gmail_stream.ok).toBe(true);
  const saved = good.writes.find(([, w]) => w.reply_coverage)![1];
  expect(saved).toMatchObject({ inbound_coverage: "partial", reply_coverage: "unknown", sync_cursor: '{"reader":"report","history":{"from":"2026-12-01"}}' });
  expect(good.writes.some(([, w]) => w.sync_cursor === '{"reader":"report","history":{"from":"2026-12-04"}}')).toBe(true);
  const refused = await go(401);
  expect(refused.out.sources!.whatsapp_8102).toMatchObject({ ok: false, error: "whatsapp_report_refused" }); expect(refused.out.sources!.gmail_stream.ok).toBe(true);
});
