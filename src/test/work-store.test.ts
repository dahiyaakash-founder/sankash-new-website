import {it,expect} from "vitest";
import {DatabaseStore} from "../../supabase/functions/_shared/work/store";
import {MemoryStore} from "./work/memory-store";
import {ingest} from "../../supabase/functions/_shared/work/engine";
import {DEFAULT_HOURS as H} from "../../supabase/functions/_shared/work/sla";
it("repairs a case after a partial save without creating a second case on replay",async()=>{
 const mem=new MemoryStore();await ingest(mem,H,{source:"whatsapp",scope:"whatsapp_8102",id:"first1",kind:"message",at:"2026-12-23T04:30:00Z",thread:"wa:500",text:"Hi"},new Date("2026-12-23T04:30:00Z"));
 const {id,reference,...base}=mem.cases[0];const cases=new Map<string,any>();
 const db={from:(table:string)=>{let data:any=null,err:any=null,key="";const q:any={
   insert:(r:any)=>{if(table==="work_cases"){if(cases.has(r.id))err={code:"23505"};else{data={...r,reference:"WK-FIXTURE01"};cases.set(r.id,data);}}return q;},
   select:()=>q,eq:(_column:string,v:string)=>{key=v;return q;},single:async()=>({data,error:err}),maybeSingle:async()=>({data:table==="work_cases"?cases.get(key)??null:null,error:null}),
   upsert:()=>({data:null,error:null})};return q;}};
 const s=new DatabaseStore(db);const contact={key:null,event_key:"whatsapp:first1"};
 const a=await s.createCase(base,contact);const b=await s.createCase(base,contact);
 expect(a.id).toBe(b.id);expect(cases.size).toBe(1);expect(a.id).toMatch(/^[0-9a-f-]{36}$/);
});
it("recognises filed messages in one read, asks nothing about unknown ones, and still finds a case opened later in the same batch",async()=>{
 const calls:string[]=[],links:any[]=[],events:any[]=[{source:"gmail",source_event_id:"mail:known",case_id:"c1"}],cases:any[]=[{id:"c1",classification:"standard",in_scope:true}];
 const db={from:(table:string)=>{const rows=table==="work_links"?links:table==="work_events"?events:cases;let out=rows,mode="";const q:any=new Proxy({}, {get:(_t,k)=>k==="then"?(ok:any)=>ok({data:out,error:null}):(...a:any[])=>{
  if(!mode){mode=String(k);calls.push(table+":"+mode);}if(k==="in")out=out.filter(r=>a[1].includes(r[a[0]]));if(k==="eq")out=out.filter(r=>r[a[0]]===a[1]);if(k==="upsert")links.push(...a[0]);if(k==="insert")rows.push(a[0]);if(k==="maybeSingle")return Promise.resolve({data:out[0]??null,error:null});return q;}});return q;}};
 const s=new DatabaseStore(db),known=await s.prepare("gmail",["mail:known","mail:new"],{threads:["t1","t2"],contacts:["e:a@synthetic.example"]});
 expect(known.get("mail:known")).toEqual({case_id:"c1",classification:"standard",in_scope:true});expect(calls).toHaveLength(3);
 expect(await s.findEvent("gmail","mail:new")).toBeNull();expect(await s.findCases({thread:"t1"})).toEqual([]);expect(calls).toHaveLength(3);
 await s.patchCase("c1",{thread_keys:["t1"]});const n=links.length;await s.patchCase("c1",{thread_keys:["t1"]});expect(links).toHaveLength(n);
 expect((await s.findCases({thread:"t1"})).map(c=>c.id)).toEqual(["c1"]);
});
