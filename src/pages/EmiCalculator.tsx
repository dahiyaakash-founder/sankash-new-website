import TravelCalculator from "@/components/journey/TravelCalculator";
import SiteLayout from "@/components/SiteLayout";
import SEOHead, { createFAQSchema } from "@/components/SEOHead";
import { Button } from "@/components/ui/button";
import { Link, useLocation } from "react-router-dom";
import { Calculator, ArrowRight, Upload, Users } from "lucide-react";
import { AGENT_SIGNUP_URL } from "@/lib/constants";
import { trackEmiCalculatorView } from "@/lib/analytics";
import { useEffect, useRef } from "react";

const emiFaqs = [
  { q: "What is a travel EMI calculator?", a: "A travel EMI calculator helps you estimate the monthly instalment for a holiday or travel booking. Enter your trip cost, choose a tenure between 3 and 24 months, and see what your booking would cost per month — with or without interest." },
  { q: "How does No Cost EMI work for holidays?", a: "No Cost EMI means you pay exactly the trip cost divided across monthly instalments, with zero interest. A one-time processing fee of 2.5% applies. On SanKash, No Cost EMI is generally available for 3 and 6-month tenures. No Cost EMI is subject to customer eligibility, lender approval, and applicable partner criteria. T&C apply." },
  { q: "What is the difference between No Cost EMI and Standard EMI?", a: "No Cost EMI carries zero interest — you only pay a one-time processing fee. Standard EMI applies a flat interest rate of 1.25% per month on the loan amount, making it more suitable for longer tenures of 9 to 24 months. Both options include a 2.5% processing fee. Subject to eligibility and lender approval. T&C apply." },
  { q: "Why do travel agents use EMI during checkout?", a: "Travel agents offering No Cost EMI at checkout see 20% higher sales and 40% better booking conversion. EMI removes the upfront cost barrier, helping customers choose premium packages and complete bookings faster. Agents get paid in full by the lender, so there's no collection risk." },
  { q: "Can I use travel EMI for partial bookings like flights or hotels?", a: "Travel EMI can be available for full holiday packages as well as eligible partial bookings such as flights, hotels, or land packages. Final availability depends on booking type, customer profile, merchant setup, and lender approval." },
  { q: "Can I use SanKash if I am not booking through a registered SanKash travel agent?", a: "Yes, in many cases you can. You may book through your own travel agent, make eligible direct travel bookings, or share the details of a non-registered agent with us. Where feasible, our team can evaluate and onboard the agent so your booking can be supported through SanKash." },
];

const EmiCalculator = () => {
  const { hash } = useLocation();
  const hasTrackedView = useRef(false);
  useEffect(() => {
    if (!hasTrackedView.current) {
      trackEmiCalculatorView();
      hasTrackedView.current = true;
    }
  }, []);

  return (
    <SiteLayout>
      <SEOHead
        title="Travel EMI Calculator — Holiday and Tour Package EMI Calculator | SanKash"
        description="Estimate monthly EMI for holidays and tour packages across 3, 6, 9, 12, 18 and 24-month tenures with SanKash's travel EMI calculator."
        jsonLd={createFAQSchema(emiFaqs)}
      />

      <section className="bg-hero-gradient pt-8 sm:pt-12 pb-14">
        <div className="container max-w-5xl space-y-6">
          <div className="text-center space-y-2">
            <p className="text-xs font-semibold uppercase tracking-widest inline-flex gap-2 items-center"><Calculator size={15}/> SanKash</p>
            <h1 className="font-heading font-bold text-3xl sm:text-5xl tracking-tight">Travel EMI Calculator</h1>
            <p className="text-muted-foreground text-sm">Start with a quote or a monthly budget. See the full cost as you go.</p>
          </div>
          <TravelCalculator key={hash} hash={hash}/>
        </div>
      </section>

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
