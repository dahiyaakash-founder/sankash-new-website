import { fireEvent, render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TENURES, calculateEmi, defaultEmiType, formatINR } from "@/lib/emi-calculator";
import { estimate, feeBasis, tripForBudget } from "@/lib/travel-estimates";
import { places } from "@/components/journey/places";
import { budgetAnswer, budgetNeeded, directAnswer, guideFor, holidayRoutes, holidaySeo, longerTermFor, tripBrief } from "@/lib/holiday-discovery";
import { readQuoteTotal } from "@/lib/quote-estimate";
import type { ItineraryAnalysis } from "@/lib/itinerary-analysis-service";
import { AGENT_LOGIN_URL } from "@/lib/constants";
import { EMI_CALCULATOR_SEO, FOR_TRAVELERS_SEO, HOME_SEO } from "@/lib/site-seo";
import HomepageHero from "@/components/home/HomepageHero";
import SEOHead from "@/components/SEOHead";
import SiteNavbar from "@/components/SiteNavbar";
import QuoteEstimate from "@/components/journey/QuoteEstimate";
import Holidays from "@/pages/Holidays";
import HolidayDestination from "@/pages/HolidayDestination";

const { events } = vi.hoisted(() => ({ events: [] as [string, Record<string, unknown>][] }));
vi.mock("@/lib/analytics", async () => {
  const actual = await vi.importActual<typeof import("@/lib/analytics")>("@/lib/analytics");
  const spy = (name: string) => (params: Record<string, unknown> = {}) => { events.push([name, params]); };
  return {
    ...actual,
    trackEvent: (name: string, params: Record<string, unknown> = {}) => { events.push([name, params]); },
    trackHolidayBudgetSearch: spy("holiday_budget_search"),
    trackHolidayExampleSelect: spy("holiday_example_select"),
    trackHolidayEstimate: spy("holiday_manual_estimate"),
    trackHolidayHelpIntent: spy("holiday_help_intent"),
  };
});

beforeEach(() => { events.length = 0; sessionStorage.clear(); });
const budgetBox = () => screen.getByRole("textbox", { name: /Monthly budget/ });
const analysis = (over: Partial<ItineraryAnalysis>) => ({ currency: "INR", parsing_confidence: "high", total_price: null, price_per_person: null, decision_flags_json: {}, ...over }) as ItineraryAnalysis;

describe("Budget matching uses the shared calculator", () => {
  it("matches every sample at its exact rupee boundary for all six tenures, never a rupee early", () => {
    for (const months of TENURES) for (const place of places) {
      const needed = budgetNeeded(place.cost, months);
      const plan = estimate(place.cost, months);
      expect(plan).toEqual(calculateEmi(place.cost, months, defaultEmiType(months)));
      expect(budgetAnswer(needed, months).matches.map(m => m.place.id)).toContain(place.id);
      expect(budgetAnswer(needed - 1, months).matches.map(m => m.place.id)).not.toContain(place.id);
      expect(tripForBudget(needed, months)!.tripAmount).toBeGreaterThanOrEqual(place.cost);
      expect(plan.monthlyEmi).toBeLessThanOrEqual(needed);
    }
  });

  it("keeps the published terms: fee separate on No Cost EMI, included with interest on Standard EMI", () => {
    const six = budgetAnswer(10000, 6), twelve = budgetAnswer(10000, 12);
    expect(six.max).toMatchObject({ tripAmount: 60000, monthlyEmi: 10000, totalInterest: 0, processingFee: 1500, totalPayable: 61500 });
    expect(feeBasis(six.max!)).toBe("paid separately");
    expect(six.matches.map(m => m.place.id)).toEqual(["goa"]);
    expect(twelve.max).toMatchObject({ tripAmount: 102128, monthlyEmi: 10000, totalInterest: 15319, processingFee: 2553, totalPayable: 120000 });
    expect(feeBasis(twelve.max!)).toBe("included in EMI");
    expect(twelve.matches.map(m => m.place.id)).toEqual(["goa", "kashmir", "thailand", "bali"]);
    expect(twelve.others.map(o => [o.place.id, o.needed])).toEqual([["dubai", 10575], ["maldives", 11750]]);
  });

  it("gives an honest empty answer with explicit adjustments and never changes the term itself", () => {
    const low = budgetAnswer(3000, 12);
    expect(low).toMatchObject({ valid: true, max: null, belowMinimum: true, longer: 24 });
    expect(low.matches).toEqual([]);
    expect(low.others[0]).toMatchObject({ needed: 5288 });
    expect(budgetAnswer(1000, 24).longer).toBeNull();
    expect(budgetAnswer(0, 12).valid).toBe(false);
    expect(budgetAnswer(10000, 7).valid).toBe(false);
    expect(budgetAnswer(170000, 24)).toMatchObject({ capped: true });
  });
});

describe("Home first screen", () => {
  it("answers the budget question instantly and keeps budget and tenure for /holidays", () => {
    const { unmount } = render(<MemoryRouter><HomepageHero /></MemoryRouter>);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Where can I go on my monthly budget?");
    expect(budgetBox()).toHaveValue("10000");
    expect(screen.getAllByLabelText("12 months")[0]).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("4 of 6")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /See 4 matching examples/ })).toHaveAttribute("href", "/holidays");
    expect(events).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "₹15,000" }));
    fireEvent.click(screen.getByLabelText("6 months"));
    expect(screen.getByText("3 of 6")).toBeInTheDocument();
    expect(screen.getByText(/No Cost EMI · fee paid separately/)).toHaveTextContent("₹15,000/month × 6 months · No Cost EMI · fee paid separately");
    unmount();
    render(<MemoryRouter><Holidays /></MemoryRouter>);
    expect(budgetBox()).toHaveValue("15000");
    expect(screen.getByLabelText("6 months")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("article")).toHaveLength(3);
  });

  it("keeps quote, calculator and agent links visible and the ticket on its own six-month example", () => {
    render(<MemoryRouter><SiteNavbar /><HomepageHero /></MemoryRouter>);
    expect(screen.getByRole("link", { name: /Review my quote/ })).toHaveAttribute("href", "/for-travelers#quote-upload-section");
    expect(screen.getByRole("link", { name: /^EMI calculator/ })).toHaveAttribute("href", "/emi-calculator");
    expect(screen.getByRole("link", { name: /Explore agent tools/ })).toHaveAttribute("href", "/for-travel-agents");
    const logins = screen.getAllByRole("link", { name: /Agent Login|Log in/ });
    expect(logins.length).toBeGreaterThanOrEqual(3);
    for (const link of logins) expect(link).toHaveAttribute("href", AGENT_LOGIN_URL);
    const ticket = screen.getByRole("region", { name: "Holiday examples" });
    expect(ticket).toHaveTextContent("6-month example");
    expect(screen.getByText("Separate examples, always 6 months")).toBeInTheDocument();
    expect(ticket).toHaveTextContent("fixed at 6 months");
    fireEvent.click(screen.getByLabelText("24 months"));
    expect(ticket).toHaveTextContent("₹1,20,000 sample trip · 6 months");
    expect(within(ticket).getByLabelText(/EMI example/)).toHaveAttribute("href", "/emi-calculator#plan=120000-6");
  });

  it("measures a visitor's own budget change without the amount", () => {
    render(<MemoryRouter><HomepageHero /></MemoryRouter>);
    fireEvent.change(budgetBox(), { target: { value: "₹12,345" } });
    expect(events).toEqual([]);
    fireEvent.blur(budgetBox());
    expect(events).toEqual([["holiday_budget_search", { source_type: "homepage", tenure: 12, match_count: 6 }]]);
    expect(JSON.stringify(events)).not.toContain("12345");
  });
});

describe("/holidays", () => {
  it("shows cheapest-first matches with the full cost and matching calculator links", () => {
    render(<MemoryRouter><Holidays /></MemoryRouter>);
    const cards = screen.getAllByRole("article");
    expect(cards.map(c => within(c).getByText(/^(Goa|Kashmir|Thailand|Bali)$/).textContent)).toEqual(["Goa", "Kashmir", "Thailand", "Bali"]);
    const bali = cards[3];
    for (const text of ["Illustrative whole-trip budget", "₹9,400", "/ month × 12 months", "₹96,000", "₹14,400", "Processing fee, included in EMI", "₹2,400", "₹1,12,800", "Subject to eligibility and lender approval"]) {
      expect(bali).toHaveTextContent(text);
    }
    expect(within(bali).getByRole("link", { name: /Adjust Bali in the calculator/ })).toHaveAttribute("href", "/emi-calculator#plan=96000-12");
    expect(within(bali).getByRole("link", { name: /Bali cost guide/ })).toHaveAttribute("href", "/holidays/bali");
    expect(screen.getByText("₹1,08,000 example needs ₹10,575 a month")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Set budget to ₹10,575 a month for Dubai/ }));
    expect(screen.getAllByRole("article")).toHaveLength(5);
    fireEvent.change(budgetBox(), { target: { value: "10574" } });
    expect(screen.getAllByRole("article")).toHaveLength(4);
  });

  it("searches by destination name and explains an empty result without changing the term", () => {
    render(<MemoryRouter><Holidays /></MemoryRouter>);
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "kash" } });
    expect(screen.getAllByRole("article")).toHaveLength(1);
    fireEvent.change(search, { target: { value: "Paris" } });
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.getByText(/No example is called “Paris”/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear the search" }));
    fireEvent.change(budgetBox(), { target: { value: "3000" } });
    expect(screen.queryByRole("article")).toBeNull();
    expect(screen.getByText(/None of the six examples fit ₹3,000 a month over 12 months/)).toBeInTheDocument();
    expect(screen.getByLabelText("12 months")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Keep ₹3,000 and pay over 24 months for Goa" }));
    expect(screen.getByLabelText("24 months")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("builds a local, editable brief for the traveller's own agent without repricing or sending inputs", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<MemoryRouter><Holidays /></MemoryRouter>);
    fireEvent.click(within(screen.getAllByRole("article")[3]).getByRole("button", { name: "Plan with my agent" }));
    fireEvent.change(screen.getByRole("textbox", { name: /Travelling from/ }), { target: { value: "Pune" } });
    fireEvent.click(screen.getByRole("button", { name: "4" }));
    const note = screen.getByRole("textbox", { name: /Your note/ }) as HTMLTextAreaElement;
    expect(note.value).toContain("Destination: Bali");
    expect(note.value).toContain("Travelling from: Pune");
    expect(note.value).toContain("Travellers: 4");
    expect(note.value).toContain("₹9,400/month × 12 months (an illustrative ₹96,000 trip amount, not a quoted price)");
    expect(within(screen.getAllByRole("article")[3]).getByText("₹9,400")).toBeInTheDocument();
    fireEvent.change(note, { target: { value: "My own words" } });
    fireEvent.click(screen.getByRole("button", { name: /Copy my note/ }));
    expect(writeText).toHaveBeenCalledWith("My own words");
    expect(screen.getByRole("link", { name: "Request an EMI callback" })).toHaveAttribute("href", "/for-travelers#emi-enquiry");
    expect(events).toEqual([
      ["holiday_example_select", { destination_type: "bali", action: "brief", tenure: 12, cta_location: "holidays_card" }],
      ["holiday_help_intent", { action: "agent_brief_copy", cta_location: "holidays_brief" }],
    ]);
    expect(JSON.stringify(events)).not.toMatch(/Pune|My own words|9,?400|96,?000/);
    expect(tripBrief({ place: places[1], plan: estimate(96000, 12) }, {})).not.toMatch(/Travelling from|When:|Travellers:/);
  });
});

describe("/holidays selections and suggestions stay current", () => {
  const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search + l.hash}</output>; };
  const pages = (at = "/holidays") => render(<MemoryRouter initialEntries={[at]}><Where /><Routes>
    <Route path="/holidays" element={<Holidays />} /><Route path="/holidays/:slug" element={<HolidayDestination />} />
  </Routes></MemoryRouter>);
  const useExample = (name: string) => fireEvent.click(within(screen.getByRole("article", { name: name + " example" })).getByRole("button", { name: "Plan with my agent" }));

  it("only suggests a longer term that really affords the destination being looked at", () => {
    // ₹5,000 a month: Goa fits at 18 months, Maldives does not fit at 18 or 24.
    expect(budgetAnswer(5000, 12).longer).toBe(18);
    expect(longerTermFor(5000, 12, 54000)).toBe(18);
    expect(longerTermFor(5000, 12, 120000)).toBeNull();
    expect(budgetNeeded(120000, 18)).toBeGreaterThan(5000);
    for (const place of places) for (const months of TENURES) for (const budget of [3000, 5000, 8000, 12000]) {
      const longer = longerTermFor(budget, months, place.cost);
      if (longer) {
        expect(longer).toBeGreaterThan(months);
        expect(budgetAnswer(budget, longer).matches.some(m => m.place.id === place.id)).toBe(true);
      }
    }
    pages();
    fireEvent.change(budgetBox(), { target: { value: "5000" } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Maldives" } });
    expect(screen.getByText(/That example does not fit ₹5,000 a month over 12 months/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pay over/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Raise the budget to ₹11,750 a month for Maldives" })).toBeInTheDocument();
    expect(screen.getByLabelText("12 months")).toHaveAttribute("aria-pressed", "true");
    expect(budgetBox()).toHaveValue("5000");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Goa" } });
    fireEvent.click(screen.getByRole("button", { name: "Keep ₹5,000 and pay over 18 months for Goa" }));
    expect(screen.getByRole("article", { name: "Goa example" })).toBeInTheDocument();
  });

  it("drops a trip brief once budget, term or search no longer shows that example, and does not bring it back", () => {
    pages();
    useExample("Bali");
    expect(screen.getByRole("heading", { name: /Take the Bali example/ })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("6 months"));
    expect(screen.queryByRole("heading", { name: /Take the Bali example/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Copy my note/ })).toBeNull();
    expect(screen.queryByRole("link", { name: "Request an EMI callback" })).toBeNull();
    expect(screen.getByText(/Your Bali trip brief was removed/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("12 months"));
    expect(screen.queryByRole("heading", { name: /Take the Bali example/ })).toBeNull();
    useExample("Goa");
    expect(screen.queryByText(/trip brief was removed/)).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "bali" } });
    expect(screen.queryByRole("heading", { name: /Take the Goa example/ })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
    useExample("Goa");
    fireEvent.change(budgetBox(), { target: { value: "4000" } });
    expect(screen.queryByRole("button", { name: /Copy my note/ })).toBeNull();
  });

  it("never leaves figures from the old term in the note to copy", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    pages();
    useExample("Goa");
    const note = () => screen.getByRole("textbox", { name: /Your note/ }) as HTMLTextAreaElement;
    fireEvent.change(screen.getByRole("textbox", { name: /Travelling from/ }), { target: { value: "Pune" } });
    fireEvent.change(note(), { target: { value: "Goa please, ₹5,288/month × 12 months" } });
    fireEvent.click(screen.getByLabelText("18 months"));
    expect(note().value).toContain("₹3,750/month × 18 months");
    expect(note().value).toContain("Travelling from: Pune");
    expect(note().value).not.toMatch(/5,288|12 months/);
    fireEvent.click(screen.getByRole("button", { name: /Copy my note/ }));
    expect(writeText.mock.calls[0][0]).toContain("× 18 months");
  });

  it("carries the chosen term into the guide and calculator, defaults direct visits to 12, and keeps the budget out of every address", () => {
    const { unmount } = pages();
    fireEvent.change(budgetBox(), { target: { value: "7777" } });
    fireEvent.click(screen.getByLabelText("18 months"));
    expect(within(screen.getByRole("article", { name: "Goa example" })).getByRole("link", { name: /Adjust Goa/ })).toHaveAttribute("href", "/emi-calculator#plan=54000-18");
    fireEvent.click(screen.getByRole("link", { name: /Goa cost guide and agent checklist/ }));
    expect(screen.getByTestId("where")).toHaveTextContent(/^\/holidays\/goa$/);
    expect(screen.getByRole("link", { name: /Open this Goa example at 18 months/ })).toHaveAttribute("href", "/emi-calculator#plan=54000-18");
    expect(screen.getByText(/18 months is highlighted, the term you chose/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: /Kashmir holiday on EMI/ }));
    expect(screen.getByRole("link", { name: /Open this Kashmir example at 18 months/ })).toHaveAttribute("href", "/emi-calculator#plan=72000-18");
    for (const link of document.querySelectorAll("a[href]")) expect(link.getAttribute("href")).not.toContain("7777");
    expect(screen.getByTestId("where").textContent).not.toMatch(/7777|\?|18/);
    unmount();
    pages("/holidays/goa");
    expect(screen.getByRole("link", { name: /Open this Goa example at 12 months/ })).toHaveAttribute("href", "/emi-calculator#plan=54000-12");
    expect(screen.getByText(/12 months is highlighted\./)).toBeInTheDocument();
  });
});

describe("Head tags for the public entry pages", () => {
  const html = readFileSync("index.html", "utf8");
  const decode = (v: string) => v.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  it("gives the home page one current title and description in the built file and the running page", () => {
    expect(decode(/<title>([^<]*)<\/title>/.exec(html)![1])).toBe(HOME_SEO.title);
    for (const key of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
      expect(decode(new RegExp("<meta " + key + ' content="([^"]*)"').exec(html)![1])).toBe(HOME_SEO.description);
    }
    for (const key of ['property="og:title"', 'name="twitter:title"']) {
      expect(decode(new RegExp("<meta " + key + ' content="([^"]*)"').exec(html)![1])).toBe(HOME_SEO.title);
    }
    expect(HOME_SEO.title + HOME_SEO.description).toMatch(/monthly budget/i);
    expect(HOME_SEO.title + HOME_SEO.description).toMatch(/agent/i);
    expect(HOME_SEO.description.length).toBeLessThanOrEqual(165);
    expect(html).not.toMatch(/financial infrastructure|Travel Lending, Insurance and Payments Platform/);
  });
  it("uses the existing Maldives image for home social tags and the runtime fallback", () => {
    expect(HOME_SEO.image).toBe("https://www.sankash.in/trips/maldives.webp");
    for (const key of ['property="og:image"', 'name="twitter:image"']) {
      expect(new RegExp("<meta " + key + ' content="([^"]*)"').exec(html)![1]).toBe(HOME_SEO.image);
    }
    render(<MemoryRouter><SEOHead title={HOME_SEO.title} description={HOME_SEO.description} /></MemoryRouter>);
    expect(document.querySelector('meta[property="og:image"]')).toHaveAttribute("content", HOME_SEO.image);
    expect(document.querySelector('meta[name="twitter:image"]')).toHaveAttribute("content", HOME_SEO.image);
  });
  it("describes editable traveller estimates without a lender-count promise", () => {
    expect(FOR_TRAVELERS_SEO.description).toMatch(/Edit your whole-trip group total, review processing fees and illustrative monthly amounts/);
    expect(FOR_TRAVELERS_SEO.description).toMatch(/choose whether to share your phone number/);
    expect(FOR_TRAVELERS_SEO.description).not.toMatch(/15\+ lenders/);
  });
  it("keeps the calculator and travellers pages on their own canonical, distinct from home and each other", () => {
    expect(EMI_CALCULATOR_SEO.canonical).toBe("https://www.sankash.in/emi-calculator");
    expect(FOR_TRAVELERS_SEO.canonical).toBe("https://www.sankash.in/for-travelers");
    const all = [HOME_SEO, EMI_CALCULATOR_SEO, FOR_TRAVELERS_SEO, ...holidayRoutes()];
    expect(new Set(all.map(s => s.title)).size).toBe(all.length);
    expect(new Set(all.map(s => s.description)).size).toBe(all.length);
  });
});

describe("Quote estimate", () => {
  it("only prefills a reliable rupee group total and never guesses", () => {
    expect(readQuoteTotal(analysis({ total_price: 185000 }))).toEqual({ ok: true, amount: 185000 });
    expect(readQuoteTotal(null)).toEqual({ ok: false, reason: "failed" });
    expect(readQuoteTotal(analysis({}))).toEqual({ ok: false, reason: "missing" });
    expect(readQuoteTotal(analysis({ price_per_person: 45000 }))).toEqual({ ok: false, reason: "per_person" });
    expect(readQuoteTotal(analysis({ total_price: 90000, decision_flags_json: { per_person_unclear: true } }))).toEqual({ ok: false, reason: "per_person" });
    expect(readQuoteTotal(analysis({ total_price: 2400, currency: "USD" }))).toEqual({ ok: false, reason: "foreign" });
    expect(readQuoteTotal(analysis({ total_price: 185000, decision_flags_json: { price_unclear: true } }))).toEqual({ ok: false, reason: "unclear" });
    expect(readQuoteTotal(analysis({ total_price: 185000.5 }))).toEqual({ ok: false, reason: "unclear" });
    expect(readQuoteTotal(analysis({ total_price: 185000, currency: "" }))).toEqual({ ok: false, reason: "unclear" });
    expect(readQuoteTotal(analysis({ total_price: 185000 }), true)).toEqual({ ok: false, reason: "partial" });
    expect(readQuoteTotal(analysis({ total_price: 42000 }))).toEqual({ ok: false, reason: "out_of_range" });
    expect(readQuoteTotal(analysis({ total_price: 500001 }))).toEqual({ ok: false, reason: "out_of_range" });
  });

  it("rejects low-confidence reads and per-person evidence that contradicts the total", () => {
    expect(readQuoteTotal(analysis({ total_price: 185000, parsing_confidence: "medium" }))).toEqual({ ok: true, amount: 185000 });
    expect(readQuoteTotal(analysis({ total_price: 185000, parsing_confidence: "low" }))).toEqual({ ok: false, reason: "unclear" });
    expect(readQuoteTotal(analysis({ total_price: 185000, parsing_confidence: "" }))).toEqual({ ok: false, reason: "unclear" });
    // The "total" equals the per-person price for a group, or is smaller than it.
    expect(readQuoteTotal(analysis({ total_price: 92500, price_per_person: 92500, traveller_count_total: 2 }))).toEqual({ ok: false, reason: "per_person" });
    expect(readQuoteTotal(analysis({ total_price: 92500, price_per_person: 92500 }))).toEqual({ ok: false, reason: "per_person" });
    expect(readQuoteTotal(analysis({ total_price: 92500, price_per_person: 185000, traveller_count_total: 2 }))).toEqual({ ok: false, reason: "per_person" });
    expect(readQuoteTotal(analysis({ total_price: 185000, price_per_person: 92500, traveller_count_total: 1 }))).toEqual({ ok: false, reason: "unclear" });
    // Consistent evidence is still accepted, and never multiplied.
    expect(readQuoteTotal(analysis({ total_price: 185000, price_per_person: 92500, traveller_count_total: 2 }))).toEqual({ ok: true, amount: 185000 });
    expect(readQuoteTotal(analysis({ total_price: 92500, price_per_person: 92500, traveller_count_total: 1 }))).toEqual({ ok: true, amount: 92500 });
  });

  it("clears a prefilled total when a re-read is no longer reliable, but keeps the traveller's own correction", () => {
    const show = (a: ItineraryAnalysis | null, partial = false) => <MemoryRouter><QuoteEstimate read={readQuoteTotal(a, partial)} /></MemoryRouter>;
    const { rerender } = render(show(analysis({ total_price: 185000 })));
    const total = screen.getByRole("textbox", { name: "Whole-trip total" });
    expect(total).toHaveValue("185000");
    for (const [bad, partial] of [[analysis({ total_price: 185000 }), true], [null, false], [analysis({ total_price: 185000, parsing_confidence: "low" }), false],
      [analysis({ total_price: 92500, price_per_person: 92500, traveller_count_total: 2 }), false]] as const) {
      rerender(show(bad, partial));
      expect(total).toHaveValue("");
      expect(screen.queryByText(/Read from your quote|Estimated monthly EMI/)).toBeNull();
      rerender(show(analysis({ total_price: 185000 })));
      expect(total).toHaveValue("185000");
    }
    fireEvent.change(total, { target: { value: "200000" } });
    rerender(show(null));
    expect(total).toHaveValue("200000");
    expect(screen.queryByText(/Your quote read/)).toBeNull();
    expect(screen.getByText(/couldn't read a total/)).toBeInTheDocument();
  });

  it("does not claim the figure stays on the device, because the calculator link carries it", () => {
    render(<MemoryRouter><QuoteEstimate /></MemoryRouter>);
    fireEvent.change(screen.getByRole("textbox", { name: "Whole-trip total" }), { target: { value: "185000" } });
    expect(screen.getByRole("region")).not.toHaveTextContent(/stays on (your|this) device/i);
    expect(screen.getByRole("region")).toHaveTextContent("Opening the calculator puts this amount and tenure in that page's link.");
  });

  it("works with no quote shared and shows no example in place of the traveller's amount", () => {
    render(<MemoryRouter><QuoteEstimate /></MemoryRouter>);
    const total = screen.getByRole("textbox", { name: "Whole-trip total" });
    expect(total).toHaveValue("");
    expect(screen.queryByText(/Estimated monthly EMI/)).toBeNull();
    fireEvent.change(total, { target: { value: "1,85,000" } });
    for (const text of ["₹18,115", "₹1,85,000 trip · 12 months", "₹27,750", "₹4,625", "₹2,17,375", "Fee included in EMI"]) {
      expect(screen.getByRole("region")).toHaveTextContent(text);
    }
    fireEvent.click(screen.getByLabelText("6 months"));
    expect(screen.getByRole("region")).toHaveTextContent("₹30,833");
    expect(screen.getByRole("region")).toHaveTextContent("Fee paid separately");
    expect(screen.getByRole("link", { name: /Compare all tenures/ })).toHaveAttribute("href", "/emi-calculator#plan=185000-6");
    expect(events).toEqual([["holiday_manual_estimate", { action: "manual", tenure: 6, cta_location: "traveler_quote_estimate" }]]);
    fireEvent.change(total, { target: { value: "49999" } });
    expect(screen.queryByText(/Estimated monthly EMI/)).toBeNull();
    expect(screen.getByText(/between ₹50,000 and ₹5,00,000/)).toBeInTheDocument();
  });

  it("prefills a reliable read, lets the traveller correct it and keeps the quote figure separate", () => {
    const read = readQuoteTotal(analysis({ total_price: 185000 }));
    const { rerender } = render(<MemoryRouter><QuoteEstimate read={read} /></MemoryRouter>);
    const total = screen.getByRole("textbox", { name: "Whole-trip total" });
    expect(total).toHaveValue("185000");
    expect(screen.getByText(/Read from your quote/)).toHaveTextContent("₹1,85,000");
    fireEvent.blur(total);
    expect(events).toEqual([]);
    fireEvent.change(total, { target: { value: "200000" } });
    fireEvent.blur(total);
    expect(screen.getByText(/Using your figure/)).toHaveTextContent("Your quote read ₹1,85,000 and is unchanged");
    expect(read).toEqual({ ok: true, amount: 185000 });
    expect(events).toEqual([["holiday_manual_estimate", { action: "correction", tenure: 12, cta_location: "traveler_quote_estimate" }]]);
    rerender(<MemoryRouter><QuoteEstimate read={readQuoteTotal(analysis({ total_price: 210000 }))} /></MemoryRouter>);
    expect(total).toHaveValue("200000");
    fireEvent.click(screen.getByRole("button", { name: "Use the quote figure" }));
    expect(total).toHaveValue("210000");
  });

  it("offers a plain manual fallback for per-person, foreign, partial and failed reads", () => {
    const cases: [ItineraryAnalysis | null, boolean, RegExp][] = [
      [analysis({ price_per_person: 45000 }), false, /per-person figure, so we haven't multiplied it/],
      [analysis({ total_price: 2400, currency: "USD" }), false, /isn't priced in rupees, so we haven't converted it/],
      [analysis({ total_price: 185000 }), true, /only read part of your quote/],
      [null, false, /couldn't read a total/],
    ];
    for (const [a, partial, message] of cases) {
      const { unmount } = render(<MemoryRouter><QuoteEstimate read={readQuoteTotal(a, partial)} /></MemoryRouter>);
      expect(screen.getByText(message)).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Whole-trip total" })).toHaveValue("");
      expect(screen.queryByText(/Estimated monthly EMI/)).toBeNull();
      unmount();
    }
  });
});

describe("Destination pages", () => {
  const html = (slug: string) => renderToStaticMarkup(<MemoryRouter initialEntries={["/holidays/" + slug]}>
    <Routes><Route path="/holidays/:slug" element={<HolidayDestination />} /></Routes></MemoryRouter>);

  it("gives each destination distinct, crawlable content built from the shared calculator", () => {
    const seen = new Set<string>(), checklists = new Set<string>();
    for (const place of places) {
      const page = html(place.id), guide = guideFor(place.id)!, plan = estimate(place.cost, 12);
      expect((page.match(/<h1/g) ?? [])).toHaveLength(1);
      expect(page).toContain(place.name + " holiday on EMI");
      expect(page).toContain(directAnswer(place).replace(/&/g, "&amp;"));
      expect(page).toContain('href="/emi-calculator#plan=' + place.cost + '-12"');
      expect(page).toContain('href="/for-travelers#quote-upload-section"');
      expect(page).toContain('href="/holidays"');
      expect(page).toContain('aria-label="Breadcrumb"');
      expect(page).toContain("Subject to eligibility and lender approval");
      for (const months of TENURES) expect(page).toContain(new Intl.NumberFormat("en-IN").format(estimate(place.cost, months).monthlyEmi));
      expect(directAnswer(place)).toContain(new Intl.NumberFormat("en-IN").format(plan.totalPayable));
      expect(guide.decisions).toHaveLength(5);
      for (const d of guide.decisions) { expect(page).toContain(d.title); checklists.add(d.ask); }
      expect((page.match(/href="\/holidays\/[a-z]+"/g) ?? [])).toHaveLength(3);
      expect(page).not.toMatch(/₹[\d,]+ (off|discount)|per night|nights|from ₹|guaranteed|pre-approved/i);
      seen.add(page);
    }
    expect(seen.size).toBe(6);
    expect(checklists.size).toBe(30);
  });

  it("has a unique title, description and self-canonical for every holiday route and a not-found state otherwise", () => {
    const routes = holidayRoutes();
    expect(routes.map(r => r.path)).toEqual(["/holidays", ...places.map(p => "/holidays/" + p.id)]);
    expect(new Set(routes.map(r => r.title)).size).toBe(7);
    expect(new Set(routes.map(r => r.description)).size).toBe(7);
    for (const r of routes) {
      expect(r.canonical).toBe("https://www.sankash.in" + r.path);
      expect(r.breadcrumbs.at(-1)!.url).toBe(r.canonical);
      expect(r.description.length).toBeLessThanOrEqual(200);
    }
    expect(holidaySeo("paris")).toBeNull();
    expect(html("paris")).not.toContain("holiday on EMI");
  });

  it("derives all six guide descriptions from the worked 12-month estimate", () => {
    for (const place of places) {
      const plan = estimate(place.cost, 12), description = holidaySeo(place.id)!.description;
      for (const value of [plan.tripAmount, plan.monthlyEmi, plan.totalPayable, plan.totalInterest, plan.processingFee]) {
        expect(description).toContain(formatINR(value));
      }
      expect(description).toContain("12 months");
      expect(description).toMatch(/processing fee/);
      expect(description).not.toMatch(/from ₹|availabilit/i);
    }
  });
});
