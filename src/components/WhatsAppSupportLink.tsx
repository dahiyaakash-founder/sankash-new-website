import { MessageCircle, Phone } from "lucide-react";
import { SANKASH_PUBLIC_CONTACT } from "@/lib/constants";
import { useEffect, useState } from "react";
import { indianMobile } from "@/lib/indian-mobile";
import { enquiryReference } from "@/lib/website-whatsapp";
import { trackSupportClick, trackEvent } from "@/lib/analytics";

interface WhatsAppSupportLinkProps {
  sourcePage: string;
  onDark?: boolean;
}

const WhatsAppSupportLink = ({ sourcePage, onDark = false }: WhatsAppSupportLinkProps) => (
  <div className="space-y-1">
    <a
      href={SANKASH_PUBLIC_CONTACT.callUrl}
      onClick={() => trackSupportClick({ source_page: sourcePage })}
      className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-sm text-sm font-medium underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 ${onDark ? "text-primary-foreground/80 hover:text-primary-foreground focus-visible:outline-primary-foreground" : "text-primary hover:text-foreground focus-visible:outline-primary"}`}
    >
      <Phone size={16} aria-hidden="true" className="shrink-0" />
      <span>Call <span className="whitespace-nowrap">{SANKASH_PUBLIC_CONTACT.number}</span></span>
    </a>
    <br />
    <a
      href={SANKASH_PUBLIC_CONTACT.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat on WhatsApp (opens in a new tab)"
      onClick={() => trackSupportClick({ source_page: sourcePage })}
      className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-sm text-sm font-medium underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 ${onDark ? "text-primary-foreground/80 hover:text-primary-foreground focus-visible:outline-primary-foreground" : "text-primary hover:text-foreground focus-visible:outline-primary"}`}
    >
      <MessageCircle size={16} aria-hidden="true" className="shrink-0" />
      <span>Chat on WhatsApp</span>
    </a>
    <p className={`text-xs leading-relaxed ${onDark ? "text-primary-foreground/70" : "text-muted-foreground"}`}>
      {SANKASH_PUBLIC_CONTACT.hours}
    </p>
  </div>
);

export default WhatsAppSupportLink;
// A change of number always clears the choice, including on forms that stay mounted.
export function WhatsAppOptIn({ phone, busy }: { phone: string; busy: boolean }) {
  const mobile = indianMobile(phone);
  if (!mobile) return null;
  return (
    <label className="flex items-start gap-2.5 rounded-xl border bg-accent/25 p-3 text-left text-xs leading-relaxed cursor-pointer">
      <input key={mobile} disabled={busy} type="checkbox" name="website-whatsapp" value="yes"
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary focus-visible:ring-2" />
      <span>SanKash can message me on WhatsApp about this enquiry.
        <span className="block text-muted-foreground">Optional. Reply STOP to opt out.</span>
      </span>
    </label>
  );
}

const topics = {
  emi: "holiday EMI", quote: "trip review", pricing: "trip pricing", agent: "agent quote review",
  contact: "website", demo: "demo", developer: "integration",
} as const;

// Available after a confirmed save even if a customer prefers not to receive automated messages.
// Never prefill contact details, trip data, document URLs, credentials or raw CRM IDs.
export function EnquiryChat({ leadId, topic }: { leadId: string; topic: keyof typeof topics }) {
  const [receipt, setReceipt] = useState<{ id: string; ref: string }>();
  useEffect(() => {
    let active = true;
    enquiryReference(leadId).then(ref => {
      if (active && ref) setReceipt({ id: leadId, ref });
    }).catch(() => {}); // Basic chat still works in browsers without Web Crypto.
    return () => { active = false; };
  }, [leadId]);
  const ref = receipt?.id === leadId ? receipt?.ref : "";
  const message = "Hi SanKash, please help with my " + topics[topic] + " enquiry" + (ref ? " (" + ref + ")" : "") + ". What’s the next step?";
  return (
    <div className="space-y-2 rounded-xl border border-primary/20 bg-accent/30 p-3 text-center" data-clarity-mask="true">
      <a className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-2"
        href={SANKASH_PUBLIC_CONTACT.url + "?text=" + encodeURIComponent(message)} target="_blank" rel="noopener noreferrer"
        onClick={() => trackEvent("website_whatsapp_open", { source_type: topic })}>
        <MessageCircle size={16} aria-hidden="true" /> Chat on WhatsApp
      </a>
      <p className="text-xs text-muted-foreground leading-relaxed">
        Tap Send in WhatsApp to start the chat.{ref && <span className="block">Reference {ref}</span>}
      </p>
    </div>
  );
}
