import { useEffect, useId, useRef, useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { TENURES, formatINR } from "@/lib/emi-calculator";
import { estimate, feeBasis, planHash, validTrip } from "@/lib/travel-estimates";
import { DEFAULT_MONTHS, cleanAmount, parseAmount, typeLabel } from "@/lib/holiday-discovery";
import { quoteReadNote, type QuoteRead } from "@/lib/quote-estimate";
import { trackHolidayEstimate, trackHolidayHelpIntent } from "@/lib/analytics";
import { ENQUIRY_PATH, callbackState } from "@/lib/emi-callback";
import { Glide, Money } from "./Controls";
import "./calculator.css";
import "../holidays/holidays.css";

const terms = TENURES.map(t => [t, String(t)] as const);

// A what-if for a quote from any agent or website. The amount is not saved,
// not attached to a review request and never written back over what was read
// from the quote. It only leaves this component if the visitor opens the
// calculator link, which carries the amount and tenure in the page address.
// The uploader remounts this component (key) when a new review starts, so no
// figure, edit flag or measurement carries over to the next review.
// `captured` is true once this review already has the traveller's contact:
// the callback shortcut is then replaced by a note, so no second enquiry starts.
export default function QuoteEstimate({ read, captured }: { read?: QuoteRead; captured?: boolean }) {
  const id = useId();
  const routed = useInRouterContext();
  const [raw, setRaw] = useState("");
  const [months, setMonths] = useState<number>(DEFAULT_MONTHS);
  const typed = useRef(false);
  const quoted = read && "amount" in read ? read.amount : undefined;
  const sent = useRef("");
  // Follow the latest read unless the traveller has entered their own figure:
  // a reliable total is filled in, and an earlier prefill is cleared when a
  // re-read is partial, failed or no longer reliable.
  useEffect(() => {
    sent.current = "";
    if (!typed.current) setRaw(quoted !== undefined ? String(quoted) : "");
  }, [quoted]);
  const amount = parseAmount(raw), valid = validTrip(amount);
  const plan = valid ? estimate(amount, months) : null;
  const fromQuote = quoted !== undefined && amount === quoted;
  function measure(tenure = months) {
    if (!valid || fromQuote) return;
    const action = quoted !== undefined ? "correction" as const : "manual" as const;
    if (sent.current === action) return;
    sent.current = action;
    trackHolidayEstimate({ action, tenure, cta_location: "traveler_quote_estimate" });
  }
  return <section id="quote-estimate" className="sk-journey sk-calculator mt-4 scroll-mt-20" aria-labelledby={id + "-title"} data-clarity-mask="true">
    <div className="sk-settings">
      <div>
        <h3 id={id + "-title"} className="font-heading font-bold text-base text-foreground">What would your quote cost per month?</h3>
        <p className="text-xs text-muted-foreground mt-1">Works for a quote from any travel agent or website, with or without sharing it. Enter the total for the whole trip and everyone travelling. We don't save this figure or add it to a review request.</p>
      </div>
      {read && "reason" in read && <p role="status" className="sk-delta text-xs">{quoteReadNote[read.reason]}</p>}
      {quoted !== undefined && <p role="status" className="sk-delta text-xs">
        {fromQuote ? <>Read from your quote: <b>{formatINR(quoted)}</b>. Correct it below if that is not the full group total.</>
          : <>Using your figure. Your quote read <b>{formatINR(quoted)}</b> and is unchanged. <button type="button" className="underline font-semibold"
              onClick={() => { typed.current = false; setRaw(String(quoted)); }}>Use the quote figure</button></>}
      </p>}
      <div>
        <label htmlFor={id} className="sk-field">Whole-trip total
          <span><b aria-hidden="true">₹</b><input id={id} type="text" inputMode="numeric" autoComplete="off" value={raw}
            placeholder="Your quote total" aria-invalid={!!raw && !valid} aria-describedby={raw && !valid ? id + "-hint" : undefined}
            onChange={e => { const next = cleanAmount(e.target.value); typed.current = next !== ""; setRaw(next); }} onBlur={() => measure()} /></span>
        </label>
        {raw && !valid && <p id={id + "-hint"} role="status" className="text-xs mt-2 text-red-700">Enter a whole-trip total between ₹50,000 and ₹5,00,000.</p>}
      </div>
      <div>
        <p className="font-semibold text-xs mb-2">Pay over {months} months</p>
        <Glide options={terms} current={months} label="Tenure in months" select={t => { setMonths(t); measure(t); }} />
      </div>
    </div>
    <div className="sk-output" aria-live="polite">
      {plan ? <>
        <div className="sk-ticket">
          <div className="flex justify-between items-center gap-2"><span>Estimated monthly EMI</span><span className="sk-type">{typeLabel(plan)}</span></div>
          <div className="sk-price"><Money amount={plan.monthlyEmi} /></div>
          <p>{formatINR(plan.tripAmount)} trip · {plan.tenure} months</p>
          <dl>
            <div><dt>Processing fee</dt><dd>{formatINR(plan.processingFee)}</dd></div>
            <div><dt>Interest</dt><dd>{formatINR(plan.totalInterest)}</dd></div>
            <div><dt>Total paid</dt><dd>{formatINR(plan.totalPayable)}</dd></div>
          </dl>
          <p>Fee {feeBasis(plan)}. Instalments rounded to the nearest rupee.</p>
        </div>
        {routed && (captured
          ? <p role="status" className="sk-delta text-xs">We already have your contact details for this review, so there is no need to ask again.</p>
          : <Link to={ENQUIRY_PATH} state={callbackState({ amount: plan.tripAmount })} className="sk-go"
              onClick={() => trackHolidayHelpIntent({ action: "emi_callback", cta_location: "traveler_quote_estimate" })}>
              Request an EMI callback for {formatINR(plan.tripAmount)} <ArrowRight size={17} aria-hidden="true" /></Link>)}
        {routed && !captured && <p className="text-xs text-muted-foreground">Opens the callback form on this page with this amount filled in. No upload needed, and nothing is sent until you submit it.</p>}
        {routed && <Link to={"/emi-calculator" + planHash(plan)} className="text-sm font-semibold inline-flex items-center gap-1 min-h-11">
          Compare all tenures in the calculator <ArrowRight size={15} aria-hidden="true" /></Link>}
        {routed && <p className="text-xs text-muted-foreground">Opening the calculator puts this amount and tenure in that page's link.</p>}
      </> : <p className="sk-delta text-sm">{raw ? "Enter a valid total for an estimate." : "Type the total from your quote to see the monthly cost, interest, fee and total. We don't show an example in its place."}</p>}
      <p className="text-xs text-muted-foreground leading-relaxed">Illustration only. No Cost EMI for 3 or 6 months, Standard EMI at 1.25% flat monthly for longer tenures, 2.5% processing fee. Subject to eligibility and lender approval. Not an APR or credit offer.</p>
    </div>
  </section>;
}
