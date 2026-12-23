import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Calculator, Copy, Search, Upload } from "lucide-react";
import SiteLayout from "@/components/SiteLayout";
import SEOHead, { createBreadcrumbSchema } from "@/components/SEOHead";
import BudgetPicker from "@/components/holidays/BudgetPicker";
import Crumbs from "@/components/holidays/Crumbs";
import { Choice, Money } from "@/components/journey/Controls";
import { places } from "@/components/journey/places";
import { useHolidayPlan } from "@/hooks/use-holiday-plan";
import { formatINR } from "@/lib/emi-calculator";
import { feeBasis, planHash } from "@/lib/travel-estimates";
import { budgetAnswer, holidayPath, holidaySeo, longerTermFor, planLine, tripBrief, typeLabel, type Match } from "@/lib/holiday-discovery";
import { trackHolidayExampleSelect, trackHolidayHelpIntent } from "@/lib/analytics";
import { ENQUIRY_PATH, callbackState, travelMonthFrom } from "@/lib/emi-callback";

const seo = holidaySeo()!;
const groups = ["1", "2", "3", "4", "5", "6+"];

function Card({ m, selected, pick }: { m: Match; selected: boolean; pick: () => void }) {
  const { place, plan } = m;
  return <article className="sk-hcard" data-selected={selected} aria-label={place.name + " example"}>
    <div className="sk-hphoto">
      <img src={place.image} alt={place.caption + ", " + place.name} width="506" height="506" />
      <div><strong>{place.name}</strong><span>{place.caption}</span></div>
    </div>
    <div className="sk-hbody">
      <p><span className="sk-illus">Illustrative whole-trip budget</span></p>
      <p className="sk-month">{formatINR(plan.monthlyEmi)}<small> / month × {plan.tenure} months</small></p>
      <dl className="sk-facts">
        <div><dt>Example trip amount</dt><dd>{formatINR(plan.tripAmount)}</dd></div>
        <div><dt>Interest ({typeLabel(plan)})</dt><dd>{formatINR(plan.totalInterest)}</dd></div>
        <div><dt>Processing fee, {feeBasis(plan)}</dt><dd>{formatINR(plan.processingFee)}</dd></div>
        <div><dt>Total paid</dt><dd>{formatINR(plan.totalPayable)}</dd></div>
      </dl>
      <p className="text-xs text-muted-foreground">Not a price or package. Subject to eligibility and lender approval.</p>
    </div>
    <div className="sk-hactions">
      <Link className="sk-main" to={ENQUIRY_PATH} state={callbackState({ amount: plan.tripAmount, example: place.id })}
        aria-label={"Request an EMI callback for the " + place.name + " example"}
        onClick={() => trackHolidayHelpIntent({ action: "emi_callback", cta_location: "holidays_card" })}>
        Request an EMI callback <ArrowRight size={15} aria-hidden="true" />
      </Link>
      <button type="button" aria-pressed={selected} onClick={pick}>
        {selected ? "Planning with my agent, see note below" : "Plan with my agent"}
      </button>
      <p className="sk-more">
        <Link to={"/emi-calculator" + planHash(plan)} aria-label={"Adjust " + place.name + " in the calculator"}
          onClick={() => trackHolidayExampleSelect({ destination_type: place.id, action: "calculator", tenure: plan.tenure, cta_location: "holidays_card" })}>
          <Calculator size={14} aria-hidden="true" /> Calculator
        </Link>
        <Link to={holidayPath(place.id)} state={{ months: plan.tenure }} aria-label={place.name + " cost guide and agent checklist"}
          onClick={() => trackHolidayExampleSelect({ destination_type: place.id, action: "guide", tenure: plan.tenure, cta_location: "holidays_card" })}>
          Cost guide <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </p>
    </div>
  </article>;
}

// Origin, month and group size only shape the wording of a brief the visitor
// copies themselves. They never change a figure and are not stored or sent.
function Brief({ m }: { m: Match }) {
  const [origin, setOrigin] = useState(""), [month, setMonth] = useState(""), [group, setGroup] = useState("");
  // An edited note is tied to the term it was written for, so a term change never leaves old figures to copy.
  const [draft, setDraft] = useState<{ text: string; tenure: number }>();
  const edited = draft?.tenure === m.plan.tenure ? draft.text : undefined;
  const setEdited = (text?: string) => { setDraft(text === undefined ? undefined : { text, tenure: m.plan.tenure }); setStatus(""); };
  const [status, setStatus] = useState("");
  const [start] = useState(() => new Date());
  const months = [...Array.from({ length: 12 }, (_, i) => new Date(start.getFullYear(), start.getMonth() + i, 1)
    .toLocaleDateString("en-IN", { month: "short", year: "numeric" })), "Flexible"];
  const suggested = tripBrief(m, { origin, month, group });
  const text = edited ?? suggested;
  return <section className="rounded-3xl border bg-card p-4 sm:p-6 space-y-4" aria-labelledby="brief-title" data-clarity-mask="true">
    <div>
      <h2 id="brief-title" className="font-heading font-bold text-xl sm:text-2xl text-foreground">Take the {m.place.name} example to your own travel agent</h2>
      <p className="text-sm text-muted-foreground mt-1">Your agent prices and books your trip. This note stays on this device until you copy it yourself. The details below only change its wording, never the illustration.</p>
    </div>
    <div className="grid sm:grid-cols-2 gap-4">
      <label className="text-xs font-semibold space-y-1.5 block">Travelling from <span className="font-normal text-muted-foreground">(optional)</span>
        <input className="block w-full h-11 rounded-xl border px-3 text-sm font-normal bg-background" value={origin} maxLength={40}
          autoComplete="off" placeholder="Your city" onChange={e => { setOrigin(e.target.value); setEdited(undefined); }} />
      </label>
      <fieldset className="space-y-1.5"><legend className="text-xs font-semibold">Travellers <span className="font-normal text-muted-foreground">(optional)</span></legend>
        <div className="flex flex-wrap gap-1.5">{groups.map(g => <Choice key={g} selected={group === g}
          onSelect={() => { setGroup(group === g ? "" : g); setEdited(undefined); }}>{g}</Choice>)}</div>
      </fieldset>
      <fieldset className="space-y-1.5 sm:col-span-2"><legend className="text-xs font-semibold">Travel month <span className="font-normal text-muted-foreground">(optional)</span></legend>
        <div className="flex flex-wrap gap-1.5">{months.map(v => <Choice key={v} selected={month === v}
          onSelect={() => { setMonth(month === v ? "" : v); setEdited(undefined); }}>{v}</Choice>)}</div>
      </fieldset>
    </div>
    <label className="text-xs font-semibold space-y-1.5 block">Your note, edit anything
      <textarea className="block w-full rounded-xl border p-3 text-sm font-normal leading-relaxed bg-background" rows={8} value={text}
        onChange={e => setEdited(e.target.value)} />
    </label>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className="sk-press inline-flex items-center gap-2 min-h-11 bg-primary-deep text-white rounded-full px-5 text-sm font-semibold"
        onClick={async () => {
          trackHolidayHelpIntent({ action: "agent_brief_copy", cta_location: "holidays_brief" });
          try { await navigator.clipboard.writeText(text); setStatus("Copied. Paste it to your own agent."); }
          catch { setStatus("Select the note text to copy it."); }
        }}><Copy size={15} /> Copy my note</button>
      {edited !== undefined && <button type="button" className="text-sm underline min-h-11" onClick={() => setEdited(undefined)}>Reset to suggested wording</button>}
      <span role="status" className="text-xs text-primary-deep">{status}</span>
    </div>
    <div className="sk-linkrow">
      <span>Want SanKash to call about EMI? Your agent still prices and books the trip.</span>
      <Link to={ENQUIRY_PATH} state={callbackState({ amount: m.plan.tripAmount, example: m.place.id, travelMonth: travelMonthFrom(month), ownAgent: true })}
        onClick={() => trackHolidayHelpIntent({ action: "emi_callback", cta_location: "holidays_brief" })}>Request an EMI callback <ArrowRight size={14} /></Link>
    </div>
  </section>;
}

export default function Holidays() {
  const { raw, months, budget, update } = useHolidayPlan();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState("");
  const brief = useRef<HTMLDivElement>(null);
  const a = useMemo(() => budgetAnswer(budget, months), [budget, months]);
  const term = query.trim().toLowerCase();
  const named = (name: string) => !term || name.toLowerCase().includes(term);
  const shown = a.matches.filter(m => named(m.place.name));
  const beyond = a.others.filter(m => named(m.place.name));
  // Only an example that fits and is on screen can carry a trip brief.
  const selected = shown.find(m => m.place.id === picked);
  const [dropped, setDropped] = useState("");
  useEffect(() => {
    if (!picked || selected) return;
    setDropped(places.find(p => p.id === picked)?.name ?? "");
    setPicked("");
  }, [picked, selected]);
  const unknown = !!term && !places.some(p => named(p.name));
  // Suggestions are worked out for the example the visitor is looking at.
  const target = beyond[0];
  const longer = target ? longerTermFor(budget, months, target.place.cost) : null;
  function pick(id: string, tenure: number) {
    setPicked(id);
    setDropped("");
    trackHolidayExampleSelect({ destination_type: id, action: "brief", tenure, cta_location: "holidays_card" });
    requestAnimationFrame(() => brief.current?.scrollIntoView?.({ block: "start" }));
  }
  return <SiteLayout>
    <SEOHead title={seo.title} description={seo.description} canonical={seo.canonical} ogImage={seo.image}
      jsonLd={createBreadcrumbSchema(seo.breadcrumbs)} />
    <section className="sk-journey bg-hero-gradient pt-5 sm:pt-8 pb-8 sm:pb-12">
      <div className="container max-w-5xl space-y-5">
        <Crumbs seo={seo} />
        <div className="space-y-2 max-w-2xl">
          <h1 className="font-heading font-bold tracking-tight text-[1.75rem] sm:text-4xl md:text-5xl leading-[1.1] text-foreground">Holidays that fit your monthly budget</h1>
          <p className="text-sm sm:text-base text-muted-foreground">Set a monthly budget for the whole trip and a tenure. We match six illustrative trip budgets against it, cheapest first, with interest, fee and total shown.</p>
        </div>
        <div className="grid md:grid-cols-[1.1fr_1fr] gap-4 items-start">
          <div className="rounded-3xl border bg-card p-4 sm:p-5"><BudgetPicker raw={raw} months={months} update={update} source="holidays" /></div>
          <div className="sk-answer" aria-live="polite" aria-atomic="true">
            {a.max ? <>
              <p className="sk-answer-label">Example trip amount, up to</p>
              <Money amount={a.max.tripAmount} />
              <p>{planLine(a.max)} · {typeLabel(a.max)}</p>
              <p>Interest {formatINR(a.max.totalInterest)} · Processing fee {formatINR(a.max.processingFee)}, {feeBasis(a.max)} · Total paid {formatINR(a.max.totalPayable)}</p>
              <p><b>{a.matches.length} of {places.length}</b> sample destinations fit{a.capped ? " · ₹5,00,000 is the most these illustrations cover" : ""}</p>
            </> : a.valid ? <>
              <p className="sk-answer-label">Below the smallest example</p>
              <p>At {months} months, {formatINR(budget)} a month is under the ₹50,000 minimum trip these illustrations cover.</p>
            </> : <p>Enter a monthly budget to see what it could cover.</p>}
            <small>Illustration only, not a price or offer. Subject to eligibility and lender approval.</small>
          </div>
        </div>
      </div>
    </section>

    <section className="sk-journey pt-6 sm:pt-8 pb-8 sm:pb-12">
      <div className="container max-w-5xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="font-heading font-bold text-xl sm:text-2xl text-foreground" aria-live="polite">
            {a.valid ? shown.length + (shown.length === 1 ? " example fits " : " examples fit ") + formatINR(budget) + " a month over " + months + " months" : "Enter a monthly budget to match examples"}
          </h2>
          <label className="flex items-center gap-2 h-11 rounded-full border px-4 bg-card text-sm w-full sm:w-64">
            <Search size={16} className="text-muted-foreground shrink-0" /><span className="sr-only">Search destination name</span>
            <input className="w-full bg-transparent outline-none" type="search" value={query} maxLength={30} placeholder="Search destination name"
              onChange={e => setQuery(e.target.value)} />
          </label>
        </div>

        {shown.length > 0 && <div className="sk-hgrid">
          {shown.map(m => <Card key={m.place.id} m={m} selected={picked === m.place.id} pick={() => pick(m.place.id, m.plan.tenure)} />)}
        </div>}

        {a.valid && !shown.length && <div className="sk-delta space-y-2" role="status">
          {unknown ? <>
            <p><b>No example is called “{query.trim()}”.</b> We only have six illustrative examples: {places.map(p => p.name).join(", ")}.</p>
            <button type="button" className="underline font-semibold min-h-11" onClick={() => setQuery("")}>Clear the search</button>
          </> : <>
            <p><b>{term ? "That example does not fit" : "None of the six examples fit"} {formatINR(budget)} a month over {months} months.</b> Nothing has been changed for you. You could:</p>
            <div className="flex flex-wrap gap-2">
              {beyond[0] && <button type="button" className="sk-choice" onClick={() => update({ raw: String(beyond[0].needed) })}>
                Raise the budget to {formatINR(beyond[0].needed)} a month for {beyond[0].place.name}</button>}
              {longer && <button type="button" className="sk-choice" onClick={() => update({ months: longer })}>Keep {formatINR(budget)} and pay over {longer} months for {target.place.name}</button>}
              {term && <button type="button" className="sk-choice" onClick={() => setQuery("")}>Clear the search</button>}
            </div>
            <p className="text-xs text-muted-foreground">A longer tenure lowers the monthly amount but adds interest. Check the total before choosing.</p>
          </>}
          <p className="sk-linkrow"><span>Planning a different trip?</span>
            <Link to={ENQUIRY_PATH} onClick={() => trackHolidayHelpIntent({ action: "emi_callback", cta_location: "holidays_no_match" })}>
              Request an EMI callback for your own trip <ArrowRight size={14} aria-hidden="true" /></Link></p>
        </div>}

        {a.valid && beyond.length > 0 && <div className="space-y-3">
          <h2 className="font-heading font-bold text-lg text-foreground">Above this budget at {months} months</h2>
          <ul className="grid sm:grid-cols-2 gap-2">
            {beyond.map(o => <li key={o.place.id} className="flex items-center gap-3 rounded-2xl border bg-card p-3 text-sm">
              <img src={o.place.image} alt="" width="56" height="56" loading="lazy" className="w-14 h-14 rounded-xl object-cover shrink-0" />
              <div className="min-w-0 flex-1">
                <Link className="font-bold underline underline-offset-2" to={holidayPath(o.place.id)} state={{ months }}>{o.place.name} cost guide</Link>
                <p className="text-xs text-muted-foreground">{formatINR(o.place.cost)} example needs {formatINR(o.needed)} a month</p>
              </div>
              <button type="button" className="sk-choice shrink-0" aria-label={"Set budget to " + formatINR(o.needed) + " a month for " + o.place.name}
                onClick={() => update({ raw: String(o.needed) })}>Set {formatINR(o.needed)}</button>
            </li>)}
          </ul>
        </div>}

        <div ref={brief} className="scroll-mt-20">
          {selected ? <Brief key={selected.place.id} m={selected} />
            : dropped && <p role="status" className="sk-delta text-sm">Your {dropped} trip brief was removed because that example is no longer in your results. Pick an example above to start a new one.</p>}
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div className="rounded-2xl border bg-card p-4 sm:p-5 space-y-2">
            <h2 className="font-heading font-bold text-foreground flex items-center gap-2"><Upload size={17} className="text-primary" /> Already have a quote?</h2>
            <p className="text-sm text-muted-foreground">Bring a quote from any travel agent or website. Enter its total to see the monthly cost, or share it for a free review.</p>
            <Link className="inline-flex items-center gap-1 text-sm font-bold text-primary-deep underline underline-offset-4 min-h-11" to="/for-travelers#quote-upload-section"
              onClick={() => trackHolidayHelpIntent({ action: "quote_review", cta_location: "holidays_footer" })}>Review my holiday quote <ArrowRight size={14} /></Link>
          </div>
          <div className="rounded-2xl border bg-card p-4 sm:p-5 space-y-2">
            <h2 className="font-heading font-bold text-foreground flex items-center gap-2"><Calculator size={17} className="text-primary" /> Have your own number?</h2>
            <p className="text-sm text-muted-foreground">Use the travel EMI calculator for any trip amount from ₹50,000 to ₹5,00,000 and compare all six tenures.</p>
            <Link className="inline-flex items-center gap-1 text-sm font-bold text-primary-deep underline underline-offset-4 min-h-11" to="/emi-calculator"
              onClick={() => trackHolidayHelpIntent({ action: "calculator", cta_location: "holidays_footer" })}>Open the travel EMI calculator <ArrowRight size={14} /></Link>
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="font-heading font-bold text-lg text-foreground">How to read these examples</h2>
          <p className="text-sm text-muted-foreground leading-relaxed">Each trip amount is a sample whole-trip budget for everyone travelling, used to explore the maths. It is not a price, a package, a discount or a promise of availability, and it says nothing about what a trip includes or how long it lasts. 3 and 6 months are shown as No Cost EMI with a 2.5% processing fee paid separately. 9 to 24 months are shown as Standard EMI at 1.25% flat interest per month with the 2.5% fee included in the instalments. Instalments are rounded to the nearest rupee. Subject to eligibility and lender approval. Your travel agent sets the real price.</p>
        </div>
      </div>
    </section>
  </SiteLayout>;
}
