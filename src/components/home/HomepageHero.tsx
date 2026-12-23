import { useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, ChevronLeft, ChevronRight, Plane } from "lucide-react";
import { Link } from "react-router-dom";
import { AGENT_LOGIN_URL } from "@/lib/constants";
import { trackAgentLoginClick, trackEvent, trackTravelerPathClick } from "@/lib/analytics";
import { formatINR } from "@/lib/emi-calculator";
import { estimate, feeBasis, planHash } from "@/lib/travel-estimates";
import { budgetAnswer, budgetNeeded, typeLabel } from "@/lib/holiday-discovery";
import { useHolidayPlan } from "@/hooks/use-holiday-plan";
import BudgetPicker from "../holidays/BudgetPicker";
import { magnetic, Money } from "../journey/Controls";
import { places } from "../journey/places";
import "./hero.css";

// The ticket is one fixed six-month example per photo. It never follows the
// budget panel, so a destination is never shown at two prices on this screen.
function DestinationTicket(){
  const [index, setIndex] = useState(0);
  const start=useRef<[number,number]>();
  const destination=places[index];
  const plan=estimate(destination.cost,6);
  const show=(offset:number)=>{
    setIndex(prev=>(prev+offset+places.length)%places.length);
    trackEvent("holiday_example_swipe",{source_type:"homepage"});
  };
  return <div className="sk-sample">
   <p className="sk-sample-note"><b>Separate examples, always 6 months</b><span>These do not follow the budget or term you set{" "}<i className="sk-above">above</i><i className="sk-beside">alongside</i>.</span></p>
   <div className="sk-postcard" role="region" aria-label="Holiday examples" aria-roledescription="carousel"
    onTouchStart={e=>{const t=e.touches[0];start.current=e.touches.length===1?[t.clientX,t.clientY]:undefined;}}
    onTouchCancel={()=>{start.current=undefined;}}
    onTouchEnd={e=>{
      if(!start.current)return;
      const [x,y]=start.current;
      start.current=undefined;
      const t=e.changedTouches[0],dx=t.clientX-x;
      if(Math.abs(dx)>45 && Math.abs(dx)>Math.abs(y-t.clientY)*1.5)show(dx<0?1:-1);
    }}>
    <div className="sk-cover">
      <img key={destination.id} width="506" height="506" src={destination.image} alt={destination.caption} draggable={false} />
      <div className="sk-folio">6-month example · {String(index+1).padStart(2,"0")} / 06</div>
      <div className="sk-arrows">
        <button type="button" aria-label="Previous destination" onClick={()=>show(-1)}><ChevronLeft/></button>
        <button type="button" aria-label="Next destination" onClick={()=>show(1)}><ChevronRight/></button>
      </div>
      <div aria-live="polite" aria-atomic="true" className="sk-location" key={destination.name}>
        <p>{destination.caption}</p>
        <strong>{destination.name}</strong>
      </div>
    </div>
    <div className="sk-route" aria-hidden="true"><Plane key={index} size={19} style={{left:5+index*18+"%"}}/></div>
    <div className="sk-fare" aria-live="polite">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p>{formatINR(plan.tripAmount)} sample trip · 6 months</p>
          <div><Money amount={plan.monthlyEmi}/> / month</div>
        </div>
        <Link aria-label={"Explore "+destination.name+" EMI example"} to={"/emi-calculator"+planHash(plan)}
          onClick={()=>trackTravelerPathClick({traveler_path:"check_emi",cta_location:"homepage_example"})}>
          Explore <ArrowUpRight size={16}/>
        </Link>
      </div>
      <p>{formatINR(plan.processingFee)} separate fee · {formatINR(plan.totalPayable)} total</p>
      <small>Illustration only, fixed at 6 months. Zero interest subject to lender approval.</small>
    </div>
   </div>
  </div>;
}

function BudgetAnswer(){
  const {raw,months,budget,update}=useHolidayPlan();
  const a=budgetAnswer(budget,months);
  const count=a.matches.length;
  const cheapest=a.others[0];
  return <div className="sk-finder">
    <BudgetPicker raw={raw} months={months} update={update} source="homepage"/>
    <div className="sk-answer" aria-live="polite" aria-atomic="true">
      {a.max ? <>
        <p className="sk-answer-label">Example trip amount, up to</p>
        <Money amount={a.max.tripAmount}/>
        <p><span className="sk-wide">{formatINR(a.max.monthlyEmi)}/month × {months} months · </span>{typeLabel(a.max)} · fee {feeBasis(a.max)}</p>
        <p><b>{count} of {places.length}</b> sample destinations fit this budget{a.capped?" · ₹5,00,000 is the most these illustrations cover":""}</p>
      </> : a.valid ? <>
        <p className="sk-answer-label">Below the smallest example</p>
        <p>At {months} months this budget is under the ₹50,000 minimum trip these illustrations cover.</p>
      </> : <p>Enter a monthly budget to see what it could cover.</p>}
      {a.valid && !count && cheapest && <div className="sk-adjust">
        <button type="button" onClick={()=>update({raw:String(cheapest.needed)})}>Try {formatINR(budgetNeeded(cheapest.place.cost,months))} a month</button>
        {a.longer && <button type="button" onClick={()=>update({months:a.longer!})}>Try {a.longer} months</button>}
      </div>}
      <small>Illustration only, not a price or offer. Subject to eligibility and lender approval.</small>
    </div>
    <Link to="/holidays" className="sk-go sk-pull" onPointerMove={magnetic}
      onClick={()=>trackTravelerPathClick({traveler_path:"check_emi",cta_location:"homepage_budget_finder"})}>
      {count ? "See "+count+" matching example"+(count>1?"s":"") : "See all six examples"} <ArrowRight size={18}/>
    </Link>
  </div>;
}

export default function HomepageHero(){
  return <section className="sk-journey sk-hero">
    <div className="container sk-hero-inner">
      <div className="sk-intro">
        <div className="sk-brand-label"><span/> Holidays on a monthly budget</div>
        <h1>Where can I go on my <em>monthly budget?</em></h1>
        <p>Set what you can pay each month for the whole trip. See what it could cover, with every cost shown.</p>
        <BudgetAnswer/>
        <div className="sk-linkrow sk-have-quote">
          <b>Already have a quote?</b>
          <Link to="/for-travelers#quote-upload-section"
            onClick={()=>trackTravelerPathClick({traveler_path:"review_quote",cta_location:"homepage_hero"})}>Review my quote <ArrowRight size={14}/></Link>
          <Link to="/emi-calculator"
            onClick={()=>trackTravelerPathClick({traveler_path:"check_emi",cta_location:"homepage_hero"})}>EMI calculator <ArrowRight size={14}/></Link>
        </div>
        <div className="sk-business">
          <Link to="/for-travel-agents">Travel business? <b>Explore agent tools ↗</b></Link>
          <a href={AGENT_LOGIN_URL} target="_blank" rel="noopener noreferrer"
            onClick={()=>trackAgentLoginClick({cta_location:"hero"})}>Existing agent? <b>Log in ↗</b></a>
        </div>
      </div>
      <DestinationTicket/>
    </div>
  </section>;
}
