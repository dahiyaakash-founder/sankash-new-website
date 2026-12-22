import { agents, object, type Job } from "./website-hello.ts";

export const pilotRequest = "INTERNAL TEST ONLY. Travel insurance for two adults visiting Singapore for five days. No call, reply or follow-up.";
export type StaffCard = { title: string; text: string };
const clean = (v: unknown, limit: number) => {
  if (v == null || v === "") return "";
  if (typeof v !== "string" && typeof v !== "number") throw Error("invalid_field");
  const s = String(v).replace(/[\p{Cc}\p{Cf}<>]/gu, " ").replace(/\s+/g, " ").trim();
  if (s.length > limit) throw Error("long_field"); // no silent truncation
  return s;
};
const money = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n > 0 ? "₹" + n.toLocaleString("en-IN") : "";

// This projection is for the isolated internal ticket only. No file links, notes,
// raw metadata, credentials or history. Never pass its result to acknowledgement().
export function staffCard(job: Job, lead: unknown, pilot: boolean): StaffCard {
  if (!object(lead) || lead.id !== job.lead_id || !Object.hasOwn(agents,job.route) ||
      !/^SK-[0-9A-F]{12}$/.test(job.reference)) throw Error("lead_mismatch");
  const m = object(lead.metadata_json) ? lead.metadata_json : {};
  const src = lead.lead_source_type, ti = src === "insurance_query" ||
    (src === "contact_form" && lead.insurance_flag === true);
  const board = !ti && src === "contact_form" && m.website_intent === "agent_onboarding";
  const emi = src === "traveler_emi_enquiry";
  const name = clean(lead.full_name,160), email = clean(lead.email,254);
  const mobile = clean(lead.mobile_number,40).replace(/[\s().-]/g,"").replace(/^(?:\+?91|0)(?=[6-9]\d{9}$)/,"");
  if (job.route !== (emi ? "jaya" : ti || board ? "nanci" : "shibani") || !name ||
      mobile !== job.phone || (mobile ? !/^[6-9]\d{9}$/.test(mobile) : !email)) throw Error("lead_mismatch");
  const optedIn = object(m.website_whatsapp) && m.website_whatsapp.granted === true &&
    m.website_whatsapp.version === "website_enquiry_v1";
  if (pilot && (!ti || src !== "contact_form" || lead.audience_type !== "traveler" ||
      lead.lead_source_page !== "contact" || !optedIn || !mobile || lead.full_name !== "there" ||
      lead.email !== "website-pilot@example.invalid" || lead.message !== pilotRequest ||
      lead.city || lead.company_name || lead.emi_flag || lead.pg_flag || lead.quote_amount ||
      Object.keys(m).some(k=>k!=="website_whatsapp" && k!=="__submission_scope"))) throw Error("wrong_test");
  const topic = emi ? "TNPL" : ti ? "TRAVEL INSURANCE" : board ? "AGENT ONBOARDING" :
    clean(src,50).replace(/_/g," ").toUpperCase();
  const title = "🟠 WEBSITE LEAD · " + topic + (emi || (ti && lead.audience_type === "traveler") ? " · DIRECT CUSTOMER" : "");
  const company = clean(lead.company_name,220), city = clean(lead.city,120);
  const place = clean(m.enquiry_destination || lead.destination_type,180);
  const time = clean(m.enquiry_travel_month,50), budget = clean(m.enquiry_budget_label,120);
  const estimate = money(m.enquiry_trip_amount) || money(lead.quote_amount);
  const tenure = clean(lead.emi_tenure ?? m.enquiry_tenure,40);
  const request = clean(lead.message,3200);
  const text = [
    title, pilot && "INTERNAL TEST ONLY · No call, reply or follow-up.",
    [name, mobile && "+91"+mobile, email].filter(Boolean).join(" · "),
    [company,city].filter(Boolean).join(" · "),
    [place,time].filter(Boolean).join(" · "),
    budget && "Budget " + budget, estimate && "Trip estimate " + estimate,
    tenure && "Requested tenure " + tenure + (/^\d+$/.test(tenure) ? " months" : ""),
    request && "Customer request — “" + request + "”",
    "Assigned to " + agents[job.route].name + " · " + job.reference + " (staff only)",
    !pilot && (optedIn ? "Internal lead. Continue in the customer's WhatsApp chat when they reply." :
      "No WhatsApp opt-in. Do not message on WhatsApp."),
  ].filter(Boolean).join("\n");
  if (text.length > 4000) throw Error("brief_too_long");
  return {title,text};
}
