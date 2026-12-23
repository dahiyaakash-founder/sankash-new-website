// Holiday discovery by monthly budget. Everything here is derived from the
// shared calculator (estimate, tripForBudget) and the six sample budgets in
// places.ts. It never prices a destination, and never changes terms.
import { TENURES, formatINR, type EmiResult } from "./emi-calculator";
import { estimate, feeBasis, tripForBudget, MAX_TRIP, MIN_TRIP } from "./travel-estimates";
import { places } from "@/components/journey/places";

export type Place = (typeof places)[number];
export const DEFAULT_MONTHS = 12;
export const DEFAULT_BUDGET = 10000;
export const BUDGET_PRESETS = [5000, 10000, 15000, 25000] as const;
// Same ceiling the calculator's monthly-budget mode accepts.
export const MAX_MONTHLY_BUDGET = 170000;
export const SITE_URL = "https://www.sankash.in";

export const validBudget = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= MAX_MONTHLY_BUDGET;
export const validMonths = (m: number): m is (typeof TENURES)[number] => TENURES.some(t => t === m);
export const parseAmount = (raw: string) => /^\d{1,7}$/.test(raw) ? Number(raw) : 0;
export const cleanAmount = (raw: string) => raw.replace(/[₹,\s]/g, "").slice(0, 7);

// What is actually repaid in instalments: No Cost EMI charges the fee separately.
const financed = (r: EmiResult) => r.emiType === "no_cost" ? r.tripAmount : r.totalPayable;

/** Smallest whole-rupee monthly budget at which the shared calculator affords this trip amount. */
export function budgetNeeded(amount: number, months: number) {
  return Math.ceil(financed(estimate(amount, months)) / months);
}

/** The next longer tenure at which this budget really affords this trip amount, or null. Never applied for the visitor. */
export function longerTermFor(budget: number, months: number, cost: number) {
  if (!validBudget(budget) || !validMonths(months)) return null;
  return TENURES.find(t => t > months && budgetNeeded(cost, t) <= budget) ?? null;
}

export type Match = { place: Place; plan: EmiResult };
export type Shortfall = Match & { needed: number };

export function budgetAnswer(budget: number, months: number) {
  const ok = validBudget(budget) && validMonths(months);
  const max = ok ? tripForBudget(budget, months) : null;
  const byCost = [...places].sort((a, b) => a.cost - b.cost);
  const matches: Match[] = [], others: Shortfall[] = [];
  if (validMonths(months)) for (const place of byCost) {
    const plan = estimate(place.cost, months);
    if (max && place.cost <= max.tripAmount) matches.push({ place, plan });
    else others.push({ place, plan, needed: budgetNeeded(place.cost, months) });
  }
  // Explicit suggestions only. The caller offers these as buttons, never applies them.
  const longer = ok && !matches.length ? longerTermFor(budget, months, byCost[0].cost) : null;
  return { valid: ok, max, matches, others, longer, capped: max?.tripAmount === MAX_TRIP, belowMinimum: ok && !max };
}

export const planLine = (r: EmiResult) => formatINR(r.monthlyEmi) + "/month × " + r.tenure + " months";
export const typeLabel = (r: EmiResult) => r.emiType === "no_cost" ? "No Cost EMI" : "Standard EMI";
export const feeLine = (r: EmiResult) => formatINR(r.processingFee) + " · " + feeBasis(r);

export function tripBrief(m: Match, extra: { origin?: string; month?: string; group?: string }) {
  return [
    "Hi, I'm planning a holiday and would like your quote.",
    "Destination: " + m.place.name,
    extra.origin?.trim() && "Travelling from: " + extra.origin.trim(),
    extra.month && "When: " + extra.month,
    extra.group && "Travellers: " + extra.group,
    "My budget guide for the whole trip: about " + planLine(m.plan) + " (an illustrative " + formatINR(m.plan.tripAmount) + " trip amount, not a quoted price).",
    "Please share the full group total with inclusions and exclusions, and whether I can pay by EMI through SanKash.",
  ].filter(Boolean).join("\n");
}

// ── Destination guides ──
// Questions to ask, not facts about a package. Nothing here states a price,
// duration, inclusion or availability.
export type Guide = { slug: string; angle: string; assumption: string; decisions: { title: string; ask: string }[] };

const guides: Record<string, Omit<Guide, "slug">> = {
  maldives: {
    angle: "Most of a Maldives quote is decided by the resort, the room type and how you reach the island.",
    assumption: "The sample figure does not assume a particular resort, villa type, meal plan or transfer.",
    decisions: [
      { title: "Island transfer", ask: "Is the transfer by speedboat, domestic flight or seaplane, and is it in the total for every traveller, both ways?" },
      { title: "Meal plan", ask: "Is the price for breakfast only, half board, full board or all-inclusive, and what do drinks cost if they are not covered?" },
      { title: "Room type", ask: "Is this a beach or garden room, or an overwater villa, and what is the difference between the two for the same dates?" },
      { title: "Resort taxes and fees", ask: "Are all government taxes, service charges and any per-night environmental fee already inside the quoted total?" },
      { title: "Flights", ask: "Are flights to Malé included, and from which city? If not, what should I budget for them separately?" },
    ],
  },
  bali: {
    angle: "A Bali quote changes most with how many areas you stay in and how you move between them.",
    assumption: "The sample figure does not assume a particular area, villa or hotel category, or number of stops.",
    decisions: [
      { title: "Areas and hotel changes", ask: "How many areas does the plan cover, and how much time goes in transfers between them?" },
      { title: "Car and driver", ask: "Is a private car with driver included on every day, or only for listed tours and airport transfers?" },
      { title: "Entry tickets and activities", ask: "Which temple, park and activity tickets are inside the price, and which are paid on the spot?" },
      { title: "Visa and arrival charges", ask: "Are visa-on-arrival and any tourist levy included, or do I pay those myself when I land?" },
      { title: "Flights", ask: "Are flights included, is it a direct or connecting route, and is checked baggage part of the fare?" },
    ],
  },
  dubai: {
    angle: "A Dubai quote is shaped by the hotel location and by how many paid attractions are bundled in.",
    assumption: "The sample figure does not assume a particular hotel area, attraction list or travel season.",
    decisions: [
      { title: "Attraction tickets", ask: "Which attractions are included, are they dated entry tickets, and at what level or time slot?" },
      { title: "Hotel location", ask: "Which area is the hotel in, and how far is it from the places on the itinerary?" },
      { title: "Hotel fees paid locally", ask: "Is any per-night tourism fee or deposit collected at the hotel on top of this total?" },
      { title: "Visa", ask: "Is the UAE visa included for every traveller, and what happens to that cost if a visa is refused?" },
      { title: "Transfers", ask: "Are transfers private or shared, and do they cover every tour as well as the airport?" },
    ],
  },
  thailand: {
    angle: "A Thailand quote depends on which cities and islands you combine and how you travel between them.",
    assumption: "The sample figure does not assume a particular city or island combination or hotel category.",
    decisions: [
      { title: "Getting between stops", ask: "Are the internal flights, ferries or speedboats between each stop included in the total?" },
      { title: "Island tours", ask: "Are island tours shared or private, and are national park fees included or paid at the pier?" },
      { title: "Hotel location", ask: "How close is each hotel to the beach or the centre, and is that the category shown in the quote?" },
      { title: "Entry requirements", ask: "What are the current entry or visa requirements for my passport, and is any cost for them included?" },
      { title: "Meals", ask: "Beyond breakfast, which meals are included, and is there an Indian meal option if I need one?" },
    ],
  },
  kashmir: {
    angle: "A Kashmir quote moves with the season, the type of stay and the local transport at each stop.",
    assumption: "The sample figure does not assume a particular season, houseboat or hotel category, or route.",
    decisions: [
      { title: "Local sightseeing transport", ask: "At places such as Gulmarg, Pahalgam and Sonamarg, is local sightseeing transport included or hired separately on the day?" },
      { title: "Gondola, pony and shikara rides", ask: "Are gondola tickets, pony rides and the shikara ride inside the price, and are the tickets pre-booked?" },
      { title: "Houseboat or hotel", ask: "How much of the stay is on a houseboat and how much in hotels, and which category is each?" },
      { title: "Season and heating", ask: "For winter travel, is room heating included, and what happens to the plan if a road is closed by snow?" },
      { title: "Getting there", ask: "Are flights to Srinagar included, or is this a land-only price starting from the airport?" },
    ],
  },
  goa: {
    angle: "A Goa quote is mostly the stay: which stretch of coast, which dates, and what is bundled with the room.",
    assumption: "The sample figure does not assume a particular beach area, hotel category or travel dates.",
    decisions: [
      { title: "North or South Goa", ask: "Which area is the stay in, and how far is it from the beaches and places I want to visit?" },
      { title: "Peak dates", ask: "Does the price change for weekends, long weekends or the year-end period, and are there compulsory gala dinner charges?" },
      { title: "Airport and transfers", ask: "Which Goa airport does the plan use, and are airport transfers included both ways?" },
      { title: "Getting around", ask: "Is a car or sightseeing included, or should I budget separately for a rental or taxis?" },
      { title: "Meals", ask: "Is it breakfast only or more meals, and are any activities or water sports part of the total?" },
    ],
  },
};

export const guideFor = (slug?: string): (Guide & { place: Place }) | null => {
  const place = places.find(p => p.id === slug);
  return place && guides[place.id] ? { slug: place.id, place, ...guides[place.id] } : null;
};
export const holidayPath = (slug?: string) => slug ? "/holidays/" + slug : "/holidays";
export const related = (slug: string) => {
  const cost = places.find(p => p.id === slug)?.cost ?? 0;
  return places.filter(p => p.id !== slug).sort((a, b) => Math.abs(a.cost - cost) - Math.abs(b.cost - cost)).slice(0, 3);
};

/** A direct, illustrative answer built only from the shared calculator. */
export function directAnswer(place: Place) {
  const long = estimate(place.cost, DEFAULT_MONTHS), short = estimate(place.cost, 6);
  return "On an illustrative whole-trip budget of " + formatINR(place.cost) + ", a " + place.name + " holiday works out to " +
    formatINR(long.monthlyEmi) + " a month over " + long.tenure + " months on Standard EMI: " + formatINR(long.totalPayable) +
    " in total, including " + formatINR(long.totalInterest) + " interest and a " + formatINR(long.processingFee) + " processing fee. Over 6 months on No Cost EMI it is " +
    formatINR(short.monthlyEmi) + " a month with the " + formatINR(short.processingFee) + " fee paid separately. " +
    formatINR(place.cost) + " is a sample figure for exploring the maths, not a package price.";
}

export const SHARED_ASSUMPTIONS = [
  "The trip amount is a sample whole-trip budget for everyone travelling. It is not a price, a quote or a package.",
  "3 and 6 months are shown as No Cost EMI: zero interest, with a 2.5% processing fee paid separately.",
  "9, 12, 18 and 24 months are shown as Standard EMI: 1.25% flat interest per month, with the 2.5% processing fee included in the instalments.",
  "Instalments are rounded to the nearest rupee. Flat-rate illustration, not an APR or a credit offer.",
  "Subject to eligibility and lender approval. Your travel agent sets the actual price and inclusions.",
];

export type RouteSeo = {
  path: string; title: string; description: string; canonical: string; image: string;
  breadcrumbs: { name: string; url: string }[];
};

export function holidaySeo(slug?: string): RouteSeo | null {
  const hub = { name: "Holidays by monthly budget", url: SITE_URL + "/holidays" };
  const home = { name: "Home", url: SITE_URL + "/" };
  if (!slug) return {
    path: "/holidays",
    title: "Holidays by Monthly Budget — Where Can I Go on EMI? | SanKash",
    description: "Enter a monthly budget and tenure to see which of six illustrative holiday examples fit, with trip amount, interest, processing fee and total shown upfront.",
    canonical: hub.url, image: SITE_URL + "/trips/maldives.webp", breadcrumbs: [home, hub],
  };
  const g = guideFor(slug);
  if (!g) return null;
  const url = SITE_URL + holidayPath(g.slug);
  const plan = estimate(g.place.cost, DEFAULT_MONTHS);
  return {
    path: holidayPath(g.slug),
    title: g.place.name + " Holiday on EMI — Monthly Cost Example & Agent Checklist | SanKash",
    description: "Illustrative " + g.place.name + " whole-trip amount " + formatINR(plan.tripAmount) + ": " + formatINR(plan.monthlyEmi) +
      "/month × 12 months. " + formatINR(plan.totalPayable) + " total includes " + formatINR(plan.totalInterest) + " interest and " +
      formatINR(plan.processingFee) + " processing fee. Subject to approval.",
    canonical: url, image: SITE_URL + g.place.image, breadcrumbs: [home, hub, { name: g.place.name, url }],
  };
}

export const holidayRoutes = () => [holidaySeo()!, ...places.map(p => holidaySeo(p.id)!)];
export { MIN_TRIP, MAX_TRIP };
