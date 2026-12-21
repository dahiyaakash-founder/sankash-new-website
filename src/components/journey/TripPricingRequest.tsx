import { EnquiryChat, WhatsAppOptIn } from "@/components/WhatsAppSupportLink";
import { whatsappChoice } from "@/lib/website-whatsapp";
import { useId, useState, type FormEvent } from "react";
import { CheckCircle2, Phone } from "lucide-react";
import { indianMobile } from "@/lib/indian-mobile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trackEvent } from "@/lib/analytics";
import { captureTravelerContact } from "@/lib/traveler-contact-service";
import { buildTravelerIntentSnapshot, markTravelerIntentSignal } from "@/lib/traveler-intent-session";

type Props = {
  leadId: string;
  fileCount: number;
  status: "idle" | "saving" | "saved";
  onStatus: (state: Props["status"]) => void;
};

export default function TripPricingRequest({ leadId, fileCount, status, onStatus }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [error, setError] = useState("");
  const busy = status === "saving";

  async function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status !== "idle") return;
    const number = indianMobile(mobile);
    if (!name.trim() || !number) {
      setError("Add your name and a valid 10-digit Indian mobile number.");
      return;
    }
    setError("");
    onStatus("saving");
    try {
      // Only a fresh plan created in this session is eligible. Keep its saved
      // brief and attachments together, without generating a second enquiry.
      await captureTravelerContact({
        lead_id: leadId,
        full_name: name.trim(),
        mobile_number: number,
        website_whatsapp: whatsappChoice(new FormData(event.currentTarget), number),
        intent_snapshot: {
          ...buildTravelerIntentSnapshot({
            context: "contact_capture", current_lead_id: leadId, file_count: fileCount,
          }),
          requested_action: "trip_pricing_callback",
        },
      });
    } catch (cause) {
      onStatus("idle");
      const expired = (cause as { context?: { status?: number } })?.context?.status === 403;
      setError(expired ? "Your plan is saved, but this session has ended. Contact us to request a callback."
        : "We couldn’t confirm the callback. Your plan is saved. Try again or use Talk to us.");
      return;
    }
    onStatus("saved");
    setName("");
    setMobile("");
    markTravelerIntentSignal("submitted_contact_details");
    trackEvent("trip_pricing_callback_saved", { audience_type: "traveler" });
  }

  if (status === "saved") return (
    <div className="space-y-3">
    <p className="sk-reveal flex gap-2 rounded-xl bg-accent p-4 text-sm" role="status">
      <CheckCircle2 size={20} className="shrink-0" />
      Callback requested. Our team has your trip details and can contact you about pricing.
    </p>
    <EnquiryChat leadId={leadId} topic="pricing" />
    </div>
  );

  return (
    <section className="space-y-2 rounded-xl border border-primary/20 bg-accent/40 p-4">
      <h4 className="text-sm font-bold">Want a price check on this plan?</h4>
      <p className="text-xs text-muted-foreground">These are planning estimates. Ask a SanKash advisor to check options for your dates.</p>
      {!open ? (
        <Button type="button" className="sk-press gap-2" aria-expanded={false} onClick={() => {
          setOpen(true);
          trackEvent("trip_pricing_callback_open", { audience_type: "traveler" });
        }}>
          <Phone size={15} /> Ask for a price check
        </Button>
      ) : (
        <form onSubmit={request} data-clarity-mask="true" className="sk-reveal space-y-2">
          <label className="block text-xs" htmlFor={id + "-name"}>Your name</label>
          <Input id={id + "-name"} autoFocus required autoComplete="name" maxLength={100} value={name}
            disabled={busy} onChange={e => setName(e.target.value)} />
          <label className="block text-xs" htmlFor={id + "-phone"}>Mobile number</label>
          <Input id={id + "-phone"} type="tel" autoComplete="tel" required maxLength={18}
            placeholder="10-digit mobile" value={mobile} disabled={busy} onChange={e => setMobile(e.target.value)} />
          <p className="text-xs text-muted-foreground">By requesting a call you agree that SanKash can call you about this trip.</p>
          <WhatsAppOptIn phone={mobile} busy={busy} />
          {error && <p role="alert" className="text-xs text-destructive">
            {error} <a href="/contact" target="_blank" rel="noopener noreferrer" className="underline">Talk to us</a>
          </p>}
          <div className="flex gap-2 flex-wrap">
            <Button disabled={busy} type="submit" className={busy ? "sk-busy" : "sk-press"}>
              {busy ? "Requesting…" : "Request a call"}
            </Button>
            <Button disabled={busy} type="button" variant="ghost" onClick={() => {
              setName(""); setMobile(""); setError(""); setOpen(false);
            }}>Skip</Button>
          </div>
        </form>
      )}
    </section>
  );
}
