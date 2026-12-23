import { places } from "@/components/journey/places";
import { validTrip } from "./travel-estimates";
import { isAgentOrigin, type AgentOrigin } from "./agent-quote";

export const ENQUIRY_PATH = "/for-travelers#emi-enquiry";

export const TRAVEL_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// "Mar 2027" from the agent brief becomes "March"; "Flexible" has no match.
export const travelMonthFrom = (label?: string) =>
  label ? TRAVEL_MONTHS.find(m => label.toLowerCase().startsWith(m.slice(0, 3).toLowerCase())) : undefined;

export type CallbackAsk = { amount?: number; destination?: string; travelMonth?: string; ownAgent?: boolean; origin?: AgentOrigin };

// What a "Request an EMI callback" link may carry in navigation state.
// Nothing here goes in an address, and nothing is typed text.
export function callbackState(ask: { amount?: number; example?: string; travelMonth?: string; ownAgent?: boolean; origin?: AgentOrigin | null }) {
  return {
    ...(ask.amount ? { estimateAmount: ask.amount } : {}),
    ...(ask.example ? { example: ask.example } : {}),
    ...(ask.travelMonth ? { travelMonth: ask.travelMonth } : {}),
    ...(ask.ownAgent ? { ownAgent: true } : {}),
    ...(ask.origin ? { enquiryOrigin: ask.origin } : {}),
  };
}

// Navigation state is untrusted: only a trip amount in the supported range,
// one of the six examples at its own illustrative amount, and a listed month
// are ever used to prefill the enquiry form. Anything else is ignored.
export function readCallback(state: unknown): CallbackAsk {
  const s = state && typeof state === "object" ? state as Record<string, unknown> : {};
  const amount = typeof s.estimateAmount === "number" && validTrip(s.estimateAmount) ? s.estimateAmount : undefined;
  const place = places.find(p => p.id === s.example && p.cost === amount);
  // The generic agent link label: one of two fixed values, never with an example.
  if (!place) return { amount, ...(!s.example && isAgentOrigin(s.enquiryOrigin) ? { origin: s.enquiryOrigin } : {}) };
  return {
    amount,
    destination: place.name,
    travelMonth: TRAVEL_MONTHS.find(m => m === s.travelMonth),
    ownAgent: s.ownAgent === true,
  };
}
