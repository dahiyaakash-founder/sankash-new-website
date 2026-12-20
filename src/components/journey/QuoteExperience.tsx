import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, ChevronDown, FileText, Plane, ScanLine, X } from "lucide-react";
import type { ItineraryAnalysis, TravelerQuestion } from "@/lib/itinerary-analysis-service";
import { formatINR } from "@/lib/emi-calculator";
import { estimate, validTrip } from "@/lib/travel-estimates";
import { Choice } from "./Controls";
import { SharePanel } from "./SharePanel";
import "./quote.css";

function useLocalFile(file?:File) {
  const [url,setUrl]=useState("");
  useEffect(()=>{
    if(!file || !URL.createObjectURL || !/^image\/(png|jpeg|webp|jpg)$/.test(file.type)){setUrl("");return;}
    const src=URL.createObjectURL(file);
    setUrl(src);
    return ()=>URL.revokeObjectURL(src);
  },[file]);
  return url;
}

function FileItem({file, index, last, move, remove}:{file:File;index:number;last:boolean;move:(delta:number)=>void;remove:()=>void}){
  const src=useLocalFile(file);
  const [open,show]=useState(false);
  return <div className="sk-attachment">
    <div>
      <button type="button" className="sk-file" onClick={()=>show(!open)} aria-expanded={open}>
        {src ? <img src={src} alt=""/>:<FileText size={24}/>}
        <span className="truncate">{index+1}. {file.name}</span>
        <ChevronDown size={14}/>
      </button>
      <button type="button" disabled={!index} aria-label={"Move file "+(index+1)+" earlier"} onClick={()=>move(-1)}><ArrowLeft size={15}/></button>
      <button type="button" disabled={last} aria-label={"Move file "+(index+1)+" later"} onClick={()=>move(1)}><ArrowRight size={15}/></button>
      <button type="button" aria-label={"Remove file "+(index+1)} onClick={remove}><X size={16}/></button>
    </div>
    {open && (src?<img className="max-h-64 mx-auto" src={src} alt={"Preview of "+file.name}/>:<p className="break-words text-xs p-2">{file.name} · {Math.ceil(file.size/1024)} KB</p>)}
  </div>;
}

export function FileDeck({files, change}:{files:File[];change:(files:File[])=>void}){
  return <div className="sk-journey sk-files" data-clarity-mask="true">
    {files.map((file,i)=><FileItem key={file.name+file.lastModified+i} file={file} index={i} last={i===files.length-1}
      remove={()=>change(files.filter((_,j)=>j!==i))}
      move={delta=>{const copy=[...files];copy.splice(i,1);copy.splice(i+delta,0,file);change(copy);}}/>)}
  </div>;
}

const answers:Record<string,string[]> = {
  traveller_mix:["Couple","Family","Friends","Solo","Group"],
  flights_booked:["Booked","Include flights","Land only","Still deciding"],
  budget_vs_resort:["Better stay","Lower cost","Balance both"],
  priority_focus:["Timing","Better stay","Lower cost"],
  destination_fixed:["Fixed","Comparing options"],
};

export type ReviewAnswers=Record<string,string>;
export function QuickAnswers({questions,values,change,submit,locked}:{
  questions:TravelerQuestion[];values:ReviewAnswers;change?:(next:ReviewAnswers)=>void;submit:()=>void;locked?:boolean;
}) {
  const [start]=useState(()=>new Date());
  const months=Array.from({length:12},(_,i)=>new Date(start.getFullYear(),start.getMonth()+i,1)
    .toLocaleDateString("en-IN",{month:"short",year:"numeric"}));
  const selected=questions.filter(q=>values[q.code]).length;
  return <div className="space-y-4">
    {questions.map(({code,question,why})=><fieldset key={code} className="space-y-1" disabled={locked}>
      <legend className="text-sm font-semibold">{question}</legend>
      <p className="text-xs text-muted-foreground">{why}</p>
      <div className="flex gap-1.5 flex-wrap pt-1">
        {(code==="travel_month"?[...months,"Flexible"]:answers[code]??[]).map(opt=>
          <Choice key={opt} selected={values[code]===opt} onSelect={()=>{
            const next={...values};if(next[code]===opt)delete next[code];else next[code]=opt;
            change?.(next);
          }}>{opt}</Choice>)}
      </div>
    </fieldset>)}
    {!locked && selected>0 && <div className="space-y-2 sk-reveal">
      <p className="text-xs">For your advisor · {Object.values(values).join(" · ")}</p>
      <button type="button" className="sk-press w-full py-3 px-2 rounded-xl bg-primary-deep text-white font-semibold text-sm" onClick={submit}>
        Continue with my answers →
      </button>
    </div>}
    {locked && <p role="status" className="text-sm font-semibold">Your review request is with the team.</p>}
  </div>;
}

// Keep extraction separate from advice. A text match is required before
// marking a line in the source. Never invent a position for image/PDF input.
export function quoteEvidence(a:ItineraryAnalysis) {
  const text=(typeof a.raw_text==="string"?a.raw_text:"").slice(0,50000).split(/\r?\n/).filter(l=>!/^--- File |^\[(PDF|Image|Document):/i.test(l));
  return (a.extracted_snippets_json??[]).filter(v=>typeof v==="string"&&v.trim().length>=4).slice(0,5).map(v=>{
    const snippet=v.trim().slice(0,230);
    const match=text.find(l=>l.includes(snippet));
    const i=match?.indexOf(snippet)??-1;
    return {snippet,matched:i!==-1,before:match?.slice(Math.max(0,i-55),i),after:match?.slice(i+snippet.length,i+snippet.length+55)};
  });
}

function QuoteXray({a, files}:{a:ItineraryAnalysis;files:File[]}){
  const [open,setOpen]=useState(false);
  const [page,setPage]=useState(0);
  const pictures=files.filter(f=>/^image\/(png|jpg|jpeg|webp)$/.test(f.type));
  const src=useLocalFile(open?pictures[page]:undefined);
  const lines=quoteEvidence(a);
  const sections=[
    ["Included",a.inclusions_text,"in"],
    ["Flights & sectors",[...(a.airline_names_json??[]),...(a.sectors_json??[])].join(" · "),"air"],
    ["Stays",(a.hotel_names_json??[]).join(" · "),"in"],
    ["Check before paying",(a.extraction_warnings_json??[]).join(" · "),"check"],
    ["Excluded",a.exclusions_text,"out"],
  ].filter(([,value])=>!!value);
  const transfer=[a.inclusions_text,...lines.map(l=>l.snippet)].join(" ");
  const askAboutBoat=/maldives/i.test([a.destination_city,a.destination_country].join(" ")) && /transfer/i.test(transfer)
    && !/speed\s?boat|sea\s?plane|ferry/i.test([transfer,a.exclusions_text].join(" "));
  if(!lines.length&&!sections.length&&!askAboutBoat) return null;
  return <details className="sk-xray" onToggle={e=>setOpen(e.currentTarget.open)} data-clarity-mask="true">
    <summary><ScanLine size={17}/>Quote X-ray <ChevronDown size={16}/></summary>
    {open && <div className="sk-scan">
      {src && <div className="space-y-2">
        <img alt="Your original screenshot" className="max-h-56 object-contain mx-auto" src={src}/>
        {pictures.length>1&&<div className="flex gap-2 flex-wrap">{pictures.map((_,i)=>
          <Choice key={i} selected={page===i} onSelect={()=>setPage(i)}>Image {i+1}</Choice>)}</div>}
      </div>}
      {lines.length>0 && <div className="space-y-2">
        <b>Lines from the review</b>
        {lines.map((l,i)=><p key={i} dir="auto">
          <small className="block text-muted-foreground">{l.matched?"Matched in source text":"Extracted clue · verify in original"}</small>
          {l.before}<mark>{l.snippet}</mark>{l.after}
        </p>)}
      </div>}
      {sections.map(([name,value,tone])=><details key={name} data-tone={tone}>
        <summary>{name}</summary><p>{value}</p>
      </details>)}
      {askAboutBoat&&<p className="p-3 rounded-lg bg-amber-50">Ask your agent whether the resort boat or seaplane transfer is included. The transfer type is unclear.</p>}
    </div>}
  </details>;
}

export function TripPass({a,files,partial=false}:{a:ItineraryAnalysis;files:File[];partial?:boolean}){
  const destination=[...new Set([a.destination_city,a.destination_country].filter(Boolean))].join(", ");
  const duration=[a.duration_nights&&a.duration_nights+" nights",a.duration_days&&a.duration_days+" days"].filter(Boolean).join(" · ");
  const dates=[a.travel_start_date,a.travel_end_date].filter(Boolean).join(" – ");
  const route=a.sectors_json?.[0];
  const passengers=a.traveller_count_total ? a.traveller_count_total+" travellers":"";
  const cost=a.total_price;
  const money=cost>0 && a.currency ? a.currency==="INR"? formatINR(cost):a.currency+" "+cost.toLocaleString("en-IN"):"";
  const plan=!partial&&a.currency==="INR"&&validTrip(cost)&&!a.decision_flags_json?.per_person_unclear ? estimate(cost,6):null;
  const label=destination||route||"Trip summary";
  const footer="Review only · No booking or credit approval";
  const share=[label,duration,passengers,money&&"Quote total "+money,footer].filter(Boolean);
  return <div className="sk-journey sk-reveal space-y-3" data-clarity-mask="true">
    <section className="sk-pass">
      <div><b>SanKash</b><span>{partial?"Partial read":"Trip review"}</span></div>
      <h4>{label}</h4>
      <p>{[route!==label?route:"",dates,duration,passengers].filter(Boolean).join(" · ")}</p>
      {money&&<p><strong>Quote total {money}</strong></p>}
      {plan&&<p>Illustrative {formatINR(plan.monthlyEmi)}/month × 6 · {formatINR(plan.processingFee)} separate fee · {formatINR(plan.totalPayable)} total. Subject to lender approval.</p>}
      <div><Plane size={17}/>{footer}</div>
    </section>
    <QuoteXray a={a} files={files}/>
    {share.length>2 && <SharePanel title="Holiday review" lines={share} name="trip-review" label="Save or share trip summary"/>}
  </div>;
}
