import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import OpsLayout from "@/components/ops/OpsLayout";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";

type Callback = {phone:string|null;email:string|null;source:string;destination:string|null;
  month:string|null;budget:string|null;lead_id:string|null};

export default function OpsCallback() {
  const {reference}=useParams();
  const {user}=useAuth();
  const [attempt,setAttempt]=useState(0);
  const [ready,setReady]=useState<{key:string;item:Callback|null}|null>(null);
  const key=[user?.id,reference,attempt].join("/");
  useEffect(()=>{
    let active=true;
    async function load(){
      try {
        if(!reference || !/^SK-[0-9A-F]{12}$/.test(reference) || !user?.id) throw Error();
        const {data,error}=await supabase.functions.invoke<Callback>("website-hello-callback",{body:{reference}});
        if(error || !data || (!data.phone && !data.email)) throw Error();
        if(active) setReady({key,item:data});
      } catch {
        if(active) setReady({key,item:null});
      }
    }
    void load();
    const expire=window.setTimeout(()=>{active=false;setReady({key,item:null});},120000);
    const clear=()=>{if(document.hidden){active=false;setReady({key,item:null});}};
    document.addEventListener("visibilitychange",clear);
    return ()=>{active=false;window.clearTimeout(expire);document.removeEventListener("visibilitychange",clear);};
  },[key,user?.id,reference]);
  const item=ready?.key===key ? ready.item : null;
  return <OpsLayout>
    <section className="mx-auto max-w-lg space-y-4 rounded-2xl border bg-card p-5">
      <h1 className="text-xl font-bold">{item?.source==="traveler_emi_enquiry" ? "Holiday EMI enquiry" : "Website enquiry"}</h1>
      <p className="text-sm font-mono">{reference}</p>
      {ready?.key!==key ? <p role="status">Verifying your assignment in Hello…</p> : !item ?
        <div className="space-y-3">
          <p role="alert">Contact details are hidden. Check that the ticket is open and assigned to you, then try again.</p>
          <Button onClick={()=>setAttempt(n=>n+1)}>Verify again</Button>
        </div> : <>
          {[item.destination,item.month,item.budget].some(Boolean) &&
            <p className="break-words">{[item.destination,item.month,item.budget].filter(Boolean).join(" · ")}</p>}
          {item.phone && <Button asChild><a href={"tel:+91"+item.phone}>Call +91 {item.phone}</a></Button>}
          {item.email && <p className="break-all">{item.email}</p>}
          {item.lead_id && <Link className="block underline" to={"/ops/leads/"+item.lead_id}>Open lead in Ops</Link>}
          <p className="text-xs text-muted-foreground">Details hide in two minutes or when you leave this tab.</p>
        </>}
      <a className="block underline" href="https://control.msg91.com/app/m/l/hello" rel="noreferrer" target="_blank">Open MSG91 Hello</a>
    </section>
  </OpsLayout>;
}
