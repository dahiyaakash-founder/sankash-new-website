import { describe, it, expect, vi } from "vitest";
import { runWork, readHello } from "../../supabase/functions/_shared/work/worker";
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
  it("reads only the existing WhatsApp ticket list and classifies full inbound conversations", async () => {
    const http = vi.fn(async (url: string, init: any) => {
      expect(init.method).toBe("GET"); expect(init.redirect).toBe("error");
      expect(url).toMatch(/^https:\/\/control.msg91.com\/api\/v5\/hello\/tickets\/tickets\/\?type=(open|snooze|close)&cc_inboxes=8102&page_size=50&start_from=0$/);
      if (!url.includes("type=open")) return Response.json({ chat_channels: [], total_ticket_count: 0 });
      return Response.json({ chat_channels: [{ id: 502, inbox_id: 8102, integrated_number: "919289306006", origin: "whatsapp", is_deleted: false, is_blocked: false, customer_number: "9000000009", customer_name: "Skyline Travels", messages: [
        { id: "w1", created_at: "2026-12-23T04:31:00Z", by: "client", text: "Hi" }, { id: "w2", created_at: "2026-12-23T04:33:00Z", by: "client", text: "Please call me for a holiday EMI plan" },
        { id: "w3", created_at: "2026-12-23T04:35:00Z", by: "client", text: "My commission payout is also pending" }] }], total_ticket_count: 1 });
    });
    const out = await readHello(http, "fixture-not-a-key", now);
    expect(out.events).toHaveLength(3); expect(http).toHaveBeenCalledTimes(3);
    const s = new MemoryStore(); for (const e of out.events) await ingest(s, H, e, now);
    expect(s.cases).toHaveLength(2); expect(s.cases.map(c => c.intent)).toEqual(["holiday_emi", "commission"]);
    expect(s.cases.every(c => c.first_human_response_at === null)).toBe(true);
  });
  it("fails closed if the provider only returns a last-message preview, rather than full conversations", async () => {
    const http = vi.fn(async () => Response.json({ chat_channels: [{ id: 502, inbox_id: 8102, integrated_number: "919289306006", origin: "whatsapp", last_message: { text: "Hi" } }] }));
    await expect(readHello(http, "fixture-not-a-key", now)).rejects.toThrow("hello_full_history_unavailable");
    expect(http).toHaveBeenCalledTimes(1);
  });
});

describe("verified owner, never inferred sender identity",()=>{
  it("keeps a verified existing owner and never overwrites a staff handover on later sync",async()=>{
    const body={chat_channels:[{id:502,inbox_id:8102,integrated_number:"919289306006",origin:"whatsapp",assignee_type:"agent",assignee_id:630633,messages:[{id:"w1",created_at:"2026-12-23T04:31:00Z",by:"client",text:"Need insurance"}]}]};
    const http=vi.fn(async(url:string)=>Response.json(url.includes("type=open")?body:{chat_channels:[]}));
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
 const db={rpc:async(name:string)=>({data:name==="work_claim_worker"?"lease":name==="work_private_owner"?"owner-only":true,error:null}),from:(table:string)=>{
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
  if(url.includes("/messages?"))return Response.json({messages:[{id:"request1"},{id:"private1"}]});
  const ids=[...init.body.matchAll(/messages\/([^?]+)\?/g)].map((m:any)=>m[1]);
  return new Response(ids.map((id:string)=>`--synthetic\r\nContent-Type: application/http\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({id,internalDate:String(now.getTime()-1000),payload:{mimeType:"text/plain",body:{data:btoa(id==="request1"?"Please issue travel insurance":"Dinner with family")},headers:[{name:"Message-ID",value:`<${id}@synthetic.example>`},{name:"From",value:"requester@synthetic.example"}]}})}\r\n`).join("")+"--synthetic--",{headers:{"Content-Type":"multipart/mixed; boundary=synthetic"}});
 });
 const out=await runWork(db,{http,emailCredentials:()=>({lovableKey:"fixture",connectionKey:"fixture"}),helloKey:()=>null,summarise:vi.fn(),now:()=>now});
 expect(out.sources!.gmail_stream).toMatchObject({ok:true,new:1});expect(tables.work_cases).toHaveLength(1);expect(tables.work_events).toHaveLength(1);
 expect(tables.work_events[0].source_event_id).toMatch(/^mail:[0-9a-f]{64}$/);expect(tables.work_sources[0].gap_from).toBeNull();
 expect(tables.work_sync_runs[0].unexplained_missing).toBe(0);expect(JSON.stringify(tables)).not.toMatch(/private1|Dinner/);
});
