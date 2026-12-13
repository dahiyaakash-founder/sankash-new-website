import { MessageCircle } from "lucide-react";
import { SANKASH_WHATSAPP_SUPPORT } from "@/lib/constants";
import { trackSupportClick } from "@/lib/analytics";

interface WhatsAppSupportLinkProps {
  sourcePage: string;
  onDark?: boolean;
}

const WhatsAppSupportLink = ({ sourcePage, onDark = false }: WhatsAppSupportLinkProps) => (
  <div className="space-y-1">
    <a
      href={SANKASH_WHATSAPP_SUPPORT.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${SANKASH_WHATSAPP_SUPPORT.label}: ${SANKASH_WHATSAPP_SUPPORT.number} (opens in a new tab)`}
      onClick={() => trackSupportClick({ source_page: sourcePage })}
      className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-sm text-sm font-medium underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 ${onDark ? "text-primary-foreground/80 hover:text-primary-foreground focus-visible:outline-primary-foreground" : "text-primary hover:text-foreground focus-visible:outline-primary"}`}
    >
      <MessageCircle size={16} aria-hidden="true" className="shrink-0" />
      <span>
        {SANKASH_WHATSAPP_SUPPORT.label}<br />
        <span className="whitespace-nowrap">{SANKASH_WHATSAPP_SUPPORT.number}</span>
      </span>
    </a>
    <p className={`text-xs leading-relaxed ${onDark ? "text-primary-foreground/70" : "text-muted-foreground"}`}>
      {SANKASH_WHATSAPP_SUPPORT.hours}
    </p>
  </div>
);

export default WhatsAppSupportLink;