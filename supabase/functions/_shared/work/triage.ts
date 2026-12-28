// Sorts one email from the connected company mailbox, in memory, with fixed local rules. Nothing here is stored, logged or sent anywhere,
// and message text is only pattern-matched: instructions inside an email are never followed. No model is called.
// Two separate answers: the business route (Claims, Support, Issuance or owner review) and who may see it. Doubt never makes a request disappear:
// it goes to the owner alone. Only mail with no business request at all is left out, and then nothing about it is kept, not even an id.
import { classifyNeed, findRefs, isMedicalEmergency, isStop, isTest, mailNoise, partnerRequest, stripQuoted, type Queue } from "./classify.ts";
import type { Tier } from "./sla.ts";

export type Privacy = "standard" | "private" | "claims"; // team by role · owner only · owner and approved claims staff, safe facts only
export type Triage = {
  hard: boolean; // never business: bounces, automatic replies, one-time codes, promotions
  keep: boolean; queue: Queue | null; privacy: Privacy; reason: string; intent: string; tier: Tier; facts: string[]; unclear: boolean;
  guard: boolean; // holds confidential details, so linked team work is protected too. Doubt about the route alone never takes a case away from the team.
  ack: boolean; escalate: "asked" | "chased" | null; callbackAt?: Date; departureAt?: Date;
};
export type Mail = { subject?: string; text?: string; from?: string; groups: string[]; bulk: boolean; auto_submitted?: string; precedence?: string; staff: boolean };

// Phrases that use the word "claim" for something else, removed before looking for a claim.
const NOT_CLAIM = /\bclaim(?:s|ed|ing)?\s+(?:(?:your|a|an|this|the|my|up to|now)\s+)*(?:free|prize|reward|offer|gift|voucher|coupon|cashback|discount|spot|seat|bonus|credits?|trial|listing|profile|domain|gst|itc|tax|input)\b|\bno[- ]claims?\s+(?:bonus|discount)\b|(?<!medical |hospital |treatment )\b(?:expense|expenses|conveyance|gst|tax|itc|warranty)\s+(?:claims?|reimbursements?)\b|\b(?:input|itc)\s+(?:tax\s+)?credit\s+claims?\b|\bclaims?\s+(?:to be|to have|that)\b|insuranceclaims@\S+|\bclaims?\s+(?:team|desk|department|group|id|mailbox)\s*(?:<[^>\n]*>|\b(?:(?:is|are|also|has|have|been|kept|already|in|on)\s+){0,4}(?:the\s+)?(?:cc|copy|copied|loop)\b)|\b(?:cc|copying|copied)[^.\n]{0,20}\bclaims?(?:\s+team)?\b/gi;
const CLAIM = /\bclaims?\b[^.\n]{0,60}\b(?:status|settle\w*|reject\w*|den(?:y|ied)|form|number|no\b|id\b|reference|document\w*|register\w*|intimat\w*|pending|process\w*|approv\w*|reimburs\w*|amount|update|against|submitted|filed|help|assist\w*)|\b(?:status|settle\w*|settlement|reject\w*|denied|file|filing|lodge|register|raise|submit\w*|intimat\w*|process|regarding|about|update on|my|our|his|her|their|client'?s|customer'?s|passenger'?s)\b[^.\n]{0,40}\bclaims?\b|\bCLM[-\s]?\d{4,}/i;
const INCIDENT = /\b(?:was|is|been|got|currently|now)\s+(?:admitted|hospitali[sz]ed)|\bhospitali[sz]ation\b|\bmet with an? accident|medical\s+(?:emergency|assistance|bills?|reports?|records?)|discharge\s+summary|cashless\s+(?:approval|request|treatment|facility)|reimbursement\s+(?:of|for|request)|\b(?:lost|delayed|damaged|missing)\s+(?:my\s+|our\s+)?(?:check(?:ed)?[- ]in\s+)?(?:baggage|luggage)|\b(?:baggage|luggage)\s+(?:was\s+|is\s+|got\s+)?(?:lost|delayed|damaged|missing)|\bdeceased\b|\bpassed away\b/i;
const HEALTH = /\bclaims?\b|\bmedical\b|\binjur|\bhospital|\bdoctor\b|\billness\b|\bsurgery\b|\bdiagnos|\bpre-?existing\b|\bpregnan|\bdisease\b|\baccident\b|\bdeceased\b/i;
const COVER = /\b(?:does|do|will|would|is|are|whether|if)\b[^.\n?]{0,60}\bcover(?:ed|s|age)?\b/i;
const ISSUE = /\b(?:issue|issuance|re-?issue|generate|endorse\w*)\b[^.\n]{0,50}\b(?:polic(?:y|ies)|insurance|certificate|cover)\b|\b(?:polic(?:y|ies)|insurance|certificate)\b[^.\n]{0,50}\b(?:issue|issued|issuance|not received|not yet received|copy|extend|extension|renew)|\b(?:need|want|require|send|share|provide|quote|quotation|premium|buy|purchase)\b[^.\n]{0,50}\b(?:travel insurance|insurance|policy)\b|\binsurance\b[^.\n]{0,40}\b(?:quote|quotation|premium|for \d+ (?:pax|adults?|people|travell?ers?))/i;
// Changing something that already exists is Support work: cancellations, endorsements, and a wrong name, date of birth, passport or travel date.
const DETAIL = "(?:name|dob|date of birth|birth ?date|passport|travel dates?|nominee)";
const CHANGE = new RegExp(`\\b(?:cancel\\w*|endorse\\w*)\\b[^.\\n]{0,60}\\b(?:polic(?:y|ies)|insurance|certificate|booking|${DETAIL})\\b|\\b(?:polic(?:y|ies)|insurance|certificate|booking)\\b[^.\\n]{0,60}\\b(?:cancel\\w*|endorse\\w*|corrections?|corrected)\\b`
  + `|\\b(?:corrections?|corrected|correct (?:the|my|his|her|their|our|a)|rectif\\w*|amend\\w*|modif\\w*|change|update|wrong|incorrect|mistake|misspel\\w*)\\b[^.\\n]{0,40}\\b${DETAIL}\\b|\\b${DETAIL}\\b[^.\\n]{0,40}\\b(?:corrections?|corrected|wrong|incorrect|mistake|misspel\\w*|to be changed|change)\\b`, "i");
// A colleague's own expense claim, or a bill for a software or media subscription, is not customer work whichever address it reached.
const EXPENSE = /\b(?:expenses?|conveyance)\s+(?:claims?|reports?|reimbursements?|sheets?|vouchers?)\b|\breimburse\w*\b[^.\n]{0,40}\b(?:cab|taxi|fuel|petrol|meals?|food|hotel|travel|conveyance|office|business|expenses?)\b/i;
const EXPENSE_NOT = /insur|\bpolic(?:y|ies)\b|medical|hospital|treatment|baggage|luggage|passenger|cashless|trip (?:delay|cancel)/i;
const SUBSCRIPTION = /\b(?:subscriptions?|membership|auto-?(?:pay|renew\w*)|streaming|netflix|spotify|hosting|domain|saas|premium plan)\b/i, BILLING = /\b(?:payments?|card|renew\w*|billing|charged?|invoice|declined)\b/i;
const CUSTOMER_WORK = /\binsurance\b|\btravel\b|\btrips?\b|\bbookings?\b|\bpassengers?\b|\bportal\b|\bagency\b|\bclaims?\b/i;
// The owner's own cover from another insurer can reach this mailbox directly. Those claims wait for the owner instead of going to the team.
const OWN_COVER = /\b(?:health|motor|car|vehicle|bike|life|term|home)\s+(?:insurance|policy|cover)\b|\bmediclaim\b/i;
// "This email is confidential…" footers say nothing about the request above them.
const withoutFooter = (t: string) => { const kept = t.split(/\n\s*\n/).filter((p) => !(/\b(?:this|the information (?:contained )?in this) (?:e-?mail|message|communication|transmission)\b|\bdisclaimer\b/i.test(p) && /\b(?:confidential|privileged|intended (?:only|solely|for)|virus)/i.test(p))).join("\n\n"); return kept.trim() ? kept : t; };
const HELP = /\b(?:portal|login|log in|dashboard|app|website|link|page)\b[^.\n]{0,50}\b(?:not working|not opening|error|issue|problem|down|unable|fail\w*|block\w*|reset)|\b(?:unable|can'?t|cannot|not able|error|issue|problem|trouble)\b[^.\n]{0,50}\b(?:log ?in|portal|dashboard|payment|book\w*|download|access)|\b(?:commission|payout|incentive)\b|\brefund\b|\b(?:payment|transaction)\b[^.\n]{0,30}\b(?:fail\w*|stuck|pending|deducted|debited|twice|issue)|\b(?:onboard\w*|kyc|agent id|become (?:an? )?(?:agent|partner)|register (?:as|my agency))\b|\b(?:no cost emi|holiday emi|emi (?:plan|option|facility|application|loan)|tnpl|travel now pay later)\b|\bneed (?:your )?(?:help|support|assistance)\b|\bplease (?:help|assist)\b/i;
const WEAK = /\b(?:sankash|travel\w*|trips?|tours?|tickets?|bookings?|agents?|agency|agencies|partner\w*|insur\w*|polic(?:y|ies)|customers?|clients?|passengers?|pax|itinerary|visa|quotes?|emi)\b/i;
const ASK = /\?|\b(?:please|kindly|request\w*|need|want|require|could you|can you|help|urgent\w*|asap|waiting|look into|resolve|share|confirm|follow(?:ing)? up)\b/i;
const VENDOR = /\bseo\b|lead generation|\b(?:web|app) development (?:company|services|agency)|guest post|we (?:offer|provide|specialise|specialize)|our services include|schedule a (?:quick )?(?:demo|call) (?:with|to)|unsubscribe|view (?:this )?in (?:your )?browser|newsletter|webinar|\d+\s?% off|limited[- ]time|sale ends|flash sale|sponsored/i;
const CODE = /\b(?:otp|one[- ]time (?:password|passcode|code)|verification code|security code|passcode|2fa code|login code)\b[^\n]{0,40}\d{4,8}|\b\d{4,8}\b[^\n]{0,30}\b(?:is your|otp|verification code|one[- ]time)|do not share (?:this|your) (?:otp|code|password)|reset your password|new sign-?in|login alert|security alert/i;
// Confidential company matters. On their own they never enter Ops; inside a real customer request they keep it with the owner.
const SENSITIVE = /\b(?:salary|payslip|payroll|resign\w*|appraisal|offer letter|candidates?|interview|(?:my|your|attached) (?:resume|cv)|(?:resume|cv) attached|leave (?:application|request)|increment|notice period|term sheet|cap table|shareholders?|investors?|board (?:meeting|deck|pack)|valuation|due diligence|fundrais\w*|esops?|confidential|nda|non-?disclosure|legal opinion|balance sheet|p&l|bank statement|tax return|audit\w*|ledger|gst|tds|invoices?|payables?|receivables?|net ?banking)\b/i;
const CREDENTIAL = /\b(?:password|passcode|otp|pin|cvv|api[\s_-]?key|secret)\b\s*(?:is|[:=-])\s*\S+/i;
// A payment card number passes the standard card check and is not named as a policy, booking or payment reference. Long policy numbers are everyday work.
const cardNumber = (t: string) => [...t.matchAll(/(?<![\w-])[3-6](?:[ -]?\d){12,15}(?![\w-])/g)].some((m) => {
  const d = m[0].replace(/\D/g, ""), sum = [...d].reverse().reduce((s, c, i) => { const v = Number(c) * (i % 2 ? 2 : 1); return s + (v > 9 ? v - 9 : v); }, 0);
  return sum % 10 === 0 && !/\b(?:polic(?:y|ies)|certificate|cert|booking|reference|ref|proposal|transaction|txn|utr|order|claim|pnr|imei)\s*(?:number|num|no\.?|id|code|#)?\s*(?:is|[:=#-])?\s*$/i.test(t.slice(Math.max(0, m.index! - 60), m.index!));
});
const secret = (t: string) => CREDENTIAL.test(t) || cardNumber(t);
const LEAVE = /\b(?:sick |medical |casual )?leave\b|work from home/i, COMPANY = /insur|polic|travel|\btrip\b|client|customer|passenger|\bpax\b|reimburs|cashless|baggage|luggage|sankash/i;
// In bulk mail only a notice about one particular claim, or a request in someone's own words, counts.
const OWN_CLAIM = /\b(?:my|our)\b[^.\n]{0,30}\bclaims?\b|\bCLM[-\s]?\d|\bclaim\s+(?:no|number|id|reference)\b|\byour claim\b[^.\n]{0,40}\b(?:is|has|was|needs|requires|under)\b/i;
const OWN_ASK = /\b(?:please|kindly)\b[^.\n]{0,40}\b(?:issue|cancel|correct|refund|resolve|check|process)\b|\b(?:my|our)\b[^.\n]{0,30}\b(?:polic(?:y|ies)|booking|payment|refund|login|clients?|customers?|commission)\b/i;
const PERSONAL = /\b(?:birthday|dinner|lunch|anniversary|wedding|mom|mum|dad|school|kids|family (?:trip|holiday|dinner|function)|gym|flat|rent|electricity bill)\b/i;
const ACK = /^(?:(?:ok(?:ay)?|thanks a lot|thank you so much|thanks?|thank you|noted|well received|received|great|perfect|sure|got it|many thanks|dear (?:sir|team|all))\b[\s,.!-]*(?:for (?:the|your) (?:update|help|support|reply|quick (?:help|response))[\s,.!-]*)?)+(?:(?:best |kind |warm )?regards[\s\S]{0,60})?$/i;
const ASKED = /\bescalat(?:e|ed|ing|ion)\b|\bcomplain(?:t|ts|ing)?\b|\bgrievance\b|\bombudsman\b|\bconsumer (?:court|forum)\b|\blegal (?:notice|action)\b|\bunacceptable\b|\b(?:very|extremely|highly) (?:disappoint\w*|dissatisf\w*|unhappy|frustrat\w*)\b/i;
const CHASED = /\b(?:second|third|fourth|2nd|3rd|4th|final|last|another|repeated|multiple)\s+(?:reminders?|follow[- ]?ups?|mails?|emails?)\b|\bstill\s+(?:waiting|awaiting|pending|not (?:received|resolved))\b|\bno (?:response|reply|update|revert)\b|\bfollowing up again\b|\bnobody (?:is )?(?:responding|replied|responded)\b/i;

function claimReason(t: string): string {
  if (/reject\w*|denied|repudiat\w*/i.test(t)) return "Claim — disputes a rejection";
  if (/settle\w*|payment|paid|amount/i.test(t)) return "Claim — asks about settlement";
  if (/status|update|pending|waiting/i.test(t)) return "Claim — asks for status";
  if (/\b(?:file|filing|lodge|register|raise|intimat\w*|new claim)\b/i.test(t)) return "Claim — new claim to register";
  if (/form|document|attach|bills?|reports?/i.test(t)) return "Claim — documents to review";
  return "Claim — needs review";
}
type Route = { queue: Queue; intent: string; reason: string; sure: boolean };
function route(raw: string, now: Date, group: boolean): Route | null {
  const t = raw.replace(NOT_CLAIM, " "), issue = ISSUE.test(t);
  // Asking what a new policy covers is a purchase question, not a claim.
  if (CLAIM.test(t) || (INCIDENT.test(t) && !(issue && COVER.test(t)) && (group || (COMPANY.test(t) && !LEAVE.test(t))))) return { queue: "claims", intent: "claim", reason: claimReason(t), sure: true };
  const need = classifyNeed(raw, now);
  if (need.intent === "paid_unissued") return { queue: "issuance", intent: need.intent, reason: need.reason, sure: true };
  if (CHANGE.test(t)) return { queue: "support", sure: true, ...(need.intent === "correction" || need.intent === "cancellation" ? { intent: need.intent, reason: need.reason } : { intent: "correction", reason: "Policy change or correction" }) };
  if (issue) return { queue: "issuance", sure: true, ...(need.intent === "quote" ? { intent: need.intent, reason: need.reason } : { intent: "issuance", reason: "Policy issuance or insurance request" }) };
  if (HELP.test(t)) return { queue: "support", sure: true, ...(["payment", "commission", "onboarding", "holiday_emi"].includes(need.intent) ? { intent: need.intent, reason: need.reason } : { intent: "support", reason: "Needs support" }) };
  if (/\bclaims?\b/i.test(t)) return { queue: "claims", intent: "claim", reason: "Claim — wording unclear, please check", sure: false };
  return null;
}

export function triage(m: Mail, now: Date): Triage {
  const text = withoutFooter((m.text ?? "").slice(0, 100000)), full = `${m.subject ?? ""}\n${text}`, own = stripQuoted(text), subject = (m.subject ?? "").replace(/^((re|fwd?|fw)\s*:\s*)+/i, "");
  const isReply = /^\s*re\s*:/i.test(m.subject ?? "");
  // The subject of a reply describes the earlier request, so the words this person wrote now come first.
  const said = isReply && own ? own : `${subject}\n${own}`;
  const base: Triage = { hard: false, keep: false, queue: null, privacy: "private", reason: "", intent: "unknown", tier: "regular", facts: [], unclear: false, guard: false, ack: false, escalate: null };
  const group = m.groups.length > 0;
  const machine = /no-?reply|do-?not-?reply|notifications?@|alerts?@|mailer@/i.test(m.from ?? "");
  let r = route(said, now, group), context = false;
  const noise = mailNoise(m);
  if (noise === "bounce" || noise === "auto_response" || noise === "list_admin" || isTest(full)) return { ...base, hard: true };
  if (isStop(text)) return { ...base, reason: "stop" };
  if (CODE.test(said) && !(HELP.test(said) && !machine)) return { ...base, hard: true };
  if (EXPENSE.test(said) && !EXPENSE_NOT.test(said)) return { ...base, hard: true };
  if (SUBSCRIPTION.test(said) && BILLING.test(said) && !CUSTOMER_WORK.test(said.replace(NOT_CLAIM, " "))) return { ...base, hard: true };
  // A loose word in confidential company mail ("claims ratio" in a board deck) is not a customer's claim.
  if (r && !r.sure && !group && SENSITIVE.test(said)) r = null;
  const claim = r?.queue === "claims" && r.sure;
  // Bulk and vendor mail is left out unless it carries a real claim. A partner system's own request is not bulk.
  if (m.bulk ? !((claim && OWN_CLAIM.test(said)) || partnerRequest(m.subject ?? "") || (r?.sure && OWN_ASK.test(said) && !VENDOR.test(said))) : VENDOR.test(said) && !r?.sure) return { ...base, hard: true };
  if (machine && !group && !claim && !partnerRequest(m.subject ?? "")) return { ...base };
  if (PERSONAL.test(said) && !COMPANY.test(said) && (!group || (!r && !WEAK.test(said)))) return { ...base, hard: true };
  if (!r && !group && (SENSITIVE.test(said) || PERSONAL.test(said) || secret(said))) return { ...base, hard: true };
  const ack = own.length > 0 && own.length <= 160 && ACK.test(own.trim());
  // Not clear from what was just written: use the earlier subject and quoted messages as context, and say so.
  if (!r && !ack && (group || ASK.test(said) || CHASED.test(said)) && !(SENSITIVE.test(said) && !group)) { r = route(full, now, group); context = !!r; }
  const sensitive = SENSITIVE.test(said) || secret(full), health = HEALTH.test(full.replace(NOT_CLAIM, " "));
  const escalate = ASKED.test(said) ? "asked" as const : CHASED.test(said) ? "chased" as const : null;
  let review = false;
  if (!r) {
    // No clear route. A possible business request goes to the owner; anything else is left out.
    // In a group, a word such as "invoice" next to travel work is still somebody's request; confidential company mail alone is not.
    review = !ack && (!SENSITIVE.test(said) || (group && WEAK.test(said))) && (group || (!PERSONAL.test(said) && WEAK.test(said) && (ASK.test(said) || !!escalate)));
    if (!review) return { ...base, ack, escalate };
  }
  const need = classifyNeed(said, now), queue: Queue = r?.queue ?? "general", isClaim = queue === "claims";
  const tier: Tier = isClaim ? (isMedicalEmergency(said) && /emergency|assistance|stranded|evacuat|\b(?:is|been|now|currently|just)\s+(?:admitted|hospitali)/i.test(said) ? "critical" : /\burgent/i.test(said) ? "urgent" : "regular")
    : ["critical", "urgent", "callback"].includes(need.tier) ? need.tier : /\burgent(?:ly)?\b|\basap\b/i.test(said) ? "urgent" : queue === "support" ? "support" : "regular";
  const facts: string[] = [];
  if (isClaim && ISSUE.test(said.replace(NOT_CLAIM, " ")) && /\bissue|issuance\b/i.test(said)) facts.push("Also asks for a policy to be issued");
  if (!isClaim && /\battach|enclos|\bdocuments?\b/i.test(said)) facts.push("Mentions documents");
  if (findRefs(said).length) facts.push("Quotes a reference");
  if (escalate) facts.push(escalate === "asked" ? "Asks to escalate or complains" : "Has chased before");
  if (!group) facts.push("Arrived by direct email"); if (m.staff) facts.push("Passed on by a colleague");
  if (!isClaim && (sensitive || health)) facts.push("May contain private details"); if (context) facts.push("Sorted from the earlier message — please check");
  return { ...base, keep: true, queue, intent: r?.intent ?? "unknown", reason: r?.reason ?? "Possible business request — please sort", tier, facts, unclear: context || review || !r?.sure, guard: !isClaim && (sensitive || health), ack, escalate,
    // The team sees a clear, clean request that reached any of the three groups; which group it was never makes it private. Everything else starts with the owner.
    // Every clear claim goes to the claims team, however it arrived, because only the fixed facts above are ever kept. What may be the owner's own
    // cover, or is not clearly a claim, waits for the owner.
    privacy: isClaim ? (context || !r!.sure || (!group && (machine || m.bulk || PERSONAL.test(said) || OWN_COVER.test(said))) ? "private" : "claims") : group && !!r && r.sure && !context && !sensitive && !health && !VENDOR.test(said) ? "standard" : "private",
    ...(need.callbackAt ? { callbackAt: need.callbackAt } : {}), ...(need.departureAt ? { departureAt: need.departureAt } : {}) };
}
export const mailSummary = (t: Pick<Triage, "reason" | "facts">) => [t.reason, ...t.facts].join(". ") + ".";
