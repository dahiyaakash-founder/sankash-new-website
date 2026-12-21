import { EnquiryChat, WhatsAppOptIn } from "@/components/WhatsAppSupportLink";
import { whatsappChoice } from "@/lib/website-whatsapp";
/**
 * Audience-specific review logic.
 * Agent outputs must remain sales-enabling and must not weaken the quote.
 * Never say "your quote has room for reduction" or suggest lower pricing.
 */
import { indianMobile } from "@/lib/indian-mobile";
import { useState, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Upload,
  FileText,
  CheckCircle2,
  Lock,
  AlertCircle,
  ArrowRight,
  Loader2,
  XCircle,
  HelpCircle,
  Info,
  CreditCard,
  Shield,
  Wallet,
  ClipboardCheck,
} from "lucide-react";
import {
  validateFile,
  assessTravelConfidence,
  sampleAcceptedFiles,
  type ValidationErrorType,
} from "@/lib/upload-validation";
import { JourneyProgress } from "@/components/journey/Controls";
import {
  trackAgentQuoteUpload,
  trackQuoteAnalysisRequested,
  trackLeadFormOpen,
  trackLeadFormError,
  trackLeadSubmit,
} from "@/lib/analytics";
import { saveAgentQuoteReviewLead, type AgentQuoteReviewConfidence } from "@/lib/agent-quote-review-service";

type Stage = "upload" | "validating" | "results-medium" | "results-high" | "error";

/** Agent-specific insight cards — sales-led, commercial, never quote-weakening */
function buildAgentInsights() {
  return [
    {
      icon: CreditCard,
      label: "Compare instalment options",
      detail: "Check available terms and fees for the traveller",
    },
    {
      icon: Shield,
      label: "Check protection requirements",
      detail: "Review destination rules, policy terms and exclusions",
    },
    {
      icon: Wallet,
      label: "Compare payment methods",
      detail: "Confirm fees and settlement timing",
    },
    {
      icon: ClipboardCheck,
      label: "Request a commercial review",
      detail: "Login to unlock EMI fit, protection fit, and payment activation",
    },
  ];
}

const mediumConfidenceBullets = [
  "File selected for review",
  "Check EMI and protection options",
  "Login to unlock full commercial review",
];

const gatedInsights = [
  { label: "No Cost EMI options & tenure breakdown", detail: "Check lender eligibility and terms" },
  { label: "Protection products with revenue share", detail: "Cancellation + medical + baggage cover" },
  { label: "Settlement & collection plan", detail: "Settlement terms and reconciliation" },
  { label: "Full commercial activation plan", detail: "Finance fit, protection fit, and payment activation" },
];

const AGENT_LOGIN_URL = "https://app.sankash.in/agent/auth/login";

const ItineraryUploader = () => {
  const browse = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>("upload");
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [reviewConfidence, setReviewConfidence] = useState<AgentQuoteReviewConfidence | null>(null);
  const [fileName, setFileName] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorTitle, setErrorTitle] = useState("");
  const [errorBody, setErrorBody] = useState("");
  const [errorType, setErrorType] = useState<ValidationErrorType | null>(null);
  const [showSamples, setShowSamples] = useState(false);
  const [showLeadForm, setShowLeadForm] = useState(false);
  const [savedId, setSavedId] = useState("");
  const [leadSubmitted, setLeadSubmitted] = useState(false);
  const [leadSubmitting, setLeadSubmitting] = useState(false);
  const [leadName, setLeadName] = useState("");
  const [leadPhone, setLeadPhone] = useState("");
  const [leadEmail, setLeadEmail] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [leadError, setLeadError] = useState<string | null>(null);

  const openLeadCapture = useCallback(() => {
    setLeadError(null);
    setLeadSubmitted(false);
    setShowLeadForm(true);
    trackLeadFormOpen({
      form_context: "agent_quote_review",
      audience_type: "agent",
      cta_location: "agent_quote_preview_unlock",
    });
  }, []);

  const handleFile = useCallback(async (file: File) => {
    const validation = validateFile(file);
    if (!validation.valid) {
      setFileName(file.name);
      setErrorTitle(validation.errorTitle!);
      setErrorBody(validation.errorBody!);
      setErrorType(validation.errorType!);
      setStage("error");
      return;
    }

    setFileName(file.name);
    setUploadedFile(file);
    trackAgentQuoteUpload({ file_uploaded: true });
    setStage("validating");

    try {
      // Check local readability without submitting a lead or reading the whole file.
      await file.slice(0, 16).arrayBuffer?.();
    } catch {
      setErrorTitle("We couldn’t open this file");
      setErrorBody("Try downloading the document to this device and select it again.");
      setErrorType(null);
      setStage("error");
      return;
    }
    const result = assessTravelConfidence(file.name);
    if (result.confidence === "invalid") {
      setErrorTitle("This file does not look like a holiday quote or itinerary");
      setErrorBody("Check the file name and choose a quotation, itinerary or booking summary.");
      setErrorType("not-travel");
      setStage("error");
      return;
    }
    const confidence = result.confidence === "high" ? "high" : "medium";
    setReviewConfidence(confidence);
    setStage(confidence === "high" ? "results-high" : "results-medium");
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragOver(false);
      const file = e.dataTransfer.files?.[0];
      if (file) handleFile(file);
    },
    [handleFile]
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) handleFile(file);
    },
    [handleFile]
  );

  const reset = () => {
    setStage("upload");
    setFileName("");
    setUploadedFile(null);
    setReviewConfidence(null);
    setErrorTitle("");
    setErrorBody("");
    setErrorType(null);
    setShowSamples(false);
    setShowLeadForm(false);
    setLeadSubmitted(false);
    setLeadSubmitting(false);
    setLeadName("");
    setLeadPhone("");
    setLeadEmail("");
    setCompanyName("");
    setLeadError(null);
  };

  const handleLeadSubmit = useCallback(async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (leadSubmitting) return;
    if (!uploadedFile || !reviewConfidence) {
      setLeadError("Please upload the quote again before continuing.");
      trackLeadFormError({ form_context: "agent_quote_review", error_type: "missing_quote_file", audience_type: "agent" });
      return;
    }

    const fullName = leadName.trim();
    const phone = indianMobile(leadPhone);
    const email = leadEmail.trim();
    const company = companyName.trim();

    if (!fullName) {
      setLeadError("Please share your full name.");
      trackLeadFormError({ form_context: "agent_quote_review", error_type: "missing_name", audience_type: "agent" });
      return;
    }

    if (leadPhone.trim() && !phone) {
      setLeadError("Enter a 10-digit Indian mobile number, or clear the number and use your email.");
      return;
    }
    if (!phone && !email) {
      setLeadError("Share a mobile number or email so our team can follow up.");
      trackLeadFormError({ form_context: "agent_quote_review", error_type: "missing_contact_method", audience_type: "agent" });
      return;
    }

    setLeadSubmitting(true);
    setLeadError(null);

    try {
      trackQuoteAnalysisRequested({ audience_type: "agent" });
      const saved = await saveAgentQuoteReviewLead(uploadedFile, reviewConfidence, {
        full_name: fullName,
        mobile_number: phone || null,
        website_whatsapp: whatsappChoice(new FormData(event.currentTarget), phone || ""),
        email: email || null,
        company_name: company || null,
      });
      setSavedId(saved.id);
      setLeadSubmitted(true);
      trackLeadSubmit({
        form_context: "agent_quote_review",
        lead_source_type: "agent_quote_review",
        audience_type: "agent",
        cta_location: "agent_quote_preview_unlock",
        anonymous_to_contactable: true,
      });
    } catch (error) {
      console.error("Agent itinerary save failed:", error);
      setLeadError("We couldn’t confirm the request. Your details are still here. Please try again.");
      trackLeadFormError({ form_context: "agent_quote_review", error_type: "submission_failed", audience_type: "agent" });
    } finally {
      setLeadSubmitting(false);
    }
  }, [companyName, leadEmail, leadName, leadPhone, leadSubmitting, reviewConfidence, uploadedFile]);

  return (
    <div className="bg-card rounded-2xl border shadow-card overflow-hidden">
      {/* Transitions must not delay a fast result or a retry. */}
        {/* ── Upload ── */}
        {stage === "upload" && (
          <motion.div
            key="upload"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.3 }}
            className="p-6"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-4">
              <FileText size={14} className="text-primary" />
              Itinerary Review Tool
            </div>
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleDrop}
              className={`flex flex-col items-center justify-center gap-3 border-2 border-dashed rounded-xl p-8 cursor-pointer transition-all duration-200 ${
                isDragOver
                  ? "border-primary bg-accent/60"
                  : "border-border hover:border-primary/40 hover:bg-accent/30"
              }`}
            >
              <div className="w-12 h-12 rounded-xl bg-accent flex items-center justify-center">
                <Upload size={22} className="text-primary" />
              </div>
              <div className="text-center">
                <p className="font-heading font-bold text-sm text-foreground">
                  Drop an itinerary, quote, or screenshot
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  See EMI, protection, and collection opportunities for this booking
                </p>
              </div>
              <input
                ref={browse}
                type="file"
                className="hidden"
                accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                onChange={handleInputChange}
              />
              <Button type="button" variant="outline" size="sm" className="mt-1"
                onClick={e => {e.preventDefault(); browse.current?.click();}}>
                Browse Files
              </Button>
            </label>
            <div className="flex items-start gap-2 mt-3 px-1">
              <Info size={11} className="text-muted-foreground/50 shrink-0 mt-0.5" />
              <p className="text-[10px] text-muted-foreground/60 leading-relaxed">
                Accepted: PDF, JPG, PNG, DOC · Best results with itinerary, holiday quote, package summary, or booking confirmation · Max 10 MB
              </p>
            </div>
          </motion.div>
        )}

        {stage === "validating" && (
          <div key="validating" className="p-6"><JourneyProgress label="Checking your file…"/></div>
        )}

        {/* ── Error ── */}
        {stage === "error" && (
          <motion.div
            key="error"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.3 }}
            className="p-6"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-4">
              <FileText size={14} className="text-primary" />
              Upload Issue
            </div>
            <div className="flex flex-col items-center justify-center py-5 space-y-4 text-center">
              <div className="w-12 h-12 rounded-xl bg-destructive/10 flex items-center justify-center">
                <XCircle size={22} className="text-destructive" />
              </div>
              <div>
                <p className="font-heading font-bold text-sm text-foreground mb-1.5">
                  {errorTitle}
                </p>
                <p className="text-xs text-muted-foreground max-w-[300px] leading-relaxed">
                  {errorBody}
                </p>
              </div>
              {errorType === "not-travel" && (
                <div className="flex items-start gap-2 bg-accent/50 rounded-lg px-3 py-2 max-w-[320px]">
                  <AlertCircle size={12} className="text-muted-foreground shrink-0 mt-0.5" />
                  <p className="text-[11px] text-muted-foreground leading-relaxed text-left">
                    <span className="font-semibold">Why this failed:</span> We could not detect enough travel details such as destination, dates, itinerary, travellers, or package pricing.
                  </p>
                </div>
              )}
              {fileName && (
                <div className="bg-muted rounded-lg px-3 py-1.5 flex items-center gap-2 max-w-full">
                  <FileText size={12} className="text-muted-foreground shrink-0" />
                  <span className="text-[11px] text-muted-foreground truncate">{fileName}</span>
                </div>
              )}
              <div className="flex items-center gap-3 pt-1">
                <Button variant="outline" size="sm" onClick={reset}>
                  Upload another file
                </Button>
                <button
                  onClick={() => setShowSamples(!showSamples)}
                  className="inline-flex items-center gap-1 text-[11px] text-primary hover:text-primary/80 transition-colors font-medium"
                >
                  <HelpCircle size={11} />
                  {errorType === "unreadable" ? "View upload tips" : "See accepted files"}
                </button>
              </div>

              <AnimatePresence>
                {showSamples && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.2 }}
                    className="w-full overflow-hidden"
                  >
                    <div className="bg-accent/50 rounded-lg p-3 text-left space-y-1.5 mt-1">
                      <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                        Accepted examples
                      </p>
                      {sampleAcceptedFiles.map((sample) => (
                        <div key={sample} className="flex items-center gap-2">
                          <CheckCircle2 size={10} className="text-primary shrink-0" />
                          <span className="text-[11px] text-muted-foreground">{sample}</span>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        )}

        {/* ── Medium Confidence Results (Agent) ── */}
        {stage === "results-medium" && (
          <motion.div
            key="results-medium"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.3 }}
            className="p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                <FileText size={14} className="text-primary" />
                Commercial Review Preview
              </div>
              <button
                onClick={reset}
                className="text-[11px] text-muted-foreground hover:text-foreground transition-colors underline-offset-2 hover:underline"
              >
                Upload another file
              </button>
            </div>

            <div className="bg-muted rounded-lg px-3 py-2 flex items-center gap-2">
              <FileText size={14} className="text-muted-foreground shrink-0" />
              <span className="text-xs text-foreground font-medium truncate">{fileName}</span>
              <span className="text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 px-2 py-0.5 rounded-full ml-auto shrink-0">
                Preview
              </span>
            </div>

            <div className="space-y-3">
              <div>
                <p className="font-heading font-bold text-sm text-foreground mb-1">
                  Your file is ready to submit
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  This preview checks the file name and format only. Add your details to request a review of the contents.
                </p>
              </div>

              <div className="space-y-2">
                {mediumConfidenceBullets.map((bullet, i) => (
                  <motion.div
                    key={bullet}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: i * 0.12, duration: 0.3 }}
                    className="flex items-center gap-2.5 p-2.5 rounded-lg bg-accent/40"
                  >
                    <CheckCircle2 size={14} className="text-primary shrink-0" />
                    <p className="text-sm text-foreground">{bullet}</p>
                  </motion.div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 space-y-2.5">
              <p className="text-[11px] font-semibold text-primary uppercase tracking-wider">
                Next step — required
              </p>
              <p className="text-xs text-foreground leading-relaxed">
                Share your name and contact so this quote becomes a real review request you can act on.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" className="gap-1.5" onClick={openLeadCapture}>
                  Unlock full review <ArrowRight size={14} />
                </Button>
                <Button variant="ghost" size="sm" onClick={reset}>
                  Upload another file
                </Button>
              </div>
            </div>
          </motion.div>
        )}

        {/* ── High Confidence Results (Agent) ── */}
        {stage === "results-high" && (
          <motion.div
            key="results-high"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.3 }}
            className="p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                <FileText size={14} className="text-primary" />
                Commercial Review Preview
              </div>
              <button
                onClick={reset}
                className="text-[11px] text-muted-foreground hover:text-foreground transition-colors underline-offset-2 hover:underline"
              >
                Upload another quote
              </button>
            </div>

            <div className="bg-muted rounded-lg px-3 py-2 flex items-center gap-2">
              <FileText size={14} className="text-muted-foreground shrink-0" />
              <span className="text-xs text-foreground font-medium truncate">{fileName}</span>
              <span className="text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300 px-2 py-0.5 rounded-full ml-auto shrink-0">
                Preview
              </span>
            </div>

            <p className="text-xs text-muted-foreground">This preview checks the file name and format only. Submit your quote to request a review of its contents.</p>
            <div className="space-y-2">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                What to check
              </p>
              {buildAgentInsights().map((insight, i) => {
                const Icon = insight.icon;
                return (
                  <motion.div
                    key={insight.label}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: i * 0.12, duration: 0.3 }}
                    className="flex items-start gap-2.5 p-2.5 sm:p-3 rounded-lg bg-accent/40"
                  >
                    <Icon size={15} className="text-primary shrink-0 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs sm:text-sm font-medium text-foreground leading-snug">{insight.label}</p>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">{insight.detail}</p>
                    </div>
                  </motion.div>
                );
              })}
               <p className="text-[10px] text-muted-foreground/60 italic px-1">
                Preview only. Login to access detailed EMI, insurance, and payment activation.
              </p>
            </div>

            {/* Unlock detailed review — behind agent login */}
            <div className="relative">
              <div className="space-y-2">
                <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                  Full Commercial Review
                </p>
                <div className="space-y-2 select-none" style={{ filter: "blur(4px)" }} aria-hidden>
                  {gatedInsights.map((item) => (
                    <div
                      key={item.label}
                      className="flex items-start gap-2.5 p-2.5 sm:p-3 rounded-lg bg-accent/40"
                    >
                      <CheckCircle2 size={15} className="text-primary shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs sm:text-sm font-medium text-foreground leading-snug">{item.label}</p>
                        <p className="text-[11px] text-muted-foreground leading-relaxed">{item.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="absolute inset-0 flex flex-col items-center justify-center bg-card/60 backdrop-blur-[2px] rounded-xl px-4">
                <Lock size={18} className="text-primary mb-2" />
                 <p className="font-heading font-bold text-xs sm:text-sm text-foreground mb-1 text-center">
                   Unlock detailed commercial review
                 </p>
                 <p className="text-[11px] text-muted-foreground mb-3 text-center max-w-[280px] leading-relaxed">
                   Login to access EMI fit, protection fit, and payment activation for this itinerary
                </p>
                <Button size="sm" className="gap-1.5" onClick={openLeadCapture}>
                  Share details to unlock <ArrowRight size={14} />
                </Button>
              </div>
            </div>
          </motion.div>
        )}
      <Dialog open={showLeadForm} onOpenChange={open => { if (!leadSubmitting) setShowLeadForm(open); }}>
        <DialogContent className="sm:max-w-md p-0 max-h-[90dvh] overflow-y-auto">
          {leadSubmitted ? (
            <div className="p-6">
              <div className="flex flex-col items-center py-4 space-y-3 text-center">
                <div className="w-12 h-12 rounded-full bg-brand-green/10 flex items-center justify-center">
                  <CheckCircle2 size={24} className="text-brand-green" />
                </div>
                <div className="space-y-1">
                  <DialogTitle className="font-heading text-base">Review request saved</DialogTitle>
                  <p className="text-sm text-muted-foreground max-w-xs">
                    This itinerary is now attached to a real contact. Continue to the agent portal to access the full commercial review.
                  </p>
                </div>
                <EnquiryChat leadId={savedId} topic="agent" />
                <div className="flex flex-col sm:flex-row gap-2 w-full pt-2">
                  <a href={AGENT_LOGIN_URL} target="_blank" rel="noopener noreferrer" className="flex-1">
                    <Button className="w-full gap-1.5">
                      Continue to Agent Login <ArrowRight size={14} />
                    </Button>
                  </a>
                  <Button variant="outline" onClick={() => setShowLeadForm(false)}>
                    Close
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="bg-gradient-to-b from-primary/5 to-transparent px-6 pt-6 pb-4 border-b">
                <div className="flex items-center gap-2 mb-1.5">
                  <Lock size={12} className="text-primary" />
                  <p className="text-[10px] font-bold uppercase tracking-widest text-primary">
                    Required to unlock
                  </p>
                </div>
                <DialogTitle className="font-heading text-lg leading-tight">
                  Unlock the full commercial review
                </DialogTitle>
                <DialogDescription className="text-xs mt-1.5 leading-relaxed">
                  Tell us how to reach you about this quote.
                </DialogDescription>
                <ul className="mt-3 space-y-1.5">
                  <li className="flex items-start gap-2 text-[12px] text-foreground">
                    <CheckCircle2 size={13} className="text-primary shrink-0 mt-0.5" />
                    <span>EMI fit, protection fit, and PG activation for this itinerary</span>
                  </li>
                  <li className="flex items-start gap-2 text-[12px] text-foreground">
                    <CheckCircle2 size={13} className="text-primary shrink-0 mt-0.5" />
                    <span>Saved to your agent workflow for follow-up</span>
                  </li>
                  <li className="flex items-start gap-2 text-[12px] text-foreground">
                    <CheckCircle2 size={13} className="text-primary shrink-0 mt-0.5" />
                    <span>Request a review from a SanKash commercial advisor</span>
                  </li>
                </ul>
              </div>
              <form data-clarity-mask="true" onSubmit={handleLeadSubmit} className="px-6 py-5 space-y-3.5">
                <div className="space-y-1.5">
                  <label htmlFor="a-lead-name" className="text-xs font-semibold text-foreground">
                    Full name <span className="text-destructive">*</span>
                  </label>
                  <Input
                    id="a-lead-name"
                    placeholder="Your full name"
                    value={leadName}
                    onChange={(e) => setLeadName(e.target.value)}
                    required
                    maxLength={100}
                    autoComplete="name"
                    className="h-11"
                  />
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="a-lead-phone" className="text-xs font-semibold text-foreground">
                      Mobile <span className="text-muted-foreground font-normal">(or email)</span>
                    </label>
                    <Input
                      id="a-lead-phone"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel"
                      placeholder="10-digit mobile"
                      value={leadPhone}
                      onChange={(e) => setLeadPhone(e.target.value)}
                      maxLength={20}
                      className="h-11"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="a-lead-email" className="text-xs font-semibold text-foreground">
                      Work email
                    </label>
                    <Input
                      id="a-lead-email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@agency.com"
                      value={leadEmail}
                      onChange={(e) => setLeadEmail(e.target.value)}
                      maxLength={255}
                      className="h-11"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="a-lead-company" className="text-xs font-semibold text-foreground">
                    Agency name <span className="text-muted-foreground font-normal">(optional)</span>
                  </label>
                  <Input
                    id="a-lead-company"
                    placeholder="Your travel agency"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    maxLength={150}
                    autoComplete="organization"
                    className="h-11"
                  />
                </div>
                {leadError && <p role="alert" className="text-xs text-destructive font-medium">{leadError}</p>}
                <p className="text-[11px] text-muted-foreground">
                  Mobile or email required. We use it to attach this review to your workflow — not for marketing.
                </p>
                <WhatsAppOptIn phone={leadPhone} busy={leadSubmitting} />
                <Button type="submit" size="lg" className={leadSubmitting ? "w-full gap-2 h-12 sk-busy" : "w-full gap-2 h-12 sk-press"} disabled={leadSubmitting}>
                  {leadSubmitting ? (
                    <><Loader2 size={14} className="animate-spin" /> Saving…</>
                  ) : (
                    <>Unlock full review <ArrowRight size={14} /></>
                  )}
                </Button>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ItineraryUploader;
