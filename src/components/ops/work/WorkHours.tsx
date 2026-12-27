import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { supabase } from "@/integrations/supabase/client";
import { workRpc } from "@/lib/work-service";
import { DEFAULT_HOURS, TIERS, type Hours } from "../../../../supabase/functions/_shared/work/sla";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";

export default function WorkHours() {
  const {role} = useAuth(), qc=useQueryClient();
  const allowed=role==="super_admin" || role==="admin";
  const [h,setH]=useState<Hours>(DEFAULT_HOURS);
  const q=useQuery({queryKey:["work","settings"],queryFn:async()=>{const {data,error}=await supabase.from("work_settings").select("*").eq("id",true).single();if(error)throw new Error("Working hours unavailable");return data;},enabled:allowed});
  useEffect(()=>{if(q.data)setH({start:q.data.work_start.slice(0,5),end:q.data.work_end.slice(0,5),days:q.data.work_days,sla:q.data.sla as Hours["sla"]});},[q.data]);
  const save=useMutation({mutationFn:()=>workRpc("work_configure_hours",{_start:h.start,_end:h.end,_days:h.days,_sla:h.sla}),onSuccess:()=>qc.invalidateQueries({queryKey:["work","settings"]})});
  if(!allowed)return null;
  return <details className="rounded-xl border bg-card p-4"><summary className="min-h-11 flex items-center font-semibold text-sm cursor-pointer">Working hours & response targets</summary>
    <form onSubmit={e=>{e.preventDefault();save.mutate();}} className="space-y-4 mt-3"><p className="text-xs text-muted-foreground">IST · Working minutes, not elapsed minutes. Changes do not enable workers or sources. Promised times take precedence; critical arrivals outside these hours are visible with missing cover flagged.</p>
      <div className="grid grid-cols-2 gap-3"><div><Label htmlFor="work-start">Starts (IST)</Label><Input id="work-start" type="time" required value={h.start} onChange={e=>setH({...h,start:e.target.value})} className="min-h-11"/></div><div><Label htmlFor="work-end">Ends (IST)</Label><Input id="work-end" type="time" required value={h.end} onChange={e=>setH({...h,end:e.target.value})} className="min-h-11"/></div></div>
      <div className="flex flex-wrap gap-2">{["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map((d,i)=><label key={d} className="flex items-center gap-2 min-h-11 px-2 border rounded-lg text-sm"><Checkbox checked={h.days.includes(i+1)} onCheckedChange={on=>setH({...h,days:on?[...h.days,i+1]:h.days.filter(x=>x!==i+1)})}/>{d}</label>)}</div>
      <div className="space-y-3">{TIERS.map(t=><fieldset key={t} className="border rounded-lg p-3"><legend className="text-sm capitalize px-1">{t}</legend><div className="grid grid-cols-3 gap-2">{["First response","Supervisor","Management"].map((label,i)=><div key={label}><Label className="text-[10px]" htmlFor={`sla-${t}-${i}`}>{label}</Label><Input id={`sla-${t}-${i}`} type={h.sla[t][i]==="eod"?"text":"number"} readOnly={h.sla[t][i]==="eod"} value={h.sla[t][i]==="eod"?"End of day":h.sla[t][i]} min={1} max={1440} required className="min-h-11 px-2 text-xs" onChange={e=>{const vals=[...h.sla[t]] as [number,number,number|"eod"];vals[i]=Number(e.target.value);setH({...h,sla:{...h.sla,[t]:vals}});}}/></div>)}</div></fieldset>)}</div>
      <Button type="submit" className="min-h-11" disabled={save.isPending || !h.days.length}>Save working hours</Button>{save.error && <p role="alert" className="text-sm">{(save.error as Error).message}</p>}{save.isSuccess && <p className="text-sm">Hours saved. Sources and workers remain unchanged.</p>}
    </form>
  </details>;
}
