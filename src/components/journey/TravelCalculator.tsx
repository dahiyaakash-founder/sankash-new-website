import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowRightLeft, ChevronDown, PlaneTakeoff } from "lucide-react";
import { TENURES, formatINR as rupees, defaultEmiType, type EmiType, type EmiResult } from "@/lib/emi-calculator";
import { trackEmiAmountChange, trackEvent } from "@/lib/analytics";
import { difference, estimate, estimateLines, feeBasis, MAX_TRIP, MIN_TRIP, planHash, readPlan, tripForBudget, validTrip } from "@/lib/travel-estimates";
import { Glide, Money, Range, Squash } from "./Controls";
import { SharePanel } from "./SharePanel";
import { places } from "./places";
import "./calculator.css";

const emiTypes = [["no_cost","No Cost EMI"],["standard","Standard EMI"]] as const;
const terms = TENURES.map(t => [t,String(t)] as const);
const modes = [["trip","Trip cost"],["monthly","Monthly budget"]] as const;
const MAX_MONTHLY = 170000;
const isBudget = (value:number) => Number.isSafeInteger(value) && value > 0 && value <= MAX_MONTHLY;

function PriceInput({ label, raw, change, valid, hint }: {
  label:string; raw:string; change:(v:string)=>void; valid:boolean; hint:string;
}) {
  const id = useId();
  return <div>
    <label htmlFor={id} className="sk-field">{label}
      <span><b aria-hidden="true">₹</b><input id={id} type="text" inputMode="numeric" value={raw}
        autoComplete="off" placeholder="Enter amount" aria-invalid={!valid} aria-describedby={!valid?id+"-hint":undefined}
        onChange={event=>{const val=event.target.value.replace(/[₹,\s]/g,"");change(val);}} /></span>
    </label>
    {!valid && <p id={id+"-hint"} role="status" className="text-xs mt-2 text-red-700">{hint}</p>}
  </div>;
}

function PackagePhoto({name, onChange}:{name:string;onChange:(file?:File)=>void}){
  const [error,setError]=useState(false);
  return <label className="block text-xs font-medium">{name}
    <input className="block w-full mt-1 text-[11px] file:border-0 file:rounded-full file:bg-accent file:p-1.5" type="file"
      accept="image/jpeg,image/png,image/webp" onChange={e=>{
        const f=e.target.files?.[0];
        const bad=!!f&&(!["image/jpeg","image/png","image/webp"].includes(f.type)||f.size>5000000);
        setError(bad);onChange(bad?undefined:f);
      }}/>{error && <span className="text-red-700">Use a JPG, PNG or WebP under 5 MB</span>}
  </label>;
}

function usePhoto(file?:File){
  const [url,setUrl]=useState("");
  useEffect(()=>{
    if(!file){setUrl("");return;}
    const href=URL.createObjectURL(file);
    setUrl(href);return ()=>URL.revokeObjectURL(href);
  },[file]);
  return url;
}

function PackagePhotos() {
  const [a,pickA]=useState<File>(),[b,pickB]=useState<File>();
  const left=usePhoto(a),right=usePhoto(b);
  const [split,move]=useState(50);
  return <details className="text-xs">
    <summary className="cursor-pointer py-2 font-semibold">Compare two resort photos</summary>
    <p className="mb-3 text-muted-foreground">Photos stay on this device and are omitted from shared estimates.</p>
    <div className="grid grid-cols-2 gap-2">
      <PackagePhoto name="Original" onChange={pickA}/><PackagePhoto name="Upgrade" onChange={pickB}/>
    </div>
    {left && right && <div className="sk-photos">
      <img alt="Upgrade" src={right}/><img alt="Original" src={left} style={{clipPath:"inset(0 "+(100-split)+"% 0 0)"}}/>
      <span style={{left:split+"%"}}><ArrowRightLeft size={22}/></span>
      <input type="range" aria-label="Reveal original resort" value={split} min={0} max={100} onChange={e=>move(e.target.valueAsNumber)}/>
    </div>}
  </details>;
}

function Result({r,monthly,ceiling}:{r:EmiResult;monthly:boolean;ceiling:number}){
  const six=estimate(r.tripAmount,6);
  const delta=ceiling-r.monthlyEmi;
  return <div className="sk-ticket" aria-live="polite" aria-atomic="true">
    <div className="flex justify-between items-center gap-2">
      <span className="flex items-center gap-1.5"><PlaneTakeoff size={16}/> {monthly?"Estimated trip budget":"Estimated monthly EMI"}</span>
      <span className="sk-type">{r.emiType==="no_cost"?"No Cost EMI":"Standard EMI"}</span>
    </div>
    <div className="sk-price"><Money amount={monthly?r.tripAmount:r.monthlyEmi}/></div>
    <p>{monthly?rupees(r.monthlyEmi)+" per month":rupees(r.tripAmount)+" trip"} · {r.tenure} months</p>
    <dl>
      <div><dt>Processing fee</dt><dd>{rupees(r.processingFee)}</dd></div>
      <div><dt>Interest</dt><dd>{rupees(r.totalInterest)}</dd></div>
      <div><dt>Total payable</dt><dd>{rupees(r.totalPayable)}</dd></div>
    </dl>
    <p>Fee {feeBasis(r)}. Instalments rounded to the nearest rupee.</p>
    {!monthly && r.tenure!==6 && <p className="sk-insight">Vs 6 months · {difference(r.monthlyEmi,six.monthlyEmi,"per month")} · {difference(r.totalPayable,six.totalPayable,"in total")}</p>}
    {monthly && <div className="sk-insight">
      <div className="sk-meter"><i style={{width:Math.min(100,100*r.monthlyEmi/ceiling)+"%"}}/></div>
      {delta===0 ? "Matches your monthly budget" : rupees(Math.abs(delta)) + (delta>0?" below":" above")+" your monthly budget"}
      {r.emiType==="no_cost"?" · fee extra":""}
    </div>}
  </div>;
}

type Props = {kind?:"agent"|"traveler"|"standalone"; hash?:string; onEnquire?:(amount:number)=>void};

export default function TravelCalculator({kind="standalone",hash="",onEnquire}:Props){
  const initial=readPlan(hash);
  const [raw,setRaw]=useState(String(initial?.amount ?? 85000));
  const [limit,setLimit]=useState("10000");
  const [mode,setMode]=useState<"monthly"|"trip">("trip");
  const [months,setMonths]=useState<number>(initial?.months ?? 6);
  const [type,setType]=useState<EmiType>(initial?.type ?? "no_cost");
  const hypothetical=months>6 && type==="no_cost";
  const [compare,setCompare]=useState(Boolean(initial?.upgrade));
  const [second,setSecond]=useState(initial?.upgrade ?? "");
  const [measure,setMeasure]=useState(false);
  const monthly=mode==="monthly";
  const value=/^\d+$/.test(raw)?Number(raw):0;
  const budget=/^\d+$/.test(limit)?Number(limit):0;
  const active=monthly?budget:value;
  const valid=monthly?isBudget(budget):validTrip(value);
  const lo=monthly?1000:MIN_TRIP, hi=monthly?MAX_MONTHLY:MAX_TRIP;
  const base=valid?(monthly?tripForBudget(budget,months,type):estimate(value,months,type)):null;
  const upgrade=base && !monthly && compare && /^\d+$/.test(second) && validTrip(+second) && +second>value ? estimate(+second,months,type):null;
  const options=valid?TENURES.map(t=>({t,r:t===months?base:monthly?tripForBudget(budget,t):estimate(value,t)})):[];
  const canShare = base && !hypothetical && (monthly || !compare || upgrade);
  const ideas=!hypothetical&&monthly&&base?places.filter(p=>p.cost<=base.tripAmount):[];
  function event(name:string){trackEvent("travel_calculator_action",{source_type:kind,action:name,tenure:months,mode});}
  function changeMonths(t:number){if(t!==months)setType(defaultEmiType(t));setMonths(t);trackEvent("travel_calculator_term",{source_type:kind,tenure:t,mode});}
  const lastAmount=useRef("");
  function commit(){
    const key=[type,mode,active,months].join("-");
    if (!base || lastAmount.current === key) return;
    lastAmount.current=key;
    if (!monthly) trackEmiAmountChange({trip_amount:base.tripAmount,tenure:months,emi_type:base.emiType});
    else event("budget_changed");
  }
  function enquiry(amount:number){
    if(!onEnquire) return;
    event("enquire");onEnquire(amount);
  }
  return <div className={"sk-journey sk-calculator sk-"+kind}>
    <div className="sk-settings">
      <Glide options={modes} current={mode} label="Calculate by" select={opt=>{setMode(opt);event(opt);}}/>
      <div onBlur={commit} onPointerUp={e=>{if((e.target as HTMLInputElement).type==="range")commit();}}>
        <PriceInput label={monthly?"Monthly budget":"Trip amount"} raw={monthly?limit:raw}
          change={monthly?setLimit:setRaw} valid={valid}
          hint={monthly?"Enter whole rupees up to ₹1,70,000.":"Enter a trip cost between ₹50,000 and ₹5,00,000."}/>
        <Range value={Math.min(hi,Math.max(lo,active))} min={lo} max={hi} step={monthly?500:1000} label={monthly?"Adjust monthly budget":"Adjust trip amount"}
          onChange={v=>(monthly?setLimit:setRaw)(String(v))}/>
      </div>
      <div>
        <p className="font-semibold text-xs mb-2">Months</p>
        <Glide options={terms} current={months} select={changeMonths} label="Tenure in months"/>
      </div>
      <Glide options={emiTypes} current={type} label="EMI type" select={v=>{setType(v);event(v);}}/>
      {hypothetical && <p className="text-xs text-amber-900" role="status">
        What-if calculation only. Zero interest is generally illustrated for 3 or 6 months. Choose Standard EMI to share this tenure.
      </p>}
      {!monthly && <div>
        <Squash label="Compare a package upgrade" active={compare} change={v=>{setCompare(v);if(v)event("compare");}}/>
        {compare && <div className="space-y-2 my-2 sk-reveal">
          <PriceInput label="Upgrade price" raw={second} change={setSecond} valid={!!upgrade}
            hint="Enter a higher total trip price, up to ₹5,00,000."/>
          {kind!=="traveler" && <PackagePhotos/>}
        </div>}
        <Squash label="Check against my monthly budget" active={measure} change={setMeasure}/>
        {measure && <PriceInput label="Monthly budget" raw={limit} change={setLimit} valid={isBudget(budget)} hint="Enter whole rupees up to ₹1,70,000."/>}
      </div>}
    </div>

    <div className="sk-output">
      {base ? <>
        {hypothetical && <strong className="text-xs text-amber-900">Hypothetical only · No offer for this tenure</strong>}
        <Result r={base} monthly={monthly} ceiling={budget}/>
        {!monthly && measure && isBudget(budget) && <div className="sk-delta">
          <div className="sk-meter"><i style={{width:Math.min(100,100*base.monthlyEmi/budget)+"%"}}/></div>
          {base.monthlyEmi===budget?"Matches your monthly budget":rupees(Math.abs(base.monthlyEmi-budget))+(base.monthlyEmi>budget?" above":" below")+" your monthly budget"}
          {base.emiType==="no_cost"?" · fee extra":""}
        </div>}
        {upgrade && <div className="sk-delta sk-reveal" role="status">
          <b>Upgrade · {rupees(upgrade.monthlyEmi)}/month</b>
          <p>{difference(upgrade.monthlyEmi,base.monthlyEmi,"per month")} · {difference(upgrade.totalPayable,base.totalPayable,"in total")}</p>
          <p>Fee {rupees(upgrade.processingFee)} ({feeBasis(upgrade)}) · Interest {rupees(upgrade.totalInterest)} · Total {rupees(upgrade.totalPayable)}</p>
        </div>}
        <div className="flex gap-3 items-center flex-wrap">
          {canShare && <SharePanel label={kind==="agent"?"Preview & share":"Share estimate"} name="estimate"
            title={upgrade?"Holiday comparison":"Holiday estimate"}
            lines={[type==="no_cost"?"No Cost EMI · zero interest":"Standard EMI · 1.25% flat monthly",...estimateLines(base,upgrade?"Original":"Trip"),...(upgrade?estimateLines(upgrade,"Upgrade"):[]),
              "Illustration only · Subject to eligibility and lender approval."]}
            url={"https://www.sankash.in/emi-calculator"+planHash(base,upgrade)}/>}
          {!hypothetical && onEnquire && <button type="button" className="text-sm font-semibold inline-flex items-center gap-1 min-h-11" onClick={()=>enquiry(base.tripAmount)}>Ask about EMI <ArrowRight size={15}/></button>}
          {!hypothetical && kind==="standalone" && <Link className="text-sm font-semibold" state={{estimateAmount:base.tripAmount}} onClick={()=>event("enquire")} to="/for-travelers#emi-enquiry">Ask about EMI →</Link>}
        </div>
      </> : <p className="sk-delta" role="status">{valid?"That budget falls below the ₹50,000 trip minimum at this tenure. Try a longer plan or a higher monthly budget.":"Enter a valid amount for an estimate."}</p>}
      {valid && <details className="sk-all" open={kind==="standalone"||monthly}>
        <summary>{monthly?"Trip budgets by tenure":"Compare all six tenures"} <ChevronDown size={16}/></summary>
        {options.map(({t,r})=><button key={t} aria-pressed={months===t} type="button" onClick={()=>changeMonths(t)}>
          <strong>{t} mo<br/><small>{r?.emiType==="no_cost"?"No Cost":r?"Standard":""}</small></strong>{r?<><span>{rupees(r.tripAmount)} trip<br/>Total {rupees(r.totalPayable)}</span><b>{rupees(r.monthlyEmi)}/mo</b></>:<small>Below trip minimum</small>}
        </button>)}
      </details>}
      <p className="text-xs text-muted-foreground leading-relaxed">Illustration only. No Cost EMI assumes zero interest. Standard EMI uses 1.25% flat monthly interest. A 2.5% fee applies to these examples. Subject to eligibility and lender approval. This is not an APR or credit offer.</p>
      {!!ideas.length && <div className="sk-ideas">
        <b>Ideas within this example budget</b><p>Sample trip costs · no live availability</p>
        <div>{ideas.map(p=><button type="button" key={p.id} onClick={()=>{setRaw(String(p.cost));setMode("trip");setCompare(false);setMeasure(true);event("sample");}}>
          <img src={p.image} loading="lazy" alt=""/>{p.name}<br/>{rupees(p.cost)}
        </button>)}</div>
      </div>}
    </div>
  </div>;
}
