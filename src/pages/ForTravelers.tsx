import React from "react";
import { useLocation } from "react-router-dom";
import SiteLayout from "@/components/SiteLayout";
import SEOHead, { createFAQSchema } from "@/components/SEOHead";
import AssistantEntryPoint from "@/components/AssistantEntryPoint";
import { Button } from "@/components/ui/button";

import { motion } from "framer-motion";
import {
  ArrowRight,
  Upload,
  Search,
  Calculator,
  CheckCircle2,
  Shield,
  CreditCard,
  Banknote,
  BadgeCheck,
  UserCheck,
  Compass,
} from "lucide-react";
import TravelCalculator from "@/components/journey/TravelCalculator";
import { readCallback } from "@/lib/emi-callback";
import TravelerQuoteUploader from "@/components/travelers/TravelerQuoteUploader";
import TravelerEmiEnquiry from "@/components/travelers/TravelerEmiEnquiry";
import BuildMyTrip from "@/components/travelers/BuildMyTrip";
import { markTravelerIntentSignal } from "@/lib/traveler-intent-session";
import { trackTravelerPathClick } from "@/lib/analytics";
import { FOR_TRAVELERS_SEO } from "@/lib/site-seo";
import TravelerHero, { TravelerFaqList, travelerFaqs } from "@/components/travelers/TravelerHero";

const faqSchema = createFAQSchema(travelerFaqs);

const howItWorks = [
  { num: "01", icon: Upload, label: "Upload your holiday quote", desc: "Share a quote, itinerary, or screenshot from any travel agent." },
  { num: "02", icon: Search, label: "Review value and pricing", desc: "See if there's room for better structuring or savings on your trip." },
  { num: "03", icon: Calculator, label: "Check travel EMI options", desc: "Compare monthly payment plans across 3, 6, 9, 12, 18, and 24-month tenures." },
  { num: "04", icon: BadgeCheck, label: "Get finance-ready to book", desc: "Pre-qualify for holiday financing so you're prepared when you decide." },
];


const whyReasons = [
  {
    icon: Search,
    title: "Spot gaps in your quote before paying",
    desc: "Get a quick read on whether your travel quote could be structured differently — better pricing, better options, or both.",
  },
  {
    icon: Banknote,
    title: "Understand affordability upfront",
    desc: "Compare No Cost EMI and low-cost monthly payment plans so you know exactly what your holiday costs per month.",
  },
  {
    icon: Shield,
    title: "Match travel protection to your trip",
    desc: "Explore cancellation, medical, and baggage cover matched to your specific itinerary and destination.",
  },
  {
    icon: UserCheck,
    title: "Walk in finance-ready, not finance-surprised",
    desc: "Pre-qualify for trip financing before you sit down with your agent — no credit score impact, no obligation.",
  },
];


const ForTravelers = () => {
  const { hash, state, key: visit } = useLocation();
  const uploaderRef = React.useRef<HTMLDivElement>(null);
  const emiSectionRef = React.useRef<HTMLDivElement>(null);
  const buildTripRef = React.useRef<HTMLDivElement>(null);
  // What the enquiry form was last asked to show. Every arrival at the form,
  // including a repeat from the same page, replaces it from validated state;
  // a plain link with no state leaves the form empty.
  const [ask, setAsk] = React.useState(() => ({ id: 0, ...(hash === "#emi-enquiry" ? readCallback(state) : {}) }));
  const seenVisit = React.useRef(visit);
  React.useLayoutEffect(() => {
    if (seenVisit.current === visit) return;
    seenVisit.current = visit;
    if (hash === "#emi-enquiry") setAsk(a => ({ id: a.id + 1, ...readCallback(state) }));
  }, [visit, hash, state]);

  React.useLayoutEffect(() => {
    // The browser may look for a fragment before this lazy route has mounted.
    if (hash.startsWith("#pick=")) {
      document.getElementById("shortlist")?.scrollIntoView({ block: "start" });
    }
    if (["#quote-upload-section", "#emi-section", "#build-trip-section", "#emi-enquiry"].includes(hash)) {
      const section = document.getElementById(hash.slice(1));
      const mobileTarget = window.matchMedia("(max-width: 1023px)").matches
        ? section?.querySelector<HTMLElement>("[data-trip-action]") : null;
      (mobileTarget ?? section)?.scrollIntoView({block:"start"});
    }
  }, [hash, visit]);

  const goToAction = (ref: React.RefObject<HTMLElement>) => {
    const section = ref.current;
    const target = window.matchMedia("(max-width: 1023px)").matches
      ? section?.querySelector<HTMLElement>("[data-trip-action]") : null;
    (target ?? section)?.scrollIntoView({block: "start"});
  };

  const scrollToUploader = (ctaLocation = "traveler_page_final_cta") => {
    markTravelerIntentSignal("opened_upload_section");
    trackTravelerPathClick({ traveler_path: "review_quote", cta_location: ctaLocation });
    goToAction(uploaderRef);
  };

  const scrollToEmi = (ctaLocation = "traveler_page_final_cta") => {
    trackTravelerPathClick({ traveler_path: "check_emi", cta_location: ctaLocation });
    goToAction(emiSectionRef);
  };

  const scrollToBuildTrip = (ctaLocation = "traveler_page_final_cta") => {
    markTravelerIntentSignal("opened_build_trip_section");
    trackTravelerPathClick({ traveler_path: "build_trip", cta_location: ctaLocation });
    goToAction(buildTripRef);
  };

  React.useEffect(() => {
    const target = emiSectionRef.current;
    if (!target || typeof IntersectionObserver === "undefined") return;

    let hasMarked = false;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && !hasMarked) {
            hasMarked = true;
            markTravelerIntentSignal("viewed_emi_section");
          }
        }
      },
      { threshold: 0.35 }
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  return (
    <SiteLayout>
      <SEOHead
        title={FOR_TRAVELERS_SEO.title}
        description={FOR_TRAVELERS_SEO.description}
        canonical={FOR_TRAVELERS_SEO.canonical}
        ogImage={FOR_TRAVELERS_SEO.image}
        jsonLd={faqSchema}
      />

      {/* ── Hero ── */}
      <TravelerHero onReview={() => scrollToUploader("traveler_entry_card")} onEmi={() => scrollToEmi("traveler_entry_card")}
        onBuild={() => scrollToBuildTrip("traveler_entry_card")} />

      {/* ── Build My Trip ── */}
      <section className="scroll-mt-14 lg:scroll-mt-16 py-10 md:py-20 bg-section-alt" ref={buildTripRef} id="build-trip-section">
        <div className="container">
          <div className="grid lg:grid-cols-2 gap-8 lg:gap-12 items-start">
            <motion.div
              initial={{ opacity: 0, x: -16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
              className="space-y-4 lg:pt-4"
            >
              <p className="text-xs font-semibold text-brand-green uppercase tracking-widest">
                Build My Trip
              </p>
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-heading font-bold tracking-tight text-foreground">
                Shape a holiday from your ideas
              </h2>
              <p className="text-muted-foreground leading-relaxed">
                Have a destination in mind? Still deciding? Or saved dozens of travel ideas across Instagram, YouTube, and blogs? 
                Bring everything here — we'll help turn it into a trip you can plan, price, and finance.
              </p>
              <div className="space-y-2 pt-1">
                {[
                  "Works with destinations, ideas, or saved inspiration",
                  "Turn scattered links and screenshots into a real trip plan",
                  "See realistic and upgraded versions with EMI options",
                  "Free to use — no obligation, no booking required",
                ].map((point) => (
                  <div key={point} className="flex items-start gap-2.5">
                    <CheckCircle2 size={13} className="text-brand-green shrink-0 mt-0.5" />
                    <p className="text-sm text-muted-foreground">{point}</p>
                  </div>
                ))}
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, x: 16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.1 }}
            >
              <div className="scroll-mt-24" id="shortlist" data-trip-action><BuildMyTrip key={hash.startsWith("#pick=") ? hash : "trip"}/></div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* ── Quote Upload Section ── */}
      <section className="scroll-mt-14 lg:scroll-mt-16 py-10 md:py-20" ref={uploaderRef} id="quote-upload-section">
        <div className="container">
          <div className="grid lg:grid-cols-2 gap-8 lg:gap-12 items-start">
            <motion.div
              initial={{ opacity: 0, x: -16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
              className="space-y-4 lg:pt-4"
            >
              <p className="text-xs font-semibold text-primary uppercase tracking-widest">
                Review Your Quote
              </p>
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-heading font-bold tracking-tight text-foreground">
                Upload it. We'll tell you if it's a good deal.
              </h2>
              <p className="text-muted-foreground leading-relaxed">
                Share your itinerary, quote PDF, or even a screenshot. Our team reviews it for pricing, 
                inclusions, and protection gaps — and shows you what it could cost per month with EMI.
              </p>
              <div className="space-y-2 pt-1">
                {[
                  "Free review — no obligation to proceed",
                  "Works with any travel agent's quote",
                  "Get EMI options and insurance suggestions",
                  "Your agent still finalises the booking",
                ].map((point) => (
                  <div key={point} className="flex items-start gap-2.5">
                    <CheckCircle2 size={13} className="text-brand-green shrink-0 mt-0.5" />
                    <p className="text-sm text-muted-foreground">{point}</p>
                  </div>
                ))}
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, x: 16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.1 }}
            >
              <div className="scroll-mt-24" data-trip-action><TravelerQuoteUploader /></div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* ── EMI & Affordability ── */}
      <section id="emi-section" ref={emiSectionRef} className="scroll-mt-14 lg:scroll-mt-16 py-10 md:py-20 bg-section-alt">
        <div className="container">
          <div className="grid lg:grid-cols-2 gap-10 items-start">
            <motion.div
              initial={{ opacity: 0, x: -16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
              className="space-y-4"
            >
              <p className="text-xs font-semibold text-primary uppercase tracking-widest">
                Check Your EMI
              </p>
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-heading font-bold tracking-tight text-foreground">
                What does your holiday actually cost per month?
              </h2>
              <p className="text-muted-foreground leading-relaxed">
                Compare examples from ₹50,000 to ₹5 lakh. Explore No Cost EMI for 3 or 6 months.
                Standard EMI for longer tenures. Checking doesn't affect your credit score.
              </p>
              <p className="text-[11px] text-muted-foreground/70">
                No Cost EMI is subject to customer eligibility and lender approval. T&C apply.
              </p>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, x: 16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.1 }}
            >
              <div className="scroll-mt-24" data-trip-action>
              <TravelCalculator kind="traveler" onEnquire={value=>{
                setAsk(a => ({ id: a.id + 1, amount: value }));
                document.getElementById("emi-form")?.scrollIntoView({block:"start"});
              }}/>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* ── EMI Enquiry — no quote path ── */}
      <section id="emi-enquiry" className="scroll-mt-16 py-10 md:py-20">
        <div className="container">
          <div className="grid lg:grid-cols-2 gap-8 lg:gap-12 items-start">
            <motion.div
              initial={{ opacity: 0, x: -16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
              className="space-y-4 lg:pt-4"
            >
              <p className="text-xs font-semibold text-brand-coral uppercase tracking-widest">
                Don't have a quote yet?
              </p>
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-heading font-bold tracking-tight text-foreground">
                Just tell us where you want to go
              </h2>
              <p className="text-muted-foreground leading-relaxed">
                Share your destination and budget. We'll send you indicative monthly payment options 
                so you can plan your holiday with confidence — before speaking to any agent.
              </p>
              <div className="space-y-2 pt-1">
                {[
                  "No quote needed — just destination and budget",
                  "Get indicative EMI options in minutes",
                  "No credit score impact, no obligation",
                  "Our team follows up with personalised options",
                ].map((point) => (
                  <div key={point} className="flex items-start gap-2.5">
                    <CheckCircle2 size={13} className="text-brand-green shrink-0 mt-0.5" />
                    <p className="text-sm text-muted-foreground">{point}</p>
                  </div>
                ))}
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, x: 16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.1 }}
            >
              <div className="scroll-mt-24" id="emi-form" data-trip-action><TravelerEmiEnquiry requested={ask.amount} requestId={ask.id} example={ask} origin={ask.origin} /></div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* ── Why SanKash ── */}
      <section className="py-10 md:py-20">
        <div className="container">
          <div className="max-w-2xl mb-6 md:mb-10">
            <p className="text-xs font-semibold text-primary uppercase tracking-widest mb-2">
              Why Use SanKash
            </p>
            <h2 className="text-2xl sm:text-3xl md:text-4xl font-heading font-bold tracking-tight text-foreground">
              Make smarter holiday decisions
            </h2>
          </div>
          <div className="grid md:grid-cols-2 gap-4">
            {whyReasons.map((r, i) => (
              <motion.div
                key={r.title}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.08, duration: 0.4 }}
                className="p-4 sm:p-5 rounded-xl border bg-card hover:shadow-card transition-shadow"
              >
                <div className="w-9 h-9 rounded-lg bg-accent flex items-center justify-center mb-3">
                  <r.icon size={18} className="text-primary" />
                </div>
                <h3 className="font-heading font-bold text-foreground mb-1.5 text-sm">{r.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{r.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* ── How It Works ── */}
      <section className="py-10 md:py-20 bg-section-alt">
        <div className="container">
          <div className="max-w-2xl mx-auto text-center mb-7 md:mb-10">
            <p className="text-xs font-semibold text-primary uppercase tracking-widest mb-2">
              How It Works
            </p>
            <h2 className="text-2xl sm:text-3xl md:text-4xl font-heading font-bold tracking-tight text-foreground">
              Four steps to a better holiday deal
            </h2>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 max-w-4xl mx-auto">
            {howItWorks.map((s, i) => (
              <motion.div
                key={s.num}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1, duration: 0.4 }}
                className="text-center p-3 sm:p-4 rounded-xl"
              >
                <div className="w-9 h-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center mx-auto mb-3 font-heading font-bold text-xs">
                  {s.num}
                </div>
                <div className="w-9 h-9 rounded-lg bg-accent flex items-center justify-center mx-auto mb-2.5">
                  <s.icon size={18} className="text-primary" />
                </div>
                <h3 className="font-heading font-bold text-foreground mb-1 text-sm">{s.label}</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">{s.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Trust & FAQ ── */}
      <section className="py-10 md:py-20">
        <div className="container">
          <div className="grid lg:grid-cols-2 gap-8 md:gap-10">
            <motion.div
              initial={{ opacity: 0, x: -16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5 }}
              className="space-y-5"
            >
              <h2 className="text-3xl md:text-4xl font-heading font-bold tracking-tight text-foreground">
                Trusted by real travelers and travel partners
              </h2>
              <p className="text-muted-foreground leading-relaxed">
                10,000+ travel agent partners. 15+ lending institutions. Over 5 Million+ travelers have used SanKash for holiday financing and quote reviews.
              </p>
              <div className="space-y-3 pt-1">
                {[
                  "Works with real holiday quotes, not hypothetical scenarios",
                  "No obligation — the review helps you before you commit",
                  "EMI eligibility checks don't affect your credit score",
                  "Your agent finalises the booking — SanKash only facilitates",
                ].map((point) => (
                  <div key={point} className="flex items-start gap-2.5">
                    <CheckCircle2 size={14} className="text-brand-green shrink-0 mt-0.5" />
                    <p className="text-sm text-muted-foreground">{point}</p>
                  </div>
                ))}
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, x: 16 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.1 }}
              className="space-y-3"
            >
              <TravelerFaqList />
            </motion.div>
          </div>
        </div>
      </section>

      <AssistantEntryPoint prompts={[
        {
          label: "Ask about my quote",
          onClick: () => {
            trackTravelerPathClick({ traveler_path: "review_quote", cta_location: "traveler_assistant_chip" });
            document.getElementById("quote-upload-section")?.scrollIntoView({ behavior: "smooth", block: "center" });
          },
        },
        {
          label: "Check EMI options",
          href: "#emi-section",
          onClick: () => trackTravelerPathClick({ traveler_path: "check_emi", cta_location: "traveler_assistant_chip" }),
        },
        {
          label: "Build a trip",
          href: "#build-trip-section",
          onClick: () => trackTravelerPathClick({ traveler_path: "build_trip", cta_location: "traveler_assistant_chip" }),
        },
      ]} />

      {/* ── Final CTA ── */}
      <section className="py-10 md:py-20 bg-brand-deep relative overflow-hidden">
        <div
          className="absolute inset-0 opacity-[0.03]"
          style={{
            backgroundImage: "radial-gradient(circle at 1px 1px, white 1px, transparent 0)",
            backgroundSize: "32px 32px",
          }}
        />
        <div className="container relative max-w-3xl text-center space-y-5">
          <h2 className="text-2xl sm:text-3xl md:text-4xl font-heading font-bold text-primary-foreground tracking-tight">
            Don't just book. Book smarter.
          </h2>
          <p className="text-primary-foreground/50 text-lg leading-relaxed max-w-lg mx-auto">
            Review a quote, check EMI, or build a trip from scratch — know exactly what you're getting before you commit.
          </p>
          <div className="flex flex-col sm:flex-row justify-center gap-3 pt-1">
            <Button
              size="xl"
              className="gap-2 bg-primary-foreground text-foreground hover:bg-primary-foreground/90 w-full sm:w-auto"
              onClick={() => scrollToUploader("traveler_page_final_cta")}
            >
              Upload My Quote <ArrowRight size={18} />
            </Button>
            <Button variant="ghost-dark" size="xl" className="gap-2 w-full sm:w-auto" onClick={() => scrollToBuildTrip("traveler_page_final_cta")}>
              <Compass size={16} /> Build My Trip
            </Button>
          </div>
        </div>
      </section>

      {/* Disclaimer */}
      <section className="py-6 bg-background">
        <div className="container max-w-2xl text-center">
          <p className="text-[11px] text-muted-foreground">
            * EMI options and savings are indicative. Final offers depend on lender approval, trip details, and agent terms. No Cost EMI is subject to customer eligibility and lender approval. T&C apply. SanKash facilitates — your travel agent finalizes.
          </p>
        </div>
      </section>
    </SiteLayout>
  );
};

export default ForTravelers;
