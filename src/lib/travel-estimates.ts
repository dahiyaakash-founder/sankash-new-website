import { TENURES, calculateEmi, defaultEmiType, formatINR, type EmiType, type EmiResult } from "./emi-calculator";

export const MIN_TRIP = 50_000;
export const MAX_TRIP = 500_000;
export const validTrip = (v: number) => Number.isSafeInteger(v) && v >= MIN_TRIP && v <= MAX_TRIP;

export function estimate(amount: number, months: number, type: EmiType = defaultEmiType(months)) {
  return calculateEmi(amount, months, type);
}

// Invert the shared calculator including its rounding. Never use a rounded
// monthly display to squeeze a larger amount under someone's selected limit.
export function tripForBudget(limit: number, months: number, type: EmiType = defaultEmiType(months)): EmiResult | null {
  if (!Number.isSafeInteger(limit) || limit < 1 || !TENURES.some(t => t === months)) return null;
  let lo = MIN_TRIP, hi = MAX_TRIP;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const plan = estimate(mid, months, type);
    const financed = plan.emiType === "no_cost" ? plan.tripAmount : plan.totalPayable;
    if (financed <= limit * months) lo = mid + 1;
    else hi = mid - 1;
  }
  return validTrip(hi) ? estimate(hi, months, type) : null;
}

export const feeBasis = (r: EmiResult) => r.emiType === "no_cost" ? "paid separately" : "included in EMI";

export function estimateLines(r: EmiResult, label: string) {
  return [
    label + "  ·  " + formatINR(r.tripAmount),
    formatINR(r.monthlyEmi) + "/month × " + r.tenure + " months",
    "Processing fee " + formatINR(r.processingFee) + " (" + feeBasis(r) + ")",
    "Interest " + formatINR(r.totalInterest) + "  ·  Total " + formatINR(r.totalPayable),
  ];
}

export function difference(now: number, before: number, unit: string) {
  if (now === before) return "Same " + (unit === "in total" ? "total" : "monthly cost");
  return formatINR(Math.abs(now - before)) + (now > before ? " more " : " less ") + unit;
}

// Only share public calculator inputs. No staff or customer data, lead identifiers,
// agency notes, upload URLs or contact details in links.
export function readPlan(hash: string) {
  const parts = /^#plan=(\d{5,6})-(3|6|9|12|18|24)(?:-(\d{5,6}))?(-s)?$/.exec(hash);
  if (!parts || !validTrip(+parts[1])) return null;
  if (parts[3] && (!validTrip(+parts[3]) || +parts[3] <= +parts[1])) return null;
  return { amount: +parts[1], months: +parts[2], upgrade: parts[3] || "", type: parts[4] ? "standard" as const : defaultEmiType(+parts[2]) };
}

export function planHash(plan: EmiResult, upgrade?: EmiResult | null) {
  return "#plan=" + [plan.tripAmount, plan.tenure, ...(upgrade ? [upgrade.tripAmount] : []),
    ...(plan.emiType==="standard" && plan.tenure<=6 ? ["s"] : [])].join("-");
}
