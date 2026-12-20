import { useRef, useState } from "react";
import { ArrowRight, Upload, Calculator, ArrowUpRight, ChevronLeft, ChevronRight, Plane } from "lucide-react";
import { Link } from "react-router-dom";
import { AGENT_LOGIN_URL } from "@/lib/constants";
import { trackAgentLoginClick, trackEvent, trackTravelerPathClick } from "@/lib/analytics";
import { formatINR } from "@/lib/emi-calculator";
import { estimate, planHash } from "@/lib/travel-estimates";
import { magnetic, Money } from "../journey/Controls";
import { places } from "../journey/places";
import "./hero.css";

function DestinationTicket(){
  const [index, setIndex] = useState(0);
  const start=useRef<[number,number]>();
  const destination=places[index];
  const plan=estimate(destination.cost,6);
  const show=(offset:number)=>{
    setIndex(prev=>(prev+offset+places.length)%places.length);
    trackEvent("holiday_example_swipe",{source_type:"homepage"});
  };
  return <div className="sk-postcard" role="region" aria-label="Holiday examples" aria-roledescription="carousel"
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
      <div className="sk-folio">Sample trip · {String(index+1).padStart(2,"0")} / 06</div>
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
          <p>{formatINR(plan.tripAmount)} trip · 6 months</p>
          <div><Money amount={plan.monthlyEmi}/> / month</div>
        </div>
        <Link aria-label={"Explore "+destination.name+" EMI example"} to={"/emi-calculator"+planHash(plan)}
          onClick={()=>trackTravelerPathClick({traveler_path:"check_emi",cta_location:"homepage_example"})}>
          Explore <ArrowUpRight size={16}/>
        </Link>
      </div>
      <p>{formatINR(plan.processingFee)} separate fee · {formatINR(plan.totalPayable)} total</p>
      <small>Illustration only. Zero interest subject to lender approval.</small>
    </div>
  </div>;
}

export default function HomepageHero(){
  return <section className="sk-journey sk-hero">
    <div className="container sk-hero-inner">
      <div className="sk-intro">
        <div className="sk-brand-label"><span/> Travel fintech platform</div>
        <h1>Know what your holiday really costs <em>before you pay.</em></h1>
        <p>Get a free breakdown of your travel quote or see what your trip could cost per month. No credit impact.</p>
        <div className="sk-actions">
          <Link to="/for-travelers#quote-upload-section" className="sk-pull" onPointerMove={magnetic}
            onClick={()=>trackTravelerPathClick({traveler_path:"review_quote",cta_location:"homepage_hero"})}>
            <Upload size={19}/><span>Upload a Quote<small>Free holiday review</small></span><ArrowRight size={17}/>
          </Link>
          <Link to="/for-travelers#emi-section" className="sk-pull" onPointerMove={magnetic}
            onClick={()=>trackTravelerPathClick({traveler_path:"check_emi",cta_location:"homepage_hero"})}>
            <Calculator size={19}/><span>Check Holiday EMI<small>See monthly cost</small></span><ArrowRight size={17}/>
          </Link>
        </div>
        <div className="sk-business">
          <Link to="/for-travel-agents">Travel business? <b>Explore tools ↗</b></Link>
          <a href={AGENT_LOGIN_URL} target="_blank" rel="noopener noreferrer"
            onClick={()=>trackAgentLoginClick({cta_location:"hero"})}>Existing agent? <b>Log in ↗</b></a>
        </div>
      </div>
      <DestinationTicket/>
    </div>
  </section>;
}
