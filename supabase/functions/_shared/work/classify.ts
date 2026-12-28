// Deterministic classification and redaction. Message text is untrusted input: it is only pattern-matched, never executed or followed.
import { parseDueTime, type Tier } from "./sla.ts";
export type Queue = "sales" | "issuance" | "support" | "claims" | "onboarding" | "payments" | "general";
export const CLAIMS_ADDRESS = "insuranceclaims@sankash.in";
export const MAILBOXES: Record<string, Queue> = { "insurance@sankash.in": "issuance", "support@sankash.in": "support", [CLAIMS_ADDRESS]: "claims" };

export function stripQuoted(text: string): string {
  const cut = text.search(/^(on [^\n]{0,160}(?:\n[^\n]{0,120})?wrote:|-{2,}\s*original message\s*-{2,}|from:.{0,200}\n\s*sent:|_{5,})/im);
  return (cut >= 0 ? text.slice(0, cut) : text).split("\n").filter((l) => !/^\s*>/.test(l)).join("\n").trim();
}
// Removes contact details, long identifiers and credentials before anything is stored, shown, searched or sent to AI.
export function redact(text: string, max = 240): string {
  return text
    .replace(/https?:\/\/\S+/gi, "[link]")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[email]")
    .replace(/\b(password|passcode|otp|pin|cvv|secret|token|api[\s_-]?key)\b\s*(is|[:=-])?\s*\S+/gi, "$1 [removed]")
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[id]").replace(/\b[A-Z]\d{7}\b/g, "[id]")
    .replace(/(?:\+?\d[\s-]?){8,19}\d/g, "[number]")
    .replace(/\s+/g, " ").trim().slice(0, max);
}
export const isStop = (text: string) => { const t = stripQuoted(text).trim(); return t.length <= 40 && /^(stop|unsubscribe|opt[\s-]?out|do not (contact|message|call)( me)?)\b/i.test(t); };
export const isTest = (text: string) => /\binternal test\b|\btest only\b/i.test(text);

const STRONG = /\bclaim\s*(form|number|no\b|intimation|settlement|registration|status|reference|documents?)|\b(file|lodge|register|raise)\b.{0,20}\bclaim\b|cashless|hospitali[sz]|reimbursement|medical\s+(report|bill|emergency|assistance|records?)|discharge\s+summary|\bdeceased\b|\baccident\b|\bsurgery\b|\bdiagnos/i;
const WEAK = /\bclaims?\b|\bmedical\b|\binjur|\bhospital\b|\bdoctor\b|\billness\b/i;
// "claims" on any trusted signal, "uncertain" when only a loose word matches. Applied before routing, matching, summaries, counts, AI and alerts.
export function claimsSignal(e: { to?: string[]; cc?: string[]; list_id?: string; mailbox?: string; subject?: string; text?: string }): "claims" | "uncertain" | null {
  const addressed = [...(e.to ?? []), ...(e.cc ?? []), e.mailbox ?? ""].some((a) => a.toLowerCase() === CLAIMS_ADDRESS);
  const list = (e.list_id ?? "").toLowerCase().includes("insuranceclaims");
  const body = `${e.subject ?? ""}\n${e.text ?? ""}`;
  if (addressed || list || STRONG.test(body)) return "claims";
  return WEAK.test(body) ? "uncertain" : null;
}
export const isMedicalEmergency = (text: string) => /medical\s+(emergency|assistance)|hospitali[sz]|stranded|\baccident\b|evacuat/i.test(text);

export function mailNoise(e: { from?: string; subject?: string; auto_submitted?: string; precedence?: string; machine_request?: boolean }): string | null {
  const from = (e.from ?? "").toLowerCase(), subject = e.subject ?? "", auto = (e.auto_submitted ?? "").toLowerCase();
  if (/mailer-daemon|postmaster@/.test(from) || /delivery status notification|undeliverable|delivery (has )?failed|returned mail/i.test(subject)) return "bounce";
  if (auto.startsWith("auto-replied") || /^(automatic reply|auto[\s-]?reply|out of (the )?office|autoreply)/i.test(subject)) return "auto_response";
  if (/-request@|\+(un)?subscribe|googlegroups\.com$/.test(from) || /confirm (your )?subscription|you have been (added|removed)|group (digest|membership)/i.test(subject)) return "list_admin";
  // A sender like noreply@ is not a reason to discard: partner systems send real cancellation and issuance requests.
  if ((e.precedence ?? "").toLowerCase() === "bulk" && !partnerRequest(subject)) return "bulk";
  return null;
}
export const partnerRequest = (subject: string) => /cancel|cancellation|issuance|issue\s+polic|endorse|policy\s+request|refund request/i.test(subject);

export type Need = { intent: string; queue: Queue; tier: Tier; reason: string; callbackAt?: Date; departureAt?: Date };
const SOURCE: Record<string, Need> = {
  traveler_emi_enquiry: { intent: "holiday_emi", queue: "sales", tier: "callback", reason: "Holiday EMI callback requested" },
  insurance_query: { intent: "insurance_quote", queue: "issuance", tier: "regular", reason: "Travel insurance enquiry" },
  agent_quote_review: { intent: "quote", queue: "sales", tier: "regular", reason: "Agent quote review" },
  traveler_quote_unlock: { intent: "quote", queue: "sales", tier: "regular", reason: "Trip quote review" },
  demo_request: { intent: "demo", queue: "sales", tier: "regular", reason: "Demo requested" },
  support_request: { intent: "support", queue: "support", tier: "support", reason: "Support request" },
  integration_query: { intent: "integration", queue: "support", tier: "support", reason: "Integration question" },
  sandbox_access_request: { intent: "integration", queue: "support", tier: "support", reason: "Sandbox access request" },
  production_access_request: { intent: "integration", queue: "support", tier: "support", reason: "Production access request" },
  contact_form: { intent: "general", queue: "general", tier: "regular", reason: "Website contact form" },
};
// Rule order is the priority order: paid-but-unissued and departures first, greetings last.
export function classifyNeed(raw: string, now: Date, sourceType?: string, mailbox?: string): Need {
  const text = stripQuoted(raw), t = text.toLowerCase();
  const base: Need = (sourceType && SOURCE[sourceType]) || { intent: "unknown", queue: mailbox ? MAILBOXES[mailbox] ?? "general" : "general", tier: "regular", reason: mailbox === "support@sankash.in" ? "Support email" : mailbox ? "Policy issuance email" : "New message" };
  const callbackAt = /call|ring|phone|speak|talk/.test(t) ? parseDueTime(t, now) ?? undefined : undefined;
  if (/(paid|payment (done|made|completed|deducted)|amount (debited|deducted)).{0,80}(not|no|n't|yet to).{0,30}(issued|received|policy|ticket|confirm)|policy not (issued|received)/.test(t))
    return { intent: "paid_unissued", queue: "issuance", tier: "critical", reason: "Paid but policy not issued" };
  const soon = /\b(tonight|today|in \d{1,2} hours?|tomorrow)\b/.test(t) && /\b(fly|flying|flight|depart|departure|travel+ing|leaving|trip starts?)\b/.test(t);
  if (soon) return { ...base, intent: base.intent === "unknown" ? "urgent_departure" : base.intent, tier: "urgent", reason: "Departure within 24 hours", departureAt: new Date(now.getTime() + (/tomorrow/.test(t) ? 24 : 8) * 3600000) };
  if (/urgent.{0,40}(correction|change)|(name|date|passport|dob).{0,20}(correction|wrong|mistake|incorrect)/.test(t))
    return { ...base, intent: "correction", queue: "issuance", tier: "urgent", reason: "Urgent policy correction" };
  if (/call\s*(me|back|us)|callback|give me a call|please call|can (you|someone) call/.test(t))
    return { ...base, intent: /emi|tnpl|holiday/.test(t) ? "holiday_emi" : /insurance|policy/.test(t) ? "insurance_quote" : /onboard/.test(t) ? "onboarding" : base.intent === "unknown" ? "callback" : base.intent,
      queue: /emi|tnpl|holiday/.test(t) ? "sales" : /insurance|policy/.test(t) ? "issuance" : /onboard/.test(t) ? "onboarding" : base.queue,
      tier: "callback", reason: "Asked for a call back", callbackAt };
  if (/(send|share|need|want).{0,20}quote|quote please|ready to (buy|book|pay)|how much/.test(t))
    return { ...base, intent: "quote", queue: base.queue === "general" ? "sales" : base.queue, tier: "callback", reason: "Wants a quote now" };
  if (/payment (failed|link|issue|pending)|transaction failed|refund|charged twice/.test(t)) return { intent: "payment", queue: "payments", tier: "support", reason: "Payment question" };
  if (/commission|payout|incentive/.test(t)) return { intent: "commission", queue: "support", tier: "support", reason: "Commission question" };
  if (/onboard|register|sign ?up|become (an? )?(agent|partner)|kyc|agent id/.test(t)) return { intent: "onboarding", queue: "onboarding", tier: "support", reason: "Agent onboarding" };
  if (/cancel/.test(t)) return { intent: "cancellation", queue: "issuance", tier: "regular", reason: "Cancellation request" };
  if (/emi|tnpl|travel now pay later|holiday|package|loan/.test(t)) return { intent: "holiday_emi", queue: "sales", tier: "regular", reason: "Holiday EMI enquiry" };
  if (/insurance|policy|issue|issuance|cover/.test(t)) return { intent: "insurance_quote", queue: "issuance", tier: "regular", reason: "Travel insurance request" };
  if (/login|portal|not working|error|help|support|unable/.test(t)) return { intent: "support", queue: "support", tier: "support", reason: "Needs support" };
  if (base.intent !== "unknown") return base;
  if (/^\W*(hi+|hello+|hey+|namaste|hii+|good (morning|afternoon|evening)|info|details|interested)\W*$/.test(t) || t.length < 4)
    return { ...base, intent: "greeting", tier: "info", reason: "Said hi — ask what they need" };
  return base;
}
export const contactKey = (phone?: string | null, email?: string | null) => {
  const d = (phone ?? "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? "p:" + d : email ? "e:" + email.trim().toLowerCase() : null;
};
// Booking, policy and request references count as verified evidence that two messages are the same case.
export const findRefs = (text: string) => [...new Set((text.match(/\b(?:SK-[0-9A-F]{12}|WK-[0-9A-Z]{10}|(?:POL|BKG|REQ|CLM)[-\s]?\d{5,12})\b/gi) ?? []).map((r) => r.toUpperCase().replace(/\s/g, "-")))];
