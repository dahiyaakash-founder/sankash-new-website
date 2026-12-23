import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowRightLeft, ChevronDown, PlaneTakeoff } from "lucide-react";
import { TENURES, formatINR as rupees, defaultEmiType, type EmiType, type EmiResult } from "@/lib/emi-calculator";
import { trackEmiAmountChange, trackEvent } from "@/lib/analytics";
import { difference, estimate, estimateLines, feeBasis, MAX_TRIP, MIN_TRIP, planHash, readPlan, tripForBudget, validTrip } from "@/lib/travel-estimates";
import { Glide, Money, Range, Squash } from "./Controls";
import { SharePanel } from "./SharePanel";
import { places } from "./places";
import { callbackState } from "@/lib/emi-callback";
import type { AgentOrigin } from "@/lib/agent-quote";
import "./calculator.css";

const emiTypes = [["no_cost","No Cost EMI"],["standard","Standard EMI"]] as const;
const terms = TENURES.map(t => [t,String(t)] as const);
const modes = [["trip","Trip cost"],["monthly","Monthly budget"]] as const;
const MAX_MONTHLY = 170000;
const isBudget = (value:number) => Number.isSafeInteger(value) && value > 0 && value <= MAX_MONTHLY;

function PriceInput({ label, raw, change, valid, hint, compare }: {
  label:string; raw:string; change:(v:string)=>void; valid:boolean; hint:string; compare?:boolean;
}) {
  const id = useId();
  return <div>
    <label htmlFor={id} className="sk-field">{label}
      <span><b aria-hidden="true">₹</b><input id={id} type="text" inputMode="numeric" value={raw}
        enterKeyHint={compare ? "go" : undefined} autoComplete="off" placeholder="Enter amount" aria-invalid={!valid} aria-describedby={!valid?id+"-hint":undefined}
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

function PackageComparison({base, upgrade, budget}:{
  base: EmiResult; upgrade: EmiResult; budget?: number;
}) {
  const gap = (r:EmiResult, limit:number) => {
    const diff = r.monthlyEmi - limit;
    return diff === 0 ? "Matches" : rupees(Math.abs(diff)) + (diff > 0 ? " over" : " under");
  };
  return <section className="sk-ticket sk-comparison" aria-label="Package comparison">
    <div className="flex items-center justify-between gap-2">
      <strong>Package comparison</strong>
      <span className="sk-type">{base.tenure} months · {base.emiType === "no_cost" ? "No Cost EMI" : "Standard EMI"}</span>
    </div>
    <table>
      <thead><tr><td/><th scope="col">Original</th><th scope="col">Upgrade</th></tr></thead>
      <tbody>
        <tr><th scope="row">Trip price</th><td>{rupees(base.tripAmount)}</td><td>{rupees(upgrade.tripAmount)}</td></tr>
        <tr className="sk-monthly"><th scope="row">EMI / mo</th><td>{rupees(base.monthlyEmi)}</td><td>{rupees(upgrade.monthlyEmi)}</td></tr>
        <tr><th scope="row">Fee</th><td>{rupees(base.processingFee)}</td><td>{rupees(upgrade.processingFee)}</td></tr>
        <tr><th scope="row">Interest</th><td>{rupees(base.totalInterest)}</td><td>{rupees(upgrade.totalInterest)}</td></tr>
        <tr className="sk-total"><th scope="row">Total</th><td>{rupees(base.totalPayable)}</td><td>{rupees(upgrade.totalPayable)}</td></tr>
        {budget !== undefined && <tr><th scope="row">Budget / mo</th><td>{gap(base, budget)}</td><td>{gap(upgrade, budget)}</td></tr>}
      </tbody>
    </table>
    <div className="sk-insight">
      <strong>{difference(upgrade.monthlyEmi, base.monthlyEmi, "per month")}</strong>
      <p>{difference(upgrade.totalPayable, base.totalPayable, "in total")} including fees</p>
    </div>
    <p>Fee {feeBasis(base)}. Instalments rounded to the nearest rupee.</p>
  </section>;
}

// `origin` marks the generic agent link landing: amounts start empty so a
// default is never mistaken for the traveller's own quote.
type Props = {kind?:"agent"|"traveler"|"standalone"; hash?:string; onEnquire?:(amount:number)=>void; origin?:AgentOrigin|null};

export default function TravelCalculator({kind="standalone",hash="",onEnquire,origin}:Props){
  const initial=readPlan(hash);
  const [raw,setRaw]=useState(origin && !initial ? "" : String(initial?.amount ?? 85000));
  const [limit,setLimit]=useState(origin && !initial ? "" : "10000");
  const [mode,setMode]=useState<"monthly"|"trip">("trip");
  const [months,setMonths]=useState<number>(initial?.months ?? 6);
  const [type,setType]=useState<EmiType>(initial?.type ?? "no_cost");
  const hypothetical=months>6 && type==="no_cost";
  const [compare,setCompare]=useState(Boolean(initial?.upgrade));
  const [second,setSecond]=useState(initial?.upgrade ?? "");
  const comparison = useRef<HTMLDivElement>(null);
  const comparisonId = useId();
  const [tried, setTried] = useState(false);
  const [measure,setMeasure]=useState(false);
  const monthly=mode==="monthly";
  const value=/^\d+$/.test(raw)?Number(raw):0;
  const budget=/^\d+$/.test(limit)?Number(limit):0;
  const active=monthly?budget:value;
  const valid=monthly?isBudget(budget):validTrip(value);
  const blank=!!origin && (monthly?limit:raw)==="";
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
    // From the generic agent link the typed amount stays on this device: it is
    // used for the calculation and a requested callback, never for measurement.
    if (!monthly) { if (!origin) trackEmiAmountChange({trip_amount:base.tripAmount,tenure:months,emi_type:base.emiType}); }
    else event("budget_changed");
  }
  function asked(){
    event("enquire");
    if(origin) trackEvent("agent_quote_link",{source_type:origin,action:"callback_intent"});
  }
  function enquiry(amount:number){
    if(!onEnquire) return;
    event("enquire");onEnquire(amount);
  }
  function showComparison(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!upgrade) {
      setTried(true);
      if (!valid || value === MAX_TRIP) {
        const trip = e.currentTarget.closest(".sk-settings")?.querySelector<HTMLInputElement>(".sk-field input");
        trip?.focus();
        trip?.select();
      } else {
        e.currentTarget.querySelector("input")?.focus();
      }
      return;
    }
    event("view_comparison");
    comparison.current?.focus({preventScroll:true});
    comparison.current?.scrollIntoView?.({block:"start"});
  }
  const packages = upgrade && base ? [base, upgrade] : base ? [base] : [];
  return <div className={"sk-journey sk-calculator sk-"+kind}>
    <div className="sk-settings">
      <Glide options={modes} current={mode} label="Calculate by" select={opt=>{setMode(opt);event(opt);}}/>
      <div onBlur={commit} onPointerUp={e=>{if((e.target as HTMLInputElement).type==="range")commit();}}>
        <PriceInput label={monthly?"Monthly budget":"Trip amount"} raw={monthly?limit:raw}
          change={monthly?setLimit:setRaw} valid={valid||blank}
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
        <Squash label="Compare a package upgrade" active={compare} change={v=>{setCompare(v);setTried(false);if(v)event("compare");}}/>
        {compare && <div className="space-y-2 my-2 sk-reveal">
          <form onSubmit={showComparison} className="sk-upgrade">
            <PriceInput label="Upgrade price" raw={second} change={setSecond} compare
              valid={!!upgrade || (!second && !tried && valid && value < MAX_TRIP)}
              hint={!valid ? "Correct the original trip price first." : value === MAX_TRIP
                ? "₹5,00,000 is the maximum. Lower your original trip price or turn off comparison."
                : "Enter the new total above " + rupees(value) + " and up to ₹5,00,000."}/>
            <div role="status" className="sk-summary">
              {upgrade && base ? <>
                <b>{difference(upgrade.monthlyEmi, base.monthlyEmi, "per month")}</b>
                <span>{rupees(base.monthlyEmi)} → {rupees(upgrade.monthlyEmi)} · {months} months</span>
              </> : !second && !tried && valid && value < MAX_TRIP && <span>Enter the full upgraded price, including the original trip.</span>}
            </div>
            <button type="submit" className="sk-press sk-compare" aria-controls={upgrade ? comparisonId : undefined}>
              Compare packages <ArrowRightLeft size={16} aria-hidden="true"/>
            </button>
          </form>
          {kind!=="traveler" && <PackagePhotos/>}
        </div>}
        <Squash label="Check against my monthly budget" active={measure} change={setMeasure}/>
        {measure && <PriceInput label="Monthly budget" raw={limit} change={setLimit} valid={isBudget(budget)||(!!origin&&limit==="")} hint="Enter whole rupees up to ₹1,70,000."/>}
      </div>}
    </div>

    <div className="sk-output">
      {base ? <>
        {hypothetical && <strong className="text-xs text-amber-900">Hypothetical only · No offer for this tenure</strong>}
        {upgrade ? <div ref={comparison} id={comparisonId} tabIndex={-1} className="sk-comparison-target" aria-label="Package comparison results">
          <PackageComparison base={base} upgrade={upgrade} budget={measure && isBudget(budget) ? budget : undefined}/>
        </div> : <Result r={base} monthly={monthly} ceiling={budget}/>}
        {!upgrade && !monthly && measure && isBudget(budget) && <div className="sk-delta">
          <div className="sk-meter"><i style={{width:Math.min(100,100*base.monthlyEmi/budget)+"%"}}/></div>
          {base.monthlyEmi===budget?"Matches your monthly budget":rupees(Math.abs(base.monthlyEmi-budget))+(base.monthlyEmi>budget?" above":" below")+" your monthly budget"}
          {base.emiType==="no_cost"?" · fee extra":""}
        </div>}
        <div className="flex gap-3 items-center flex-wrap">
          {canShare && <SharePanel label={kind==="agent"?"Preview & share":"Share estimate"} name="estimate"
            title={upgrade?"Holiday comparison":"Holiday estimate"}
            lines={[type==="no_cost"?"No Cost EMI · zero interest":"Standard EMI · 1.25% flat monthly",...estimateLines(base,upgrade?"Original":"Trip"),...(upgrade?estimateLines(upgrade,"Upgrade"):[]),
              ...(upgrade ? [difference(upgrade.monthlyEmi,base.monthlyEmi,"per month") + " · " + difference(upgrade.totalPayable,base.totalPayable,"in total")] : []),
              "Illustration only · Subject to eligibility and lender approval."]}
            url={"https://www.sankash.in/emi-calculator"+planHash(base,upgrade)}/>}
          {canShare && (onEnquire || kind === "standalone") && <div className={upgrade ? "sk-ask-pair" : ""}>
            {packages.map(plan => {
              const label = upgrade ? "Callback for " + rupees(plan.tripAmount) : "Request an EMI callback";
              const content = <>{label}<ArrowRight size={15} aria-hidden="true"/></>;
              const css = upgrade ? "text-sm font-semibold inline-flex items-center gap-1 min-h-11" : "sk-callback";
              return onEnquire
                ? <button key={plan.tripAmount} type="button" className={css} onClick={()=>enquiry(plan.tripAmount)}>{content}</button>
                : <Link key={plan.tripAmount} className={css} state={callbackState({amount:plan.tripAmount,origin})} onClick={asked} to="/for-travelers#emi-enquiry">{content}</Link>;
            })}
          </div>}
        </div>
      </> : <p className="sk-delta" role="status">{valid?"That budget falls below the ₹50,000 trip minimum at this tenure. Try a longer plan or a higher monthly budget.":blank?(monthly?"Enter your monthly budget to see a trip estimate.":"Enter the total from your agent's quote to see the monthly cost, fees and total payable."):"Enter a valid amount for an estimate."}</p>}
      {valid && <details className="sk-all" open={kind==="standalone"||monthly}>
        <summary>{monthly?"Trip budgets by tenure":upgrade && base ? "Tenures for the "+rupees(base.tripAmount)+" trip" : "Compare all six tenures"} <ChevronDown size={16}/></summary>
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
