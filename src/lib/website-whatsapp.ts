import { indianMobile } from "./indian-mobile";

// An enquiry reference is safe to show. It grants no access to the underlying lead.
export async function enquiryReference(id: string) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) return "";
  const text = new TextEncoder().encode("website-hello-v1:" + id.toLowerCase());
  const hash = await crypto.subtle.digest("SHA-256", text);
  return "SK-" + [...new Uint8Array(hash, 0, 6)].map(n=>n.toString(16).padStart(2,"0")).join("").toUpperCase();
}

// Keep consent separate from an enquiry or request to call. Never infer it from a number.
export function whatsappChoice(form: FormData, phone: string) {
  return {
    version: "website_enquiry_v1" as const,
    granted: !!indianMobile(phone) && form.get("website-whatsapp") === "yes",
  };
}
