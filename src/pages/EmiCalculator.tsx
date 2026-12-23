import TravelCalculator from "@/components/journey/TravelCalculator";
import SiteLayout from "@/components/SiteLayout";
import SEOHead, { createFAQSchema } from "@/components/SEOHead";
import { Button } from "@/components/ui/button";
import { Link, useLocation } from "react-router-dom";
import { Calculator, ArrowRight, Upload, Users } from "lucide-react";
import { AGENT_SIGNUP_URL } from "@/lib/constants";
import { trackEmiCalculatorView } from "@/lib/analytics";
import { useEffect, useRef } from "react";
import { EMI_CALCULATOR_SEO } from "@/lib/site-seo";
import { agentOrigin } from "@/lib/agent-quote";
import { trackEvent } from "@/lib/analytics";
import { formatINR } from "@/lib/emi-calculator";
import { estimate, feeBasis, planHash } from "@/lib/travel-estimates";

// Worked examples from the same functions as the calculator above.
const exampleBudgets = [[50000, "₹50,000"], [100000, "₹1 lakh"], [200000, "₹2 lakh"]] as const;
const exampleMonths = [6, 12];

function HolidayExamples() {
  return <section className="py-8 md:py-14" aria-labelledby="emi-examples">
    <div className="container max-w-5xl space-y-5">
      <div className="max-w-3xl space-y-2">
        <h2 id="emi-examples" className="text-2xl font-heading font-bold text-foreground">EMI for a ₹50,000, ₹1 lakh or ₹2 lakh holiday</h2>
        <p className="text-sm text-muted-foreground leading-relaxed">
          What a whole-trip budget could cost per month over 6 and 12 months, with the fee, interest and total payable. These are illustrations on the calculator's current terms, not offers or prices.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {exampleBudgets.map(([amount, name]) => <article key={amount} aria-label={name + " holiday"} className="rounded-2xl border bg-card p-4 space-y-3 min-w-0">
          <h3 className="font-heading font-bold text-foreground">{name} holiday{amount >= 100000 && <span className="font-normal text-xs text-muted-foreground"> ({formatINR(amount)})</span>}</h3>
          {exampleMonths.map(months => {
            const r = estimate(amount, months), kind = r.emiType === "no_cost" ? "No Cost EMI" : "Standard EMI";
            return <div key={months} className="border-t pt-3 space-y-1 text-sm">
              <p className="text-xs font-semibold text-primary uppercase tracking-wide">{months} months · {kind}</p>
              <p className="font-heading font-bold text-lg text-foreground">{formatINR(r.monthlyEmi)}<span className="text-xs font-normal text-muted-foreground"> / month</span></p>
              <dl className="text-xs text-muted-foreground grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                <dt>Processing fee</dt><dd className="text-right">{formatINR(r.processingFee)} ({feeBasis(r)})</dd>
                <dt>Interest</dt><dd className="text-right">{formatINR(r.totalInterest)}</dd>
                <dt>Total payable</dt><dd className="text-right font-semibold text-foreground">{formatINR(r.totalPayable)}</dd>
              </dl>
              <Link to={"/emi-calculator" + planHash(r)} aria-label={"Adjust the " + name + " holiday over " + months + " months in the calculator"}
                onClick={() => document.getElementById("calculator")?.scrollIntoView?.({ block: "start" })}
                className="inline-flex items-center gap-1 min-h-11 text-sm font-semibold text-primary">
                Adjust {months}-month example <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>;
          })}
        </article>)}
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed max-w-3xl">
        Illustrative examples only. No Cost EMI is shown at zero interest for 6 months and Standard EMI at 1.25% flat monthly interest for 12 months, each with a 2.5% processing fee; instalments are rounded to the nearest rupee. Subject to customer eligibility and lender approval. This is not an APR, a credit offer or a holiday price.
        {" "}Still choosing where to go? <Link to="/holidays" className="font-semibold text-primary underline underline-offset-2">See holiday ideas by monthly budget</Link>.
      </p>
    </div>
  </section>;
}

export const emiFaqs = [
  { q: "What is a travel EMI calculator?", a: "A travel EMI calculator helps you estimate the monthly instalment for a holiday or travel booking. Enter your trip cost, choose a tenure between 3 and 24 months, and see what your booking would cost per month — with or without interest." },
  { q: "How does No Cost EMI work for holidays?", a: "No Cost EMI means you pay exactly the trip cost divided across monthly instalments, with zero interest. A one-time processing fee of 2.5% applies. On SanKash, No Cost EMI is generally available for 3 and 6-month tenures. No Cost EMI is subject to customer eligibility, lender approval, and applicable partner criteria. T&C apply." },
  { q: "What is the difference between No Cost EMI and Standard EMI?", a: "No Cost EMI carries zero interest — you only pay a one-time processing fee. Standard EMI applies a flat interest rate of 1.25% per month on the loan amount, making it more suitable for longer tenures of 9 to 24 months. Both options include a 2.5% processing fee. Subject to eligibility and lender approval. T&C apply." },
  { q: "Why do travel agents use EMI during checkout?", a: "Travel agents offering No Cost EMI at checkout see 20% higher sales and 40% better booking conversion. EMI removes the upfront cost barrier, helping customers choose premium packages and complete bookings faster. Agents get paid in full by the lender, so there's no collection risk." },
  { q: "Can I use travel EMI for partial bookings like flights or hotels?", a: "Travel EMI can be available for full holiday packages as well as eligible partial bookings such as flights, hotels, or land packages. Final availability depends on booking type, customer profile, merchant setup, and lender approval." },
  { q: "Can I use SanKash if I am not booking through a registered SanKash travel agent?", a: "Yes, in many cases you can. You may book through your own travel agent, make eligible direct travel bookings, or share the details of a non-registered agent with us. Where feasible, our team can evaluate and onboard the agent so your booking can be supported through SanKash." },
];

const EmiCalculator = () => {
  const { hash, search, key: visit } = useLocation();
  // The generic agent link or QR: a fixed label, never shown and never proof of anything.
  const origin = agentOrigin(search, hash);
  const hasTrackedView = useRef(false);
  useEffect(() => {
    if (!hasTrackedView.current) {
      trackEmiCalculatorView();
      hasTrackedView.current = true;
    }
  }, []);
  // One fixed-label signal per arrival by a valid agent link, including a
  // move between the two links on this page. Re-renders never repeat it.
  const landed = useRef<string>();
  useEffect(() => {
    if (!origin) { landed.current = undefined; return; }
    if (landed.current === visit) return;
    landed.current = visit;
    trackEvent("agent_quote_link", { source_type: origin, action: "landing" });
  }, [origin, visit]);

  return (
    <SiteLayout>
      <SEOHead
        title={EMI_CALCULATOR_SEO.title}
        description={EMI_CALCULATOR_SEO.description}
        canonical={EMI_CALCULATOR_SEO.canonical}
        ogImage={EMI_CALCULATOR_SEO.image}
        jsonLd={createFAQSchema(emiFaqs)}
      />

      <section className="bg-hero-gradient pt-8 sm:pt-12 pb-14">
        <div className="container max-w-5xl space-y-6">
          <div className="text-center space-y-2">
            <p className="text-xs font-semibold uppercase tracking-widest inline-flex gap-2 items-center"><Calculator size={15}/> SanKash</p>
            <h1 className="font-heading font-bold text-3xl sm:text-5xl tracking-tight">Travel EMI Calculator</h1>
            <p className="text-muted-foreground text-sm">Start with a quote or a monthly budget. See the full cost as you go.</p>
          </div>
          {origin && <div role="note" className="mx-auto max-w-2xl rounded-2xl border bg-card p-4 text-sm space-y-1">
            <p className="font-heading font-bold text-foreground">Have a quote from your travel agent?</p>
            <p className="text-muted-foreground leading-relaxed">
              Enter the total from your quote to see the monthly cost, the fee and the total payable on the calculator's current terms, and compare tenures. If it works for you, use Request an EMI callback.
            </p>
            <p className="font-semibold text-foreground">Your agent handles the booking. Ask SanKash about EMI.</p>
          </div>}
          <div id="calculator" className="scroll-mt-24"><TravelCalculator key={(origin ?? "") + hash} hash={hash} origin={origin}/></div>
        </div>
      </section>

      <HolidayExamples />

      {/* CTA section */}
      <section className="py-8 md:py-14 bg-section-alt">
        <div className="container max-w-3xl">
          <div className="grid sm:grid-cols-2 gap-3 sm:gap-4">
            <div className="p-4 sm:p-6 rounded-2xl border bg-card space-y-3">
              <div className="w-9 h-9 rounded-lg bg-accent flex items-center justify-center">
                <Upload size={18} className="text-primary" />
              </div>
              <h3 className="font-heading font-bold text-foreground">For Travelers</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Upload your holiday quote and explore indicative EMI options, savings, and travel protection.
              </p>
              <Link to="/for-travelers#quote-upload-section">
                <Button size="sm" className="gap-1.5">
                  Upload My Quote <ArrowRight size={14} />
                </Button>
              </Link>
            </div>
            <div className="p-4 sm:p-6 rounded-2xl border bg-card space-y-3">
              <div className="w-9 h-9 rounded-lg bg-accent flex items-center justify-center">
                <Users size={18} className="text-primary" />
              </div>
              <h3 className="font-heading font-bold text-foreground">For Travel Agents</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Offer No Cost EMI at checkout. Sign up to start presenting financing options to your customers.
              </p>
              <Button asChild size="sm" className="gap-1.5">
                <a href={AGENT_SIGNUP_URL} target="_blank" rel="noopener noreferrer">
                  Agent Signup <ArrowRight size={14} />
                </a>
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* SEO Content / FAQ */}
      <section className="py-10 md:py-20">
        <div className="container max-w-3xl space-y-8">
          {emiFaqs.map((faq) => (
            <div key={faq.q}>
              <h2 className="text-2xl font-heading font-bold text-foreground">{faq.q}</h2>
              <p className="text-muted-foreground leading-relaxed mt-2">{faq.a}</p>
            </div>
          ))}
        </div>
      </section>
    </SiteLayout>
  );
};

export default EmiCalculator;
