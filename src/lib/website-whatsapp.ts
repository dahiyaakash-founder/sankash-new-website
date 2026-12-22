import { indianMobile } from "./indian-mobile";

// Used for internal reconciliation tests only. Keep this out of customer copy.
export async function enquiryReference(id: string) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return "";
  const text = new TextEncoder().encode("website-hello-v1:" + id.toLowerCase());
  const hash = await crypto.subtle.digest("SHA-256", text);
  return "SK-" + [...new Uint8Array(hash, 0, 6)].map(n=>n.toString(16).padStart(2,"0")).join("").toUpperCase();
}

// The fragment only previews the form. It cannot allow a send or choose a
// destination. The database independently enforces pilot scope and consent.
export const websiteEnquiryUI = () =>
  import.meta.env.VITE_WEBSITE_ENQUIRIES === "live" ||
  (typeof window !== "undefined" && window.location.hash === "#website-pilot");

// The two Contact topics that may offer the optional WhatsApp choice on the public form.
export const contactWhatsAppTopic = (topic: unknown): topic is "insurance" | "onboarding" =>
  topic === "insurance" || topic === "onboarding";

// Keep consent separate from an enquiry or request to call. Never infer it from a number.
// A form that offers the choice itself passes `offered`; every other form keeps the preview gate.
export function whatsappChoice(form: FormData, phone: string, offered: boolean = websiteEnquiryUI()) {
  return {
    version: "website_enquiry_v1" as const,
    granted: offered && !!indianMobile(phone) && form.get("website-whatsapp") === "yes",
  };
}
