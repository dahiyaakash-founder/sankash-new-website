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
