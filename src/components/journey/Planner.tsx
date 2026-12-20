import { useId, useState } from "react";
import { BaggageClaim, Heart, MapPin, Search, Star } from "lucide-react";
import { Input } from "@/components/ui/input";
import { trackEvent } from "@/lib/analytics";
import { SharePanel } from "./SharePanel";
import { places } from "./places";
import "./planner.css";

export function readPicks(hash:string) {
  if (!hash.startsWith("#pick=") || hash.length>130) return null;
  const groups=hash.slice(6).split("~");
  if (groups.length>2) return null;
  const lists=groups.map(group=>group.split(".").map(id=>places.find(p=>p.id===id)?.name));
  if(lists.some(list=>list.some(name=>!name)||new Set(list).size!==list.length)) return null;
  const [original,reply]=lists as string[][];
  return {original,reply:reply??[]};
}

function codes(names:string[]) {
  return places.filter(p=>names.includes(p.name)).map(p=>p.id).join(".");
}

export function TripDiscovery({picks,change,other}:{
  picks:string[];change:(v:string[])=>void;other:string[];
}) {
  const shared=picks.filter(v=>other.includes(v));
  const url="https://www.sankash.in/for-travelers#pick="+[codes(other),codes(picks)].filter(Boolean).join("~");
  return <div className="sk-journey sk-picks">
    <b>Which places would you love?</b>
    <p>Tap the photos to shortlist. You can pick more than one.</p>
    {other.length>0 && <p>Shared with you · {other.join(", ")}</p>}
    <div className="sk-postcards">
      {places.map(p=>{
        const chosen=picks.includes(p.name);
        return <button key={p.id} type="button" aria-label={p.name} aria-pressed={chosen}
          onClick={()=>{
            change(chosen?picks.filter(v=>v!==p.name):[...picks,p.name]);
            trackEvent("destination_shortlist",{action:chosen?"remove":"add",count:picks.length+(chosen?-1:1)});
          }}>
          <img loading="lazy" width="220" height="170" src={p.image} alt=""/>
          <span><Heart size={19}/></span><b>{p.name}</b>
          {other.includes(p.name)&&<small>{chosen?"Match":"Their pick"}</small>}
        </button>;
      })}
    </div>
    <div role="status">
      {picks.length>0 && <p>My picks · {picks.join(", ")}</p>}
      {!!other.length && !!picks.length && <p className="font-bold text-primary-deep">
        {shared.length?"You both like "+shared.join(" and "):"No matches yet"}
      </p>}
    </div>
    {!!picks.length && <SharePanel name="shortlist" label={other.length?"Share comparison":"Ask a travel partner"}
      title="Where should we go?" url={url}
      lines={other.length?["First picks · "+other.join(", "),"Second picks · "+picks.join(", "),shared.length?"Both like "+shared.join(", "):"No matches yet"]:
        ["My picks · "+picks.join(", "),"Open the link, pick yours and share the comparison back."]}/>}
  </div>;
}

export function DestinationPicker({value,change}:{value:string;change:(v:string)=>void}){
  const id=useId();
  const [open,show]=useState(false);
  const results=places.filter(p=>p.name.toLowerCase().includes(value.trim().toLowerCase()));
  return <div className="sk-search" onFocus={()=>show(true)} onKeyDown={e=>{if(e.key==="Escape")show(false);}}
    onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))show(false);}}>
    <label htmlFor={id} className="text-xs font-medium">Where are you going?</label>
    <div className="relative"><Search size={15} className="absolute top-3 left-3 text-primary"/>
      <Input id={id} placeholder="e.g. Bali, Vietnam, Kashmir" value={value} className="pl-9 text-sm"
        autoComplete="off" onChange={e=>{change(e.target.value);show(true);}}/>
    </div>
    {open && !!results.length && <div className="sk-reveal flex flex-wrap gap-1">
      {results.map(p=><button type="button" className="sk-choice" key={p.id}
        onMouseDown={e=>e.preventDefault()} onClick={()=>{change(p.name);show(false);}}>
        <MapPin size={12}/>{p.name}
      </button>)}
    </div>}
  </div>;
}

export function Suitcase({step,items}:{step:number;items:string[]}) {
  return <div className="sk-journey sk-suitcase">
    <BaggageClaim size={28} key={step}/>
    <div>
      <b>Trip suitcase · {step} of 4</b>
      <div className="sk-packed">{items.filter(Boolean).slice(0,5).map((item,i)=>
        <span key={i+item}><Star size={11}/>{item.replace(/_/g," ")}</span>)}</div>
      <div className="sk-packed-bar"><i style={{width:25*step+"%"}}/></div>
    </div>
  </div>;
}
