import { agents, object, positive, type Job } from "./website-hello.ts";

const clean = (v:unknown, n:number) => typeof v === "string"
  ? v.replace(/[\p{Cc}\p{Cf}<>]/gu, " ").replace(/\s+/g, " ").trim().slice(0,n)
  : "";
const inr = (amount:unknown) => typeof amount === "number" && Number.isSafeInteger(amount) && amount > 0
  ? "₹" + amount.toLocaleString("en-IN") : "";

// This payload is *only* for Hello private notes. Never spread it into customer content.
export function briefText(job:Job, lead:unknown, pilot:boolean) {
  if (!object(lead) || lead.id !== job.lead_id ||
      !Object.hasOwn(agents,job.route) ||
      !/^SK-[A-F0-9]{12}$/.test(job.reference) || !/^[6-9]\d{9}$/.test(job.phone) ||
      ![job.phone,"+91"+job.phone,"91"+job.phone].includes(String(lead.mobile_number).replace(/[\s().-]/g,""))) {
    throw Error("brief_mismatch");
  }
  const m = object(lead.metadata_json) ? lead.metadata_json : {};
  if (!object(m.website_whatsapp) || m.website_whatsapp.granted !== true ||
      m.website_whatsapp.version !== "website_enquiry_v1") throw Error("no_permission");
  const emi = lead.lead_source_type === "traveler_emi_enquiry";
  const ti = lead.lead_source_type === "insurance_query" ||
    (lead.lead_source_type === "contact_form" && lead.insurance_flag === true);
  const onboarding = !ti && lead.lead_source_type === "contact_form" && m.website_intent === "agent_onboarding";
  if (!!job.onboarding !== onboarding || job.route !== (emi ? "jaya" : ti || onboarding ? "nanci" : "shibani"))
    throw Error("brief_mismatch");
  const agent = agents[job.route].name;
  const label = emi ? "TNPL · DIRECT CUSTOMER" : ti ? "TRAVEL INSURANCE" : onboarding ? "AGENT ONBOARDING" : "ENQUIRY";
  const name = clean(lead.full_name,80);
  const month = clean(m.enquiry_travel_month,16);
  const budget = clean(m.enquiry_budget_label,48);
  const trip = inr(m.enquiry_trip_amount);
  const dest = clean(m.enquiry_destination || lead.destination_type,100);
  const city = clean(lead.city,60);
  const company = clean(lead.company_name,80);
  const email = clean(lead.email,180);
  const request = clean(lead.message,800);
  const text = [
    "🟠 WEBSITE LEAD · " + label,
    pilot && "INTERNAL TEST · No call, reply or follow-up.",
    [name, "+91" + job.phone, email].filter(Boolean).join(" · "),
    [company,city].filter(Boolean).join(" · "),
    emi && "Holiday EMI",
    emi && [dest, month].filter(Boolean).join(" · "),
    emi && budget && "Budget " + budget,
    emi && trip && "Selected trip " + trip,
    (!emi || !dest || !month || !budget) && request && "Customer request — “" + request + "”",
    "Assigned to " + agent + " · " + job.reference,
    emi && !pilot && "Ask how much they want to finance and over how many months. Use the trip estimate above.",
    !pilot && "Follow up in this WhatsApp chat. Check for a customer reply before sending a personal message.",
  ].filter(Boolean).join("\n");
  return text;
}

export function privateNote(job:Job, chat:number, lead:unknown, pilot:boolean) {
  if (!positive(chat) || (job.channel_id != null && chat !== job.channel_id)) throw Error("thread_changed");
  const text=briefText(job,lead,pilot);
  return { type:"note" as const, chat_id:chat, message_type:"text" as const,
    content:{text,attachment:[],mentioned_agent_id:[agents[job.route].id]}, new_state:"open" as const };
}
