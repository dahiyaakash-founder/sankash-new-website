import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import OpsLayout from "@/components/ops/OpsLayout";
import { listHello, type HelloRow } from "@/lib/website-hello-ops";

const owners: Record<number,string> = {628583:"Akash",630635:"Jaya",630640:"Shibani",631180:"Ayushi",630633:"Nanci"};
const routes = {jaya:"Jaya",shibani:"Shibani",ayushi:"Ayushi",nanci:"Nanci"};
const topics: Record<string,string> = {
  traveler_emi_enquiry:"Holiday EMI", agent_quote_review:"Agent quote review",
  traveler_quote_unlock:"Trip review", insurance_query:"Travel insurance",
  agent_onboarding:"Agent onboarding", contact_form:"Contact form", demo_request:"Demo request", support_request:"Support",
  integration_query:"Integration help", sandbox_access_request:"Sandbox access", production_access_request:"Production access",
};
const when = new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",day:"numeric",month:"short",hour:"numeric",minute:"2-digit"});
const owner = (n:number) => owners[n] ?? "Agent "+n;
function staff(row:HelloRow) {
  if (row.inbox_reason === "whatsapp_only") {
    if (row.state === "assigned" && row.agent_id) return "WhatsApp · " + owner(row.agent_id);
    if (row.state === "review" || row.state === "existing") return "Check WhatsApp handoff";
    return "WhatsApp only";
  }
  const id=row.inbox_agent_id;
  if (row.inbox_state === "assigned" && id) return "Assigned to "+owner(id);
  if (row.inbox_state === "existing" && id) return (row.inbox_reason === "pilot_admin" ? "Test with " : "Owner retained · ")+owner(id);
  if (row.inbox_state === "held") return "Automation off";
  if (row.inbox_state === "queued") return "Queued for Hello";
  if (row.inbox_state === "creating") return "Opening ticket";
  if (["waiting","verifying"].includes(row.inbox_state)) return "Checking ticket";
  return "Needs review";
}
function whatsapp(row:HelloRow) {
  if(row.state === "suppressed") return "Opted out";
  if(row.replied_at) return "Reply matched";
  if(row.delivery === "failed") return "Delivery failed";
  if(row.delivery === "read") return "Read";
  if(row.delivery === "delivered") return "Delivered";
  if(row.delivery === "sent") return "Sent";
  if(row.accepted) return "Accepted · delivery pending";
  if(row.state === "existing") return "Existing conversation";
  if(row.state === "review") return "Check in Hello";
  if(row.state === "assigned") return "Inbound chat";
  if(["queued","sending"].includes(row.state)) return "Pending";
  return "No automated message";
}

export default function OpsHello() {
  const [page,setPage] = useState(0);
  const [revision,refresh] = useState(0);
  const [result,setResult] = useState<{total:number;rows:HelloRow[]}|null>(null);
  const [error,setError] = useState(false);
  useEffect(()=>{
    let current=true;
    let busy=false;
    async function load() {
      if(busy) return;
      busy=true;
      try {
        const {data,error}=await listHello(page);
        if(error || !data || !Array.isArray(data.rows) || !Number.isInteger(data.total)) throw Error();
        if(current){setResult(data);setError(false);}
      } catch {
        if(current){setResult(null);setError(true);}
      } finally {busy=false;}
    }
    void load();
    const interval=window.setInterval(()=>{if(!document.hidden) void load();},30_000);
    return ()=>{current=false;window.clearInterval(interval);};
  },[revision,page]);
  const go=(p:number)=>{setResult(null);setPage(p);};
  return <OpsLayout>
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-bold">Website enquiries</h1>
          <p className="mt-1 text-sm text-muted-foreground">Newest first · India time · Refreshes every 30 seconds</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={()=>refresh(x=>x+1)}><RefreshCw size={14}/>Refresh</Button>
          <Button size="sm" asChild><a href="https://control.msg91.com/app/m/l/hello" target="_blank" rel="noopener noreferrer">Open Hello<ExternalLink size={14}/></a></Button>
        </div>
      </header>
      <p className="text-sm rounded-lg border p-3">This page tracks website handoffs only. <Link className="text-primary underline min-h-11 inline-flex items-center" to="/ops/work?scope=team&bucket=all">My work</Link> keeps the full inbound WhatsApp inbox separate, along with email and website cases. Full inbox reader is not connected.</p>
      <p className="text-sm">Open the assigned WhatsApp conversation to read the private brief and reply. Owners reflect the last verified handoff.</p>
      {error ? <p role="alert" className="rounded-lg border p-4">Couldn’t load MSG91 status. <Link to="/ops/leads" className="underline">Open Leads</Link> to continue follow-up.</p>
        : !result ? <p role="status">Checking handoffs…</p>
        : !result.rows.length ? <p className="rounded-xl border p-5">No tracked enquiries on this page. <Link className="underline" to="/ops/leads">See all leads</Link></p>
        : <section aria-label="Enquiry handoffs" className="rounded-xl border bg-card divide-y">
          <div className="hidden lg:grid grid-cols-4 gap-4 p-4 text-xs font-semibold text-muted-foreground">
            <span>Received</span><span>Enquiry</span><span>Website ticket</span><span>Customer WhatsApp</span>
          </div>
          {result.rows.map(row=><article key={row.lead_id} className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-4 p-4 gap-3 text-sm">
            <div><time dateTime={row.created_at}>{when.format(new Date(row.created_at))}</time>
              <Link to={"/ops/leads/"+row.lead_id} className="block font-mono text-sm font-semibold text-primary underline underline-offset-4">{row.reference}</Link>
            </div>
            <div><strong>{row.source !== "agent_onboarding" && ["ayushi", "nanci"].includes(row.route) ? "Travel insurance" : topics[row.source] ?? "Website enquiry"}</strong>
              <p className="text-xs text-muted-foreground">Intended for {routes[row.route]}</p></div>
            <div><span className="block lg:hidden text-xs text-muted-foreground">Website ticket</span>
              <span className={row.inbox_state === "review" ? "font-semibold text-destructive" : ""}>{staff(row)}</span>
              {row.inbox_channel_id && <p className="text-xs text-muted-foreground">Channel {row.inbox_channel_id}</p>}
            </div>
            <div><span className="block lg:hidden text-xs text-muted-foreground">Customer WhatsApp</span>
              {whatsapp(row)}{row.agent_id && <p className="text-xs text-muted-foreground">Chat owner · {owner(row.agent_id)}</p>}
            </div>
          </article>)}
        </section>}
      <footer className="flex items-center justify-between gap-2">
        <Button size="sm" variant="outline" disabled={page===0} onClick={()=>go(page-1)}>Newer</Button>
        <span className="text-sm">{result && result.total+" visible"}</span>
        <Button size="sm" variant="outline" disabled={!result || result.total<=(page+1)*25} onClick={()=>go(page+1)}>Older</Button>
      </footer>
    </div>
  </OpsLayout>;
}
