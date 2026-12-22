import { EnquiryChat, WhatsAppOptIn } from "@/components/WhatsAppSupportLink";
import { websiteEnquiryUI, whatsappChoice } from "@/lib/website-whatsapp";
import React, { useRef, useState } from "react";
import { indianMobile } from "@/lib/indian-mobile";
import { formatINR } from "@/lib/emi-calculator";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MapPin, IndianRupee, CalendarDays, UserRound, Phone, CheckCircle2, Loader2 } from "lucide-react";
import { createLeadWithDedup } from "@/lib/leads-service";
import { toast } from "sonner";
import { trackEvent, trackLeadFormOpen, trackLeadFormError } from "@/lib/analytics";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const BUDGET_OPTIONS = [
  { value: "under_50k", label: "Under ₹50,000" },
  { value: "50k_1l", label: "₹50,000 – ₹1,00,000" },
  { value: "1l_2l", label: "₹1,00,000 – ₹2,00,000" },
  { value: "2l_5l", label: "₹2,00,000 – ₹5,00,000" },
  { value: "above_5l", label: "Above ₹5,00,000" },
];

const rangeFor = (amount: number) => amount <= 100000 ? "50k_1l" : amount <= 200000 ? "1l_2l" : "2l_5l";

const TravelerEmiEnquiry = ({requested, requestId}:{requested?:number; requestId?:number}) => {
  const [name, setName] = useState("");
  const [destination, setDestination] = useState("");
  const [budget, setBudget] = useState("");
  const [error, setError] = useState("");
  const amount = requested && budget === rangeFor(requested) ? requested : undefined;
  const [travelMonth, setTravelMonth] = useState("");
  const [mobile, setMobile] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [savedId, setSavedId] = useState("");
  const [submitted, setSubmitted] = useState(false);
  React.useEffect(() => {
    if (requested) {
      setBudget(rangeFor(requested));
      setSubmitted(false);
      setError("");
    }
  }, [requested, requestId]);
  // Measurement only: the form is always visible, so "open" = first interaction.
  const formOpenTracked = useRef(false);

  const handleFormEngaged = () => {
    if (formOpenTracked.current) return;
    formOpenTracked.current = true;
    trackLeadFormOpen({
      form_context: "traveler_emi_enquiry",
      audience_type: "traveler",
      cta_location: "traveler_emi_enquiry_form",
    });
  };

  const mobileValid = indianMobile(mobile);
  const pilotForm = websiteEnquiryUI();
  const canSubmit = (!pilotForm || name.trim()) && destination.trim() && budget && travelMonth && mobileValid && !submitting;

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canSubmit || !mobileValid) return;
    setError("");

    setSubmitting(true);
    try {
      const budgetLabel = BUDGET_OPTIONS.find(b => b.value === budget)?.label ?? budget;
      const { lead } = await createLeadWithDedup({
        full_name: pilotForm ? name.trim() : "Traveler Enquiry",
        mobile_number: mobileValid,
        audience_type: "traveler",
        lead_source_page: "/for-travelers",
        lead_source_type: "traveler_emi_enquiry" as any,
        emi_flag: true,
        destination_type: destination.trim(),
        message: `Holiday EMI enquiry: ${destination.trim()}, budget ${budgetLabel}, travel month ${travelMonth}` + (amount ? `, selected trip ${formatINR(amount)}` : ""),
        metadata_json: {
          // This form always offers the optional choice. Saving never waits on messaging.
          website_whatsapp: whatsappChoice(new FormData(e.currentTarget), mobileValid, true),
          enquiry_destination: destination.trim(),
          enquiry_budget: budget,
          enquiry_budget_label: budgetLabel,
          ...(amount ? { enquiry_trip_amount: amount } : {}),
          enquiry_travel_month: travelMonth,
        },
      });

      trackEvent("traveler_emi_enquiry", {
        source_type: "traveler_emi_enquiry",
        audience_type: "traveler",
        destination: destination.trim(),
        budget,
      });

      setSavedId(lead.id);
      setSubmitted(true);
      setName("");
      setMobile("");
      setDestination("");
      setTravelMonth("");
      toast.success("Enquiry submitted! We'll reach out shortly.");
    } catch {
      setError("We couldn’t confirm your enquiry. Your details are still here. Please try again.");
      trackLeadFormError({
        form_context: "traveler_emi_enquiry",
        error_type: "submission_failed",
        audience_type: "traveler",
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div role="status" className="sk-reveal rounded-2xl border bg-card shadow-card p-6 text-center space-y-3">
        <div className="w-12 h-12 rounded-full bg-brand-green/10 flex items-center justify-center mx-auto">
          <CheckCircle2 size={24} className="text-brand-green" />
        </div>
        <h3 className="font-heading font-bold text-foreground text-lg">Enquiry received</h3>
        <p className="text-sm text-muted-foreground">
          Our team will review your holiday EMI options and reach out on your mobile number shortly.
        </p>
        <EnquiryChat leadId={savedId} topic="emi" />
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setSubmitted(false);
            setDestination("");
            setBudget(requested ? rangeFor(requested) : "");
            setTravelMonth("");
            setMobile("");
          }}
        >
          Submit another enquiry
        </Button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      data-clarity-mask="true"
      onFocusCapture={handleFormEngaged}
      className="rounded-2xl border bg-card shadow-card p-5 space-y-4"
    >
      <div className="space-y-1">
        <p className="text-xs font-semibold text-primary uppercase tracking-widest">
          {amount ? "Trip estimate" : "No quote yet?"}
        </p>
        <h3 className="font-heading font-bold text-foreground text-base sm:text-lg leading-snug">
          {amount ? "Ask about EMI for " + formatINR(amount) : "Planning a holiday? Check EMI options first."}
        </h3>
        <p className="text-xs text-muted-foreground">
          Share your destination and travel month so our team can call you about EMI options.
        </p>
      </div>

      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="emi-destination" className="text-xs font-medium flex items-center gap-1.5">
            <MapPin size={12} className="text-primary" /> Where are you going?
          </Label>
          <Input
            id="emi-destination"
            placeholder="e.g. Bali, Europe, Kashmir"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            maxLength={100}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="emi-budget" className="text-xs font-medium flex items-center gap-1.5">
            <IndianRupee size={12} className="text-primary" /> Approximate budget
          </Label>
          <Select value={budget} onValueChange={setBudget}>
            <SelectTrigger id="emi-budget">
              <SelectValue placeholder="Select budget range" />
            </SelectTrigger>
            <SelectContent>
              {BUDGET_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="emi-month" className="text-xs font-medium flex items-center gap-1.5">
            <CalendarDays size={12} className="text-primary" /> When do you want to travel?
          </Label>
          <Select value={travelMonth} onValueChange={setTravelMonth}>
            <SelectTrigger id="emi-month">
              <SelectValue placeholder="Select month" />
            </SelectTrigger>
            <SelectContent>
              {MONTHS.map((m) => (
                <SelectItem key={m} value={m}>{m}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {pilotForm && <div className="space-y-1.5">
          <Label htmlFor="emi-name" className="text-xs font-medium flex items-center gap-1.5">
            <UserRound size={12} aria-hidden="true" className="text-primary" /> Your name
          </Label>
          <Input id="emi-name" autoComplete="name" value={name} required maxLength={80}
            onChange={(e) => setName(e.target.value)} />
        </div>}

        <div className="space-y-1.5">
          <Label htmlFor="emi-mobile" className="text-xs font-medium flex items-center gap-1.5">
            <Phone size={12} className="text-primary" /> Mobile number
          </Label>
          <Input
            id="emi-mobile"
            type="tel"
            inputMode="numeric"
            placeholder="10-digit mobile number"
            value={mobile}
            autoComplete="tel"
            onChange={(e) => setMobile(e.target.value)}
            onBlur={() => {
              if (mobile.length > 0 && !mobileValid) {
                trackLeadFormError({
                  form_context: "traveler_emi_enquiry",
                  error_type: "invalid_mobile",
                  audience_type: "traveler",
                });
              }
            }}
            maxLength={24}
          />
          {mobile.length > 0 && !mobileValid && (
            <p className="text-[11px] text-destructive">Enter a valid 10-digit mobile number</p>
          )}
        </div>
      </div>

      <WhatsAppOptIn phone={mobile} busy={submitting} offered />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {!canSubmit && !submitting && <p role="status" className="text-xs text-muted-foreground">
        To continue, add {[
          pilotForm && !name.trim() && "your name", !destination.trim() && "your destination", !budget && "a budget",
          !travelMonth && "a travel month", !mobileValid && "a valid mobile number",
        ].filter(Boolean).join(", ")}.
      </p>}
      <Button type="submit" size="lg" className={submitting ? "w-full gap-2 sk-busy" : "w-full gap-2"} disabled={!canSubmit}>
        {submitting ? (
          <>
            <Loader2 size={16} className="animate-spin" /> Submitting...
          </>
        ) : (
          "Check My EMI Options"
        )}
      </Button>

      <p className="text-[10px] text-muted-foreground text-center">
        No spam. No credit score impact. We'll share indicative EMI options based on your trip details.
      </p>
    </form>
  );
};

export default TravelerEmiEnquiry;
