import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { TENURES, type EmiResult } from "@/lib/emi-calculator";
import { estimate, planHash, readPlan, tripForBudget } from "@/lib/travel-estimates";
import { FileDeck, quoteEvidence } from "@/components/journey/QuoteExperience";
import { HoldReset } from "@/components/journey/Controls";
import TravelCalculator from "@/components/journey/TravelCalculator";
import { readPicks } from "@/components/journey/Planner";
import TravelerBuildTripFlow from "@/components/travelers/TravelerBuildTripFlow";
import HomepageHero from "@/components/home/HomepageHero";
import type { ItineraryAnalysis } from "@/lib/itinerary-analysis-service";

describe("Holiday estimate", () => {
  for (const months of TENURES) {
    it("finds the last affordable rupee for " + months + " months with rounding and fees",()=>{
      const financed = (r:EmiResult) => months<=6 ? r.tripAmount : r.totalPayable;
      for(const amount of [1,2500,5000,9999,10000,16666,16667,75000,170000]){
        const plan=tripForBudget(amount,months);
        if(!plan){
          expect(financed(estimate(50000,months))).toBeGreaterThan(amount*months);
          continue;
        }
        expect(financed(plan)).toBeLessThanOrEqual(amount*months);
        if(plan.tripAmount<500000) expect(financed(estimate(plan.tripAmount+1,months))).toBeGreaterThan(amount*months);
      }
    });
  }

  it("round-trips the comparison and rejects malformed terms, extra details and lower upgrades",()=>{
    const hash=planHash(estimate(85000,6),estimate(97000,6));
    expect(readPlan(hash)).toEqual({amount:85000,months:6,upgrade:"97000",type:"no_cost"});
    for (const bad of ["#plan=49999-3","#plan=85000-7",hash+"-extra","#plan=85000-6-84000","#plan=500001-24"]) {
      expect(readPlan(bad)).toBeNull();
    }
  });

  it("preserves the published manual Standard EMI selection on a six-month plan",()=>{
    const standard=estimate(85000,6,"standard");
    expect(standard).toMatchObject({monthlyEmi:15583,processingFee:2125,totalInterest:6375,totalPayable:93500});
    const hash=planHash(standard);
    expect(readPlan(hash)?.type).toBe("standard");
    render(<TravelCalculator kind="agent" hash={hash}/>);
    expect(screen.getByText("₹93,500")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("12 months"));
    fireEvent.click(screen.getByRole("button",{name:"No Cost EMI"}));
    expect(screen.queryByText("Preview & share")).toBeNull();
  });

  it("shows both totals at the point of comparison and routes the chosen amount", () => {
    const enquire = vi.fn();
    render(<TravelCalculator kind="traveler" onEnquire={enquire}/>);
    fireEvent.click(screen.getByRole("switch", {name:"Compare a package upgrade"}));
    const upgrade = screen.getByRole("textbox", {name:"Upgrade price"});
    const compare = screen.getByRole("button", {name:"Compare packages"});
    fireEvent.click(compare);
    expect(upgrade).toHaveFocus();
    expect(upgrade).toHaveAttribute("aria-invalid", "true");
    fireEvent.change(upgrade, {target:{value:"₹1,00,000"}});
    expect(screen.getByRole("status")).toHaveTextContent("₹2,500 more per month");
    fireEvent.click(compare);
    const card = screen.getByRole("region", {name:"Package comparison"});
    expect(card.parentElement).toHaveFocus();
    for (const price of ["₹14,167","₹16,667","₹87,125","₹1,02,500","₹15,375 more in total"]) {
      expect(card).toHaveTextContent(price);
    }
    fireEvent.click(screen.getByText("Check against my monthly budget"));
    fireEvent.change(screen.getByRole("textbox",{name:"Monthly budget"}),{ target:{value:"15000"} });
    expect(card).toHaveTextContent("₹833 under");
    expect(card).toHaveTextContent("₹1,667 over");
    fireEvent.click(screen.getByText("Callback for ₹1,00,000"));
    expect(enquire).toHaveBeenLastCalledWith(100000);
    fireEvent.click(screen.getByText("Callback for ₹85,000"));
    expect(enquire).toHaveBeenLastCalledWith(85000);
    fireEvent.change(upgrade,{target:{value:"85000"}});
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("Share estimate")).toBeNull();
    fireEvent.change(screen.getByRole("textbox",{name:"Trip amount"}),{target:{value:"500000"}});
    fireEvent.click(compare);
    expect(screen.getByRole("textbox",{name:"Trip amount"})).toHaveFocus();
    expect(screen.getByText(/is the maximum/)).toBeVisible();
  });

  it("opens an agent preview with both totals and exact calculator link",async()=>{
    render(<TravelCalculator kind="agent" hash="#plan=85000-6-97000"/>);
    const comparison = screen.getByRole("region", { name: "Package comparison" });
    expect(comparison).toHaveTextContent("₹2,000 more per month");
    expect(comparison).toHaveTextContent("₹12,300 more in total");
    fireEvent.click(screen.getByRole("button",{name:"Preview & share"}));
    const link=await screen.findByRole("link",{name:"Open in WhatsApp"});
    const message=new URL(link.getAttribute("href")!).searchParams.get("text");
    expect(message).toContain("₹87,125");
    expect(message).toContain("₹99,425");
    expect(message).toContain("paid separately");
    expect(message).toContain("https://www.sankash.in/emi-calculator#plan=85000-6-97000");
  });

  it("suppresses estimates and sharing for an invalid typed cost and restores monthly discovery",()=>{
    const enquire=vi.fn();
    render(<TravelCalculator kind="traveler" onEnquire={enquire}/>);
    fireEvent.change(screen.getByRole("textbox",{name:"Trip amount"}),{target:{value:"49999"}});
    expect(screen.queryByText("Share estimate")).toBeNull();
    expect(screen.queryByText("Request an EMI callback")).toBeNull();
    fireEvent.click(screen.getByRole("button",{name:"Monthly budget"}));
    expect(screen.getByText(/Ideas within/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"Request an EMI callback"}));
    expect(enquire).toHaveBeenCalledWith(60000);
    fireEvent.click(screen.getByRole("button",{name:/Goa/}));
    expect(screen.getByRole("textbox",{name:"Trip amount"})).toHaveValue("54000");
  });

  it("takes each home example to its matching calculator with six months selected",()=>{
    render(<MemoryRouter><HomepageHero/></MemoryRouter>);
    for(const amount of [120000,96000,108000,84000,72000,54000]){
      expect(screen.getByLabelText(/EMI example/)).toHaveAttribute("href","/emi-calculator#plan="+amount+"-6");
      fireEvent.click(screen.getByLabelText("Next destination"));
    }
  });
});

describe("Travel drafts and shortlists",()=>{
  it("accepts only the six known place IDs and a single optional reply",()=>{
    expect(readPicks("#pick=maldives.bali~dubai.bali")).toEqual({original:["Maldives","Bali"],reply:["Dubai","Bali"]});
    for(const bad of ["#pick=", "#pick=unknown","#pick=bali.bali","#pick=goa~dubai~bali","#pick=bali&token=1"]) {
      expect(readPicks(bad)).toBeNull();
    }
  });

  it("matches a partner’s choice and offers to share a comparison back",async()=>{
    const previous=window.location.href;
    window.history.replaceState(null,"","/for-travelers#pick=maldives.bali");
    try {
      render(<TravelerBuildTripFlow onGoToEmi={vi.fn()} onGoToQuoteReview={vi.fn()}/>);
      fireEvent.click(screen.getByRole("button",{name:"Bali"}));
      expect(screen.getByText("You both like Bali")).toBeInTheDocument();
      fireEvent.click(screen.getByText("Share comparison"));
      const link=await screen.findByRole("link",{name:"Open in WhatsApp"});
      expect(decodeURIComponent(link.getAttribute("href")!)).toContain("#pick=maldives.bali~bali");
    } finally {window.history.replaceState(null,"",previous);}
  });

  it("supports keyboard confirmation and cancellation without deleting on a tap",()=>{
    const clear=vi.fn();
    render(<HoldReset onReset={clear}>Reset</HoldReset>);
    fireEvent.click(screen.getByText("Reset"));
    fireEvent.click(screen.getByText("Keep"));
    expect(clear).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Reset"));
    fireEvent.click(within(screen.getByRole("group")).getByText("Clear"));
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("reorders and removes locally without uploading",()=>{
    const change=vi.fn();
    const files=[new File(["x"],"A.pdf"),new File(["y"],"B.pdf")];
    render(<FileDeck files={files} change={change}/>);
    fireEvent.click(screen.getByLabelText("Move file 2 earlier"));
    expect(change).toHaveBeenCalledWith([files[1],files[0]]);
    fireEvent.click(screen.getByLabelText("Remove file 2"));
    expect(change).toHaveBeenCalledWith([files[0]]);
  });

  it("only labels literal source text as matched and ignores file headers",()=>{
    const lines=quoteEvidence({raw_text:"--- File 1: demo.pdf\nStay at Reef resort and spa",
      extracted_snippets_json:["Reef resort","Boat included","demo.pdf"]} as ItineraryAnalysis);
    expect(lines.map(l=>l.matched)).toEqual([true,false,false]);
  });
});
