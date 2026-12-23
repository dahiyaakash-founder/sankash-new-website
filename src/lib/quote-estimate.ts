// Decides whether a read quote total is safe to prefill into the local
// estimate: only an unambiguous whole-rupee group total from a confident read. Never multiplies a per-person price, converts a currency or
// substitutes an example amount.
import type { ItineraryAnalysis } from "./itinerary-analysis-service";
import { validTrip } from "./travel-estimates";

export type QuoteReadReason = "failed" | "partial" | "missing" | "per_person" | "foreign" | "unclear" | "out_of_range";
export type QuoteRead = { ok: true; amount: number } | { ok: false; reason: QuoteReadReason };

export function readQuoteTotal(a: ItineraryAnalysis | null | undefined, partial = false): QuoteRead {
  if (!a) return { ok: false, reason: "failed" };
  const total = a.total_price, flags = a.decision_flags_json ?? {};
  const priced = total != null || a.price_per_person != null;
  if (priced && a.currency && a.currency !== "INR") return { ok: false, reason: "foreign" };
  if (total == null) return { ok: false, reason: a.price_per_person != null ? "per_person" : "missing" };
  if (flags.per_person_unclear) return { ok: false, reason: "per_person" };
  // A per-person price that contradicts the total means the total may not be for the whole group.
  const each = a.price_per_person, group = a.traveller_count_total;
  if (each != null && (each > total || (each === total && group !== 1))) return { ok: false, reason: "per_person" };
  if (partial) return { ok: false, reason: "partial" };
  if (each != null && group === 1 && each !== total) return { ok: false, reason: "unclear" };
  if (a.parsing_confidence !== "high" && a.parsing_confidence !== "medium") return { ok: false, reason: "unclear" };
  if (flags.price_unclear || a.currency !== "INR" || typeof total !== "number" || !Number.isSafeInteger(total)) return { ok: false, reason: "unclear" };
  if (!validTrip(total)) return { ok: false, reason: "out_of_range" };
  return { ok: true, amount: total };
}

export const quoteReadNote: Record<QuoteReadReason, string> = {
  failed: "We couldn't read a total from your quote. Type the whole-trip total yourself to see the monthly cost.",
  partial: "We could only read part of your quote, so we haven't filled in a total. Type the whole-trip total yourself.",
  missing: "We didn't find a total price in your quote. Type the whole-trip total yourself.",
  per_person: "The price we found looks like a per-person figure, so we haven't multiplied it. Enter the total for your whole group.",
  foreign: "Your quote isn't priced in rupees, so we haven't converted it. Enter the rupee total your agent gives you.",
  unclear: "The total on your quote wasn't clear enough to use. Type the whole-trip total yourself.",
  out_of_range: "The total we read is outside the ₹50,000 to ₹5,00,000 range these illustrations cover. Enter an amount in that range to see an estimate.",
};
