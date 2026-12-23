// The first screen and the questions list of /for-travelers. The page and the
// built HTML for that address both render these, so the readable file and the
// running page show the same words.
import { ArrowRight, Calculator, CheckCircle2, Compass, HelpCircle, Star, Upload } from "lucide-react";
import "@/components/journey/controls.css";

export const travelerFaqs = [
  {
    q: "Do I need to book through SanKash?",
    a: "No. SanKash does not replace your travel agent. You continue booking through your agent as usual. SanKash reviews your holiday quote and helps you explore EMI options, travel insurance, and better structuring — so you're more informed before you commit.",
  },
  {
    q: "Is the holiday quote review free?",
    a: "Yes. Uploading your travel quote and getting an initial review is completely free. There's no obligation to proceed. If you want a detailed review with specific EMI options and insurance recommendations, you may need to share your contact details so our team can follow up.",
  },
  {
    q: "Will checking travel EMI affect my credit score?",
    a: "No. When you check EMI eligibility on SanKash, it's a soft enquiry — it does not appear on your credit report and has no impact on your credit score. A hard credit check only happens if you formally apply for financing with a lender.",
  },
  {
    q: "What types of trips and holidays does this work for?",
    a: "SanKash works with any holiday that has a quoted cost — domestic family holidays, international packages, honeymoon trips, group tours, pilgrimage travel, and more. Travel EMI can be available for full holiday packages as well as eligible partial bookings such as flights, hotels, or land packages. Final availability depends on booking type, customer profile, merchant setup, and lender approval.",
  },
  {
    q: "How does holiday EMI work on SanKash?",
    a: "Once you upload your holiday quote, SanKash shows you indicative monthly payment options across 3, 6, 9, 12, 18, and 24-month tenures from 15+ lending partners. No Cost EMI (zero interest, 2.5% processing fee) is available on 3 and 6-month plans. Standard EMI (1.25% flat per month, 2.5% processing fee) applies on 9–24 month tenures. Subject to customer eligibility and lender approval. You choose the tenure that works for you, and the lender disburses the full amount to your agent — so your booking is confirmed immediately. T&C apply.",
  },
  {
    q: "Can I use SanKash if I am not booking through a registered SanKash travel agent?",
    a: "Yes, in many cases you can. You may book through your own travel agent, make eligible direct travel bookings, or share the details of a non-registered agent with us. Where feasible, our team can evaluate and onboard the agent so your booking can be supported through SanKash.",
  },
  {
    q: "What is Build My Trip?",
    a: "Build My Trip helps you shape a holiday from scratch. Whether you have a destination in mind, are still exploring, or have saved lots of travel ideas across Instagram, YouTube, and other platforms — we'll help turn those into a structured trip plan with real pricing and EMI options. It's free to use and there's no obligation.",
  },
];

type Props = { onReview?: () => void; onEmi?: () => void; onBuild?: () => void };

export default function TravelerHero({ onReview, onEmi, onBuild }: Props) {
  return (
  <section className="bg-hero-gradient py-10 md:py-20">
    <div className="container">
      <div className="sk-reveal max-w-2xl mx-auto text-center space-y-4"
      >
        <div className="inline-flex items-center gap-2 border border-primary/20 rounded-full px-3.5 py-1">
          <Star size={12} className="text-brand-coral" />
          <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-[0.1em]">
            Used by 5 Million+ travelers
          </span>
        </div>

        <h1 className="text-[1.75rem] sm:text-4xl md:text-[2.75rem] font-heading font-bold tracking-tight leading-[1.15] text-foreground">
          Your smarter start to
          <br />
          <span className="text-gradient-brand">every holiday.</span>
        </h1>

        <p className="text-[15px] sm:text-base text-muted-foreground max-w-md mx-auto leading-relaxed">
          Review a quote. Check what it costs per month. Or shape a trip from scratch.
        </p>

        {/* Trust chips */}
        <div className="flex flex-wrap justify-center items-center gap-x-4 gap-y-1.5 pt-0.5 text-[11px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 size={12} className="text-brand-green" /> Free quote review
          </span>
          <span className="flex items-center gap-1.5">
            <CheckCircle2 size={12} className="text-brand-green" /> No credit impact
          </span>
          <span className="flex items-center gap-1.5">
            <CheckCircle2 size={12} className="text-brand-green" /> 15+ lending partners
          </span>
        </div>
      </div>

      {/* ── 3 Entry Path Cards ── */}
      <div className="sk-reveal grid sm:grid-cols-3 gap-3 max-w-3xl mx-auto mt-7 md:mt-10"
      >
        {/* Path 1: Review your quote */}
        <button
          onClick={onReview}
          className="group text-left p-4 rounded-xl border border-primary/15 bg-card hover:border-primary/35 hover:shadow-card transition-all"
        >
          <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center mb-2.5">
            <Upload size={16} className="text-primary" />
          </div>
          <h3 className="text-[13px] sm:text-[14px] font-heading font-bold text-foreground mb-0.5">
            Review your quote
          </h3>
          <p className="text-[12px] text-muted-foreground leading-relaxed">
            Upload a quote or itinerary for a free review with EMI options.
          </p>
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-primary mt-2.5 group-hover:gap-1.5 transition-all">
            Upload & review <ArrowRight size={12} />
          </span>
        </button>

        {/* Path 2: Check EMI */}
        <button
          onClick={onEmi}
          className="group text-left p-4 rounded-xl border border-brand-coral/15 bg-card hover:border-brand-coral/35 hover:shadow-card transition-all"
        >
          <div className="w-8 h-8 rounded-lg bg-brand-coral/10 flex items-center justify-center mb-2.5">
            <Calculator size={16} className="text-brand-coral" />
          </div>
          <h3 className="text-[13px] sm:text-[14px] font-heading font-bold text-foreground mb-0.5">
            Check your EMI
          </h3>
          <p className="text-[12px] text-muted-foreground leading-relaxed">
            See what your holiday costs per month — no commitment needed.
          </p>
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand-coral mt-2.5 group-hover:gap-1.5 transition-all">
            Check EMI <ArrowRight size={12} />
          </span>
        </button>

        {/* Path 3: Build my trip */}
        <button
          onClick={onBuild}
          className="group text-left p-4 rounded-xl border border-brand-green/15 bg-card hover:border-brand-green/35 hover:shadow-card transition-all"
        >
          <div className="w-8 h-8 rounded-lg bg-brand-green/10 flex items-center justify-center mb-2.5">
            <Compass size={16} className="text-brand-green" />
          </div>
          <h3 className="text-[13px] sm:text-[14px] font-heading font-bold text-foreground mb-0.5">
            Build my trip
          </h3>
          <p className="text-[12px] text-muted-foreground leading-relaxed">
            Shape a holiday from ideas, inspiration, or a destination.
          </p>
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-brand-green mt-2.5 group-hover:gap-1.5 transition-all">
            Start building <ArrowRight size={12} />
          </span>
        </button>
      </div>
    </div>
  </section>
  );
}

export function TravelerFaqList() {
  return (
    <>
    <h3 className="text-xl font-heading font-bold text-foreground mb-1">
      Holiday EMI and quote review FAQs
    </h3>
    {travelerFaqs.map((faq) => (
      <details
        key={faq.q}
        className="group bg-card rounded-xl border p-3 sm:p-3.5 cursor-pointer"
      >
        <summary className="flex items-center justify-between font-heading font-bold text-sm text-foreground list-none">
          {faq.q}
          <HelpCircle size={15} className="text-muted-foreground shrink-0 ml-2 group-open:text-primary transition-colors" />
        </summary>
        <p className="text-sm text-muted-foreground leading-relaxed mt-2.5 pr-6">
          {faq.a}
        </p>
      </details>
    ))}
    </>
  );
}
