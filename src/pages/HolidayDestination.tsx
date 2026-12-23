import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowRight, Calculator, CheckCircle2, Upload } from "lucide-react";
import SiteLayout from "@/components/SiteLayout";
import SEOHead, { createBreadcrumbSchema } from "@/components/SEOHead";
import Crumbs from "@/components/holidays/Crumbs";
import "@/components/holidays/holidays.css";
import { TENURES, formatINR } from "@/lib/emi-calculator";
import { estimate, feeBasis, planHash } from "@/lib/travel-estimates";
import { DEFAULT_MONTHS, SHARED_ASSUMPTIONS, directAnswer, guideFor, holidayPath, holidaySeo, related, typeLabel, validMonths } from "@/lib/holiday-discovery";
import { trackHolidayExampleSelect, trackHolidayHelpIntent } from "@/lib/analytics";
import { ENQUIRY_PATH, callbackState } from "@/lib/emi-callback";
import NotFound from "./NotFound";

export default function HolidayDestination() {
  const { slug } = useParams();
  const guide = guideFor(slug), seo = holidaySeo(slug);
  // A term chosen on the budget results arrives in navigation state only.
  // Direct visits and the built page use the 12-month default.
  const chosen = Number(useLocation().state?.months);
  if (!guide || !seo) return <NotFound />;
  const { place } = guide;
  const months = validMonths(chosen) ? chosen : DEFAULT_MONTHS;
  const plan = estimate(place.cost, months);
  return <SiteLayout>
    <SEOHead title={seo.title} description={seo.description} canonical={seo.canonical} ogImage={seo.image}
      jsonLd={createBreadcrumbSchema(seo.breadcrumbs)} />
    <article className="sk-journey">
      <section className="bg-hero-gradient pt-5 sm:pt-8 pb-8 sm:pb-12">
        <div className="container max-w-5xl space-y-5">
          <Crumbs seo={seo} />
          <div className="grid md:grid-cols-[1.2fr_1fr] gap-6 items-center">
            <div className="space-y-3">
              <span className="sk-illus">Illustrative example</span>
              <h1 className="font-heading font-bold tracking-tight text-[1.75rem] sm:text-4xl md:text-[2.75rem] leading-[1.1] text-foreground">
                {place.name} holiday on EMI: what could it cost per month?
              </h1>
              <p className="text-[15px] sm:text-base leading-relaxed text-foreground/80">{directAnswer(place)}</p>
              <p className="text-sm text-muted-foreground">{guide.angle}</p>
            </div>
            <img src={place.image} alt={place.caption + ", " + place.name} width="506" height="506"
              className="w-full aspect-[1.5] md:aspect-square object-cover rounded-3xl shadow-card" />
          </div>
        </div>
      </section>

      <section className="py-8 sm:py-12">
        <div className="container max-w-5xl grid lg:grid-cols-[1.3fr_1fr] gap-8 items-start">
          <div className="space-y-4 min-w-0">
            <h2 className="font-heading font-bold text-xl sm:text-2xl text-foreground">Worked example: a {formatINR(place.cost)} {place.name} trip across every tenure</h2>
            <div className="overflow-x-auto rounded-2xl border bg-card">
              <table className="sk-table">
                <thead><tr><th scope="col">Tenure</th><th scope="col">Per month</th><th scope="col">Interest</th><th scope="col">Processing fee</th><th scope="col">Total paid</th></tr></thead>
                <tbody>{TENURES.map(t => {
                  const r = estimate(place.cost, t);
                  return <tr key={t} data-current={t === months}>
                    <td>{t} months<br /><small className="font-normal text-muted-foreground">{typeLabel(r)}</small></td>
                    <td>{formatINR(r.monthlyEmi)}</td><td>{formatINR(r.totalInterest)}</td>
                    <td>{formatINR(r.processingFee)}<br /><small className="font-normal text-muted-foreground">{feeBasis(r)}</small></td>
                    <td>{formatINR(r.totalPayable)}</td>
                  </tr>;
                })}</tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">{months} months is highlighted{months === DEFAULT_MONTHS ? "" : ", the term you chose"}. Illustration only for a sample {formatINR(place.cost)} whole-trip budget. Not a price, package or credit offer. Subject to eligibility and lender approval.</p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <Link to={ENQUIRY_PATH} state={callbackState({ amount: place.cost, example: place.id })} className="sk-go sm:inline-flex w-full sm:w-auto"
                onClick={() => trackHolidayHelpIntent({ action: "emi_callback", cta_location: "holiday_guide" })}>
                Request an EMI callback for this {place.name} example <ArrowRight size={18} aria-hidden="true" />
              </Link>
              <Link to={"/emi-calculator" + planHash(plan)} className="inline-flex items-center gap-1.5 min-h-11 text-sm font-bold text-primary-deep underline underline-offset-4"
                onClick={() => trackHolidayExampleSelect({ destination_type: place.id, action: "calculator", tenure: plan.tenure, cta_location: "holiday_guide" })}>
                <Calculator size={16} aria-hidden="true" /> Open this {place.name} example at {months} months in the EMI calculator
              </Link>
            </div>
            <p className="text-xs text-muted-foreground">The callback form opens with this illustrative amount filled in for you to change. Nothing is sent until you submit it, and your own travel agent still prices and books the trip.</p>
          </div>
          <div className="space-y-3 rounded-2xl border bg-card p-4 sm:p-5">
            <h2 className="font-heading font-bold text-lg text-foreground">What this example assumes</h2>
            <ul className="space-y-2 text-sm text-muted-foreground">
              {[guide.assumption, ...SHARED_ASSUMPTIONS].map(line => <li key={line} className="flex gap-2">
                <CheckCircle2 size={14} className="text-primary shrink-0 mt-1" /><span>{line}</span></li>)}
            </ul>
          </div>
        </div>
      </section>

      <section className="py-8 sm:py-12 bg-section-alt">
        <div className="container max-w-5xl space-y-5">
          <div className="max-w-2xl space-y-2">
            <h2 className="font-heading font-bold text-xl sm:text-2xl text-foreground">What changes the cost of a {place.name} trip: questions for your travel agent</h2>
            <p className="text-sm text-muted-foreground">Your agent's quote is the real price. These are the decisions worth settling before you compare it with a monthly budget.</p>
          </div>
          <ol className="grid sm:grid-cols-2 gap-3">
            {guide.decisions.map((d, i) => <li key={d.title} className="rounded-2xl border bg-card p-4 space-y-1">
              <h3 className="font-heading font-bold text-foreground text-[15px]">{i + 1}. {d.title}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{d.ask}</p>
            </li>)}
          </ol>
        </div>
      </section>

      <section className="py-8 sm:py-12">
        <div className="container max-w-5xl space-y-6">
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="rounded-2xl border bg-card p-4 sm:p-5 space-y-2">
              <h2 className="font-heading font-bold text-foreground flex items-center gap-2"><Upload size={17} className="text-primary" /> Got a {place.name} quote already?</h2>
              <p className="text-sm text-muted-foreground">Enter its total to see the monthly cost, or share the quote for a free review. Your agent still finalises the booking.</p>
              <Link className="inline-flex items-center gap-1 text-sm font-bold text-primary-deep underline underline-offset-4 min-h-11" to="/for-travelers#quote-upload-section"
                onClick={() => trackHolidayHelpIntent({ action: "quote_review", cta_location: "holiday_guide" })}>Review my {place.name} holiday quote <ArrowRight size={14} /></Link>
            </div>
            <div className="rounded-2xl border bg-card p-4 sm:p-5 space-y-2">
              <h2 className="font-heading font-bold text-foreground">Working from a monthly budget instead?</h2>
              <p className="text-sm text-muted-foreground">Set what you can pay each month and see which of the six examples fit, cheapest first.</p>
              <Link className="inline-flex items-center gap-1 text-sm font-bold text-primary-deep underline underline-offset-4 min-h-11" to="/holidays">See holidays by monthly budget <ArrowRight size={14} /></Link>
            </div>
          </div>
          <div className="space-y-3">
            <h2 className="font-heading font-bold text-lg text-foreground">Compare with other examples</h2>
            <ul className="grid sm:grid-cols-3 gap-3">
              {related(place.id).map(p => <li key={p.id}>
                <Link to={holidayPath(p.id)} state={{ months }} className="flex items-center gap-3 rounded-2xl border bg-card p-3 hover:shadow-card transition-shadow">
                  <img src={p.image} alt="" width="56" height="56" loading="lazy" className="w-14 h-14 rounded-xl object-cover shrink-0" />
                  <span className="text-sm"><b className="block text-foreground">{p.name} holiday on EMI</b>
                    <span className="text-muted-foreground">{formatINR(p.cost)} illustrative budget</span></span>
                </Link>
              </li>)}
            </ul>
          </div>
        </div>
      </section>
    </article>
  </SiteLayout>;
}
