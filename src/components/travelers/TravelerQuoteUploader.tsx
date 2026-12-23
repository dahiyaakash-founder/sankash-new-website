import { EnquiryChat, WhatsAppOptIn } from "@/components/WhatsAppSupportLink";
import { whatsappChoice } from "@/lib/website-whatsapp";
import { indianMobile } from "@/lib/indian-mobile";
import { FileDeck, type ReviewAnswers } from "@/components/journey/QuoteExperience";
import { JourneyProgress } from "@/components/journey/Controls";
import type { FileInput } from "@/lib/itinerary-analysis-service";
/**
 * Multi-file traveler quote uploader — supports up to 5 files (PDFs, screenshots, images).
 * All files are processed together as one itinerary session via the unified vision pipeline.
 * Results are shown via TravelerAnalysisResults with partial extraction support.
 */
import { useState, useCallback, useRef, useMemo, useLayoutEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import {
  Upload,
  FileText,
  CheckCircle2,
  ArrowRight,
  Loader2,
  Phone,
  XCircle,
  HelpCircle,
  Info,
  AlertCircle,
  Plus,
} from "lucide-react";
import {
  validateFile,
  sampleAcceptedFiles,
  type ValidationErrorType,
} from "@/lib/upload-validation";
import {
  trackTravelerQuoteUpload,
  trackTravelerUnlockSubmit,
  trackQuoteAnalysisRequested,
  trackLeadFormOpen,
  trackLeadFormError,
  trackItineraryUploadSuccess,
  trackItineraryPreviewShown,
  trackItineraryUnlockOpen,
  type LeadFormContext,
} from "@/lib/analytics";

/** Maps the in-component capture context to the canonical analytics context. */
const LEAD_FORM_CONTEXT_MAP: Record<string, LeadFormContext> = {
  unlock_review: "traveler_quote_unlock",
  refine_trip: "traveler_refine_trip",
  manual_review: "traveler_manual_review",
};
import { buildTravelerIntentSnapshot, markTravelerIntentSignal } from "@/lib/traveler-intent-session";
import { captureTravelerContact } from "@/lib/traveler-contact-service";

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ItineraryAnalysis } from "@/lib/itinerary-analysis-service";
import TravelerAnalysisResults, { buildQuoteReviewRecoveryState } from "./TravelerAnalysisResults";
import QuoteEstimate from "@/components/journey/QuoteEstimate";
import { readQuoteTotal } from "@/lib/quote-estimate";

const MAX_FILES = 5;

type Stage = "upload" | "analyzing" | "results" | "error";
type LeadCaptureContext = "unlock_review" | "refine_trip" | "manual_review";

const TravelerQuoteUploader = () => {
  const [stage, setStage] = useState<Stage>("upload");
  const [files, setFiles] = useState<File[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [errorTitle, setErrorTitle] = useState("");
  const [errorBody, setErrorBody] = useState("");
  const [errorType, setErrorType] = useState<ValidationErrorType | null>(null);
  const [showSamples, setShowSamples] = useState(false);
  const [showLeadForm, setShowLeadForm] = useState(false);
  const [leadSubmitted, setLeadSubmitted] = useState(false);
  const [leadName, setLeadName] = useState("");
  const [leadPhone, setLeadPhone] = useState("");
  const [leadEmail, setLeadEmail] = useState("");
  const [analysisResult, setAnalysisResult] = useState<ItineraryAnalysis | null>(null);
  const [analysisProgress, setAnalysisProgress] = useState("");
  const [readyCount,setReadyCount] = useState<number>();
  const [reviewAnswers,setReviewAnswers] = useState<ReviewAnswers>({});
  const [notice,setNotice] = useState("");
  const review = useRef<HTMLDivElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const [reviewRevision, setReviewRevision] = useState(0);
  // Bumped on every explicit new review so the monthly-cost estimate starts empty.
  const [reviewId, setReviewId] = useState(0);
  useLayoutEffect(() => {
    if (notice) {
      alertRef.current?.scrollIntoView?.({ block: "center" });
    } else if (stage === "results" || stage === "error") {
      review.current?.scrollIntoView?.({ block: "start" });
    }
  }, [stage, notice, reviewRevision]);
  const [needsDocuments, setNeedsDocuments] = useState(false);
  const sources = useRef<FileInput[]>([]);
  const [currentLeadId, setCurrentLeadId] = useState<string | null>(null);
  const [contactCaptured, setContactCaptured] = useState(false);
  const [leadCaptureContext, setLeadCaptureContext] = useState<LeadCaptureContext>("unlock_review");
  const [pendingAdditionalFiles, setPendingAdditionalFiles] = useState<File[]>([]);
  const [isReanalyzing, setIsReanalyzing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addFiles = useCallback((newFiles: File[]) => {
    setNotice("");
    if (files.length+newFiles.length > MAX_FILES) {
      setNotice("Choose up to five files in total. Your existing selection is still here.");
      return;
    }
    const validated: File[] = [];
    for (const file of newFiles) {
      const validation = validateFile(file);
      if (!validation.valid) {
        if (files.length) {
          setNotice(validation.errorBody ?? "Check the selected files.");
          return;
        }
        setErrorTitle(validation.errorTitle!);
        setErrorBody(validation.errorBody!);
        setErrorType(validation.errorType!);
        setStage("error");
        return;
      }
      validated.push(file);
    }
    setFiles(prev => [...prev, ...validated]);
  }, [files.length]);

  const openLeadCapture = useCallback((context: LeadCaptureContext) => {
    setLeadCaptureContext(context);
    setLeadError(null);
    setPhoneError(null);
    setLeadSubmitted(false);
    setShowLeadForm(true);
    const formContext = LEAD_FORM_CONTEXT_MAP[context] ?? "traveler_quote_unlock";
    trackLeadFormOpen({ form_context: formContext, cta_location: `traveler_uploader_${context}` });
    trackItineraryUnlockOpen({ form_context: formContext, cta_location: `traveler_uploader_${context}` });
  }, []);

  /** Start analysis — uploads all files and triggers the unified pipeline */
  const startAnalysis = useCallback(async () => {
    if (files.length === 0) return;
    setStage("analyzing");
    setNotice("");
    setReadyCount(undefined);
    setAnalysisProgress("Preparing your trip details…");
    markTravelerIntentSignal("started_quote_upload");
    trackTravelerQuoteUpload({ file_uploaded: true });
    trackQuoteAnalysisRequested({ audience_type: "traveler" });

    try {
      const { createLeadWithDedup, uploadQuoteFile } = await import("@/lib/leads-service");
      const { uploadLeadAttachment, attachmentRef } = await import("@/lib/attachments-service");
      const { logLeadCreated } = await import("@/lib/activity-service");
      const { triggerItineraryAnalysis } = await import("@/lib/itinerary-analysis-service");

      // Upload first file as the quote file
      setAnalysisProgress("Securing your trip details…");
      const uploaded = await uploadQuoteFile(files[0]);

      // Create lead
      const { lead } = await createLeadWithDedup({
        full_name: "Traveler (anonymous)",
        lead_source_page: "for-travelers",
        lead_source_type: "itinerary_upload",
        audience_type: "traveler",
        quote_file_name: files.map(f => f.name).join(", "),
        quote_file_url: uploaded.url,
        metadata_json: {
          upload_only: true,
          anonymous_intent: true,
          lead_capture_classification: "anonymous_upload",
          requires_mobile_for_next_step: true,
          file_count: files.length,
          traveler_intent_session: buildTravelerIntentSnapshot({
            context: "initial_upload",
            file_count: files.length,
          }),
        },
      });

      if (!lead?.id) throw new Error("Lead creation failed");
      setCurrentLeadId(lead.id);
      setContactCaptured(false);


      // Only registered attachments may be submitted for analysis.
      setReadyCount(0);
      setAnalysisProgress("Organising your holiday details…");
      const fileInputs: FileInput[] = [];
      const accepted: File[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          const attachment = await uploadLeadAttachment(file, lead.id, { sourceType: "itinerary_upload" });
          fileInputs.push({ file_url: attachmentRef(attachment.id), file_name: file.name });
          accepted.push(file);
        } catch (err) {
          console.warn(`Failed to upload file ${i + 1}:`, err);
          // The separate quote copy is for staff review only.
        }
        setReadyCount(fileInputs.length);
      }
      sources.current = fileInputs;
      if (!fileInputs.length) {
        // Keep the original enquiry and show the callback path.
        setAnalysisResult(null);
        setReadyCount(undefined);
        setNotice("Our team can check your uploaded quote with you.");
        setStage("results");
        return;
      }
      if (fileInputs.length < files.length) {
        setFiles(accepted);
        setNotice("Only " + fileInputs.length + " of " + files.length + " files reached the review. Please add the missing pages.");
      }
      trackItineraryUploadSuccess({ file_count: fileInputs.length });

      await logLeadCreated(lead.id, "for-travelers").catch(() => {});

      // Trigger unified AI analysis
      setReadyCount(undefined);
      setAnalysisProgress("Reviewing your holiday plan…");
      const analysis = await triggerItineraryAnalysis({
        lead_id: lead.id,
        files: fileInputs,
        audience_type: "traveler",
      }).catch((err) => {
        console.warn("Analysis failed (non-blocking):", err);
        return null;
      });

      // Determine confidence from analysis result or default to medium
      setAnalysisResult(analysis);
      setStage("results");
      trackItineraryPreviewShown({
        parsing_confidence: analysis?.parsing_confidence ?? "unknown",
        contact_captured: false,
      });
    } catch (err) {
      console.error("Upload/analysis error:", err);
      setErrorTitle("We couldn't complete the automatic review");
      setErrorBody("Your trip details may still be usable. Share your mobile number and our team will continue the review with you on WhatsApp or call.");
      setErrorType(null);
      setStage("error");
    }
  }, [files]);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragOver(false);
      const dropped = Array.from(e.dataTransfer.files);
      if (dropped.length > 0) addFiles(dropped);
    },
    [addFiles]
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = Array.from(e.target.files ?? []);
      if (selected.length > 0) addFiles(selected);
      // Reset input so same file can be added again
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    [addFiles]
  );

  const reset = () => {
    setStage("upload");
    setNeedsDocuments(false);
    setFiles([]);
    setErrorTitle("");
    setErrorBody("");
    setErrorType(null);
    setShowSamples(false);
    setShowLeadForm(false);
    setLeadSubmitted(false);
    setLeadName("");
    setLeadPhone("");
    setLeadEmail("");
    setAnalysisResult(null);
    setAnalysisProgress("");
    setReadyCount(undefined);
    setNotice("");
    setReviewAnswers({});
    sources.current=[];
    setCurrentLeadId(null);
    setContactCaptured(false);
    setLeadCaptureContext("unlock_review");
    setPendingAdditionalFiles([]);
    setIsReanalyzing(false);
    setReviewId(n => n + 1);
    sessionStorage.removeItem("traveler_quote_session");
  };

  /** Add more files to existing analysis and re-trigger */
  const performAddMoreFiles = useCallback(async (newFiles: File[]) => {
    if (!currentLeadId) return;
    setNotice("");
    setIsReanalyzing(true);
    markTravelerIntentSignal("added_more_files");
    try {
      const { uploadLeadAttachment, attachmentRef } = await import("@/lib/attachments-service");
      const { triggerItineraryAnalysis } = await import("@/lib/itinerary-analysis-service");

      const fileInputs: { file_url: string; file_name: string }[] = [];

      const accepted: File[] = [];
      // Upload new files as attachments
      for (const file of newFiles) {
        try {
          const attachment = await uploadLeadAttachment(file, currentLeadId, { sourceType: "itinerary_upload" });
          fileInputs.push({ file_url: attachmentRef(attachment.id), file_name: file.name });
          accepted.push(file);
        } catch (err) {
          console.warn("Failed to upload additional file:", err);
        }
      }

      if (fileInputs.length === 0) throw new Error("No files uploaded");

      const combined = [...sources.current, ...fileInputs];
      const result = await triggerItineraryAnalysis({
        lead_id: currentLeadId,
        files: combined,
        audience_type: "traveler",
      });
      if (!result) throw new Error("Missing re-analysis");
      sources.current = combined;
      if(accepted.length!==newFiles.length) setNotice("A page could not be read. Check your review before continuing.");
      setAnalysisResult(result);
      setReviewRevision(n => n + 1);
      setFiles(prev => [...prev, ...accepted]);
    } catch {
      setNotice("Your previous review is still here. Please try adding your files again.");
    } finally {
      setIsReanalyzing(false);
    }
  }, [currentLeadId]);

  const handleAddMoreFiles = useCallback(async (newFiles: File[]) => {
    if (sources.current.length+newFiles.length>MAX_FILES) {
      setNotice("Each review supports five files in total. Start over to replace pages.");
      return;
    }
    if (newFiles.some(file=>!validateFile(file).valid)) {
      setNotice("Choose a supported file up to 10 MB.");
      return;
    }
    if (!contactCaptured) {
      setPendingAdditionalFiles(newFiles);
      openLeadCapture("refine_trip");
      return;
    }

    await performAddMoreFiles(newFiles);
  }, [contactCaptured, openLeadCapture, performAddMoreFiles]);

  const [leadSubmitting, setLeadSubmitting] = useState(false);
  const [leadError, setLeadError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);

  const handleLeadSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if(leadSubmitting) return;
    const analyticsFormContext = LEAD_FORM_CONTEXT_MAP[leadCaptureContext] ?? "traveler_quote_unlock";
    if (!leadName.trim() || !leadPhone.trim()) {
      setLeadError("Enter your name and mobile number to continue.");
      trackLeadFormError({
        form_context: analyticsFormContext,
        error_type: !leadName.trim() ? "missing_name" : "missing_mobile",
        audience_type: "traveler",
      });
      return;
    }
    const normalizedPhone = indianMobile(leadPhone);
    if (!normalizedPhone) {
      setPhoneError("Enter a valid 10-digit Indian mobile number.");
      trackLeadFormError({
        form_context: analyticsFormContext,
        error_type: "invalid_mobile",
        audience_type: "traveler",
      });
      return;
    }
    setPhoneError(null);
    const choice = whatsappChoice(new FormData(e.currentTarget), normalizedPhone);
    setLeadSubmitting(true);
    setLeadError(null);
    markTravelerIntentSignal("submitted_contact_details");
    try {
      const { createLeadWithDedup, uploadQuoteFile } = await import("@/lib/leads-service");
      const { uploadLeadAttachment } = await import("@/lib/attachments-service");
      const { logLeadCreated } = await import("@/lib/activity-service");

      if (currentLeadId) {
        await captureTravelerContact({
          lead_id: currentLeadId,
          full_name: leadName.trim(),
          mobile_number: normalizedPhone,
          website_whatsapp: choice,
          email: leadEmail.trim() || null,
          intent_snapshot: {
            ...buildTravelerIntentSnapshot({
              context: "contact_capture",
              current_lead_id: currentLeadId,
              file_count: files.length,
            }),
            review_answers: reviewAnswers,
          },
        });

        setContactCaptured(true);
        trackTravelerUnlockSubmit({
          form_context: analyticsFormContext,
          lead_source_type: "itinerary_upload",
          anonymous_to_contactable: true,
        });
        if (pendingAdditionalFiles.length > 0) {
          setShowLeadForm(false);
          const queuedFiles = [...pendingAdditionalFiles];
          setPendingAdditionalFiles([]);
          await performAddMoreFiles(queuedFiles);
        } else {
          setLeadSubmitted(true);
        }
        return;
      }

      let quoteFileUrl: string | null = null;
      if (files.length > 0) {
        // Manual review is also offered after an upload failure. A repeat
        // failure must not strand someone who has asked for a callback.
        const uploaded = await uploadQuoteFile(files[0]).catch(() => null);
        quoteFileUrl = uploaded?.url ?? null;
      }

      const { lead, isDuplicate } = await createLeadWithDedup({
        full_name: leadName.trim(),
        mobile_number: normalizedPhone,
        email: leadEmail.trim() || null,
        lead_source_page: "for-travelers",
        lead_source_type: "traveler_quote_unlock",
        audience_type: "traveler",
        quote_file_name: files.map(f => f.name).join(", "),
        quote_file_url: quoteFileUrl,
        ...(!quoteFileUrl && files.length ? { message: "Please request the trip documents during the callback. File upload failed." } : {}),
        metadata_json: {
          website_whatsapp: choice,
          confidence: analysisResult?.parsing_confidence ?? "medium",
          ...(!quoteFileUrl && files.length ? { request_trip_documents: true } : {}),
          anonymous_intent: false,
          lead_capture_classification: "actionable_lead",
          requires_mobile_for_next_step: false,
          file_count: files.length,
          traveler_intent_session: buildTravelerIntentSnapshot({
            context: "contact_capture",
            file_count: files.length,
          }),
        },
      });

      if (files.length > 0 && quoteFileUrl && lead?.id) {
        for (const file of files) {
          await uploadLeadAttachment(file, lead.id, { sourceType: "traveler_quote_unlock" }).catch(() => {});
        }
        if (!isDuplicate) await logLeadCreated(lead.id, "for-travelers").catch(() => {});
      }

      setCurrentLeadId(lead.id);
      setNeedsDocuments(!quoteFileUrl && files.length > 0);
      setContactCaptured(true);
      trackTravelerUnlockSubmit({
        form_context: analyticsFormContext,
        lead_source_type: "traveler_quote_unlock",
        anonymous_to_contactable: false,
      });
      setLeadSubmitted(true);
    } catch (err: any) {
      console.error("Lead creation failed:", err);
      setLeadError(err?.context?.status === 403
        ? "This review session has ended. Start a new review or ask our team to call you."
        : "We couldn’t confirm your request. Try again or contact our team.");
      trackLeadFormError({
        form_context: analyticsFormContext,
        error_type: "submission_failed",
        audience_type: "traveler",
      });
    } finally {
      setLeadSubmitting(false);
    }
  };

  const leadCaptureCopy = useMemo(() => {
    switch (leadCaptureContext) {
      case "refine_trip":
        return {
          eyebrow: "One quick step",
          title: leadSubmitted ? "We've got your update" : "Refine this trip with our team",
          description: leadSubmitted
            ? "We’ve saved your details and preferences. Our team will follow up."
            : "Share your mobile number for help refining this trip.",
          button: "Save my preferences",
          benefits: [
            "Pick up the next round on WhatsApp",
            "Get EMI options if they fit your trip",
            "A real travel advisor stays in the loop",
          ],
        };
      case "manual_review":
        return {
          eyebrow: "Hand this to a human",
          title: leadSubmitted ? "We've got it" : "Let our team continue from here",
          description: leadSubmitted
            ? "Your details are saved. A travel advisor will follow up."
            : "Share your number so an advisor can help with anything the automatic review missed.",
          button: "Request a review",
          benefits: [
            "A travel advisor reviews your trip in person",
            "You can also chat with us on WhatsApp",
            "Free, no booking required",
          ],
        };
      case "unlock_review":
      default:
        return {
          eyebrow: "Request full review",
          title: leadSubmitted ? "Your full review is on the way" : "Get your full trip review",
          description: leadSubmitted
            ? "Your details are saved. We’ll get in touch about your review."
            : "Add your mobile to request the review and explore EMI options.",
          button: "Request my full review",
          benefits: [
            "See the full trip review, not just a preview",
            "Continue the conversation on WhatsApp",
            "Get EMI options tailored to this trip",
          ],
        };
    }
  }, [leadCaptureContext, leadSubmitted]);

  return (
    <>
      {notice && <p ref={alertRef} role="alert" className="rounded-lg p-3 mb-2 bg-amber-50 text-amber-900 text-sm">{notice}</p>}
      <div ref={review} className="scroll-mt-24 bg-card rounded-2xl border shadow-card overflow-clip">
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
                Holiday Quote Review
              </div>
              <label
                onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={handleDrop}
                className={`flex flex-col items-center justify-center gap-3 border-2 border-dashed rounded-xl p-6 cursor-pointer transition-all duration-200 ${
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
                    Drop your travel quote, itinerary, or screenshots
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Share up to {MAX_FILES} items — we'll build one clear review of your trip
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                  multiple
                  onChange={handleInputChange}
                />
               <Button variant="outline" size="sm" type="button" onClick={e=>{e.preventDefault();fileInputRef.current?.click();}} className="mt-1">
                  Choose from device
                </Button>
              </label>

              {/* File list */}
              {files.length > 0 && (
                <div className="mt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                      {files.length} {files.length > 1 ? "items" : "item"} ready for review
                    </p>
                    {files.length < MAX_FILES && (
                      <button
                        onClick={(e) => { e.preventDefault(); fileInputRef.current?.click(); }}
                        className="inline-flex items-center gap-1 text-[11px] text-primary hover:text-primary/80 font-medium"
                      >
                        <Plus size={11} /> Add more
                      </button>
                    )}
                  </div>
                  <FileDeck files={files} change={setFiles}/>
                  <Button size="sm" className="sk-press w-full gap-1.5 mt-2" onClick={startAnalysis}>
                    <ArrowRight size={14} /> Review my trip
                  </Button>
                </div>
              )}

              <div className="flex items-start gap-2 mt-3 px-1">
                <Info size={11} className="text-muted-foreground/50 shrink-0 mt-0.5" />
                <p className="text-[10px] text-muted-foreground/60 leading-relaxed">
                  PDF, JPG, PNG, DOC · Up to {MAX_FILES} items · Screenshots from WhatsApp or travel apps work too · Max 10 MB each
                </p>
              </div>
            </motion.div>
          )}

          {/* ── Analyzing ── */}
          {stage === "analyzing" && (
            <motion.div
              key="analyzing"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3 }}
              className="p-6"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-6">
                <FileText size={14} className="text-primary" />
                Reviewing Your Holiday
              </div>
              <JourneyProgress label={analysisProgress}
                done={readyCount}
                total={files.length}/>
            </motion.div>
          )}

          {/* ── Error ── */}
          {stage === "error" && contactCaptured && (
            <div className="p-6 space-y-3">
              <p role="status" className="text-sm font-semibold">Review requested. Your contact details are saved.</p>
              {needsDocuments && <p className="text-xs">Please share your trip files when our team gets in touch.</p>}
              <Button variant="outline" size="sm" onClick={reset}>Start a new review</Button>
            </div>
          )}
          {stage === "error" && !contactCaptured && (
            <motion.div
              key="error"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.3 }}
              className="p-6"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-4">
                <FileText size={14} className="text-primary" />
                We Hit a Snag
              </div>
              <div className="flex flex-col items-center justify-center py-5 space-y-4 text-center">
                <div className="w-12 h-12 rounded-xl bg-destructive/10 flex items-center justify-center">
                  <XCircle size={22} className="text-destructive" />
                </div>
                <div>
                  <p className="font-heading font-bold text-sm text-foreground mb-1.5">{errorTitle}</p>
                  <p className="text-xs text-muted-foreground max-w-[300px] leading-relaxed">{errorBody}</p>
                </div>
                {errorType === "not-travel" && (
                  <div className="flex items-start gap-2 bg-accent/50 rounded-lg px-3 py-2 max-w-[320px]">
                    <AlertCircle size={12} className="text-muted-foreground shrink-0 mt-0.5" />
                    <p className="text-[11px] text-muted-foreground leading-relaxed text-left">
                      <span className="font-semibold">What happened:</span> We couldn't find enough trip information to work with.
                    </p>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                  {files.length > 0 && (
                    <Button size="sm" className="gap-1.5" onClick={() => openLeadCapture("manual_review")}>
                      <Phone size={13} /> Continue with our team
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={files.length ? () => setStage("upload") : reset}>
                    Try again
                  </Button>
                  <button
                    onClick={() => setShowSamples(!showSamples)}
                    className="inline-flex items-center gap-1 text-[11px] text-primary hover:text-primary/80 transition-colors font-medium"
                  >
                    <HelpCircle size={11} /> What can I share?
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
                        <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">Accepted examples</p>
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

          {contactCaptured && currentLeadId && !showLeadForm && (stage === "results" || stage === "error") && (
            <EnquiryChat leadId={currentLeadId} topic="quote" />
          )}
          {/* ── Results (partial extraction) ── */}
          {stage === "results" && (
            <TravelerAnalysisResults
              key="results"
              analysis={analysisResult}
              files={files}
              answers={reviewAnswers}
              onAnswers={setReviewAnswers}
              captured={contactCaptured}
              onUnlock={() => {
                if (contactCaptured) {setLeadSubmitted(true);setShowLeadForm(true);}
                else openLeadCapture(Object.keys(reviewAnswers).length ? "refine_trip" : "unlock_review");
              }}
              onAddMore={handleAddMoreFiles}
              onReanalyze={() => {}}
              onReset={isReanalyzing ? () => setNotice("Wait for the current review to finish.") : reset}
              isReanalyzing={isReanalyzing}
            />
          )}
      </div>

      {/* Local monthly-cost estimate. Usable without sharing a quote; a read total is only prefilled when reliable. */}
      <QuoteEstimate key={reviewId} captured={contactCaptured} read={
        stage === "results" ? readQuoteTotal(analysisResult, buildQuoteReviewRecoveryState(analysisResult, files).mode !== "full")
          : stage === "error" && files.length ? { ok: false, reason: "failed" } : undefined} />

      {/* Lead capture modal */}
      <Dialog open={showLeadForm} onOpenChange={open=>{
        if (leadSubmitting) return;
        if (!open) setPendingAdditionalFiles([]);
        setShowLeadForm(open);
      }}>
        <DialogContent className="sm:max-w-md p-0 max-h-[90dvh] overflow-y-auto">
          {leadSubmitted ? (
            <div className="p-6 sk-reveal" role="status">
              <div className="flex flex-col items-center py-4 space-y-3 text-center">
                <div className="w-12 h-12 rounded-full bg-brand-green/10 flex items-center justify-center">
                  <CheckCircle2 size={24} className="text-brand-green" />
                </div>
                <div className="space-y-1">
                  <DialogTitle className="font-heading text-base">{leadCaptureCopy.title}</DialogTitle>
                  <p className="text-sm text-muted-foreground max-w-xs">
                    {needsDocuments ? "Your contact details are saved. The file did not upload. Please share it when our team gets in touch." : leadCaptureCopy.description}
                  </p>
                </div>
                {currentLeadId && <EnquiryChat leadId={currentLeadId} topic="quote" />}
                <Button variant="outline" size="sm" onClick={() => { setShowLeadForm(false); setLeadSubmitted(false); }}>
                  Close
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="bg-gradient-to-b from-primary/5 to-transparent px-6 pt-6 pb-4 border-b">
                <p className="text-[10px] font-bold uppercase tracking-widest text-primary mb-1.5">
                  {leadCaptureCopy.eyebrow}
                </p>
                <DialogTitle className="font-heading text-lg leading-tight">
                  {leadCaptureCopy.title}
                </DialogTitle>
                <DialogDescription className="text-xs mt-1.5 leading-relaxed">
                  {leadCaptureCopy.description}
                </DialogDescription>
                <ul className="mt-3 space-y-1.5">
                  {leadCaptureCopy.benefits.map((b) => (
                    <li key={b} className="flex items-start gap-2 text-[12px] text-foreground">
                      <CheckCircle2 size={13} className="text-primary shrink-0 mt-0.5" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <form data-clarity-mask="true" onSubmit={handleLeadSubmit} className="px-6 py-5 space-y-3.5">
                <div className="space-y-1.5">
                  <label htmlFor="t-lead-name" className="text-xs font-semibold text-foreground">
                    Your name <span className="text-destructive">*</span>
                  </label>
                  <Input
                    id="t-lead-name"
                    placeholder="Full name"
                    value={leadName}
                    onChange={(e) => setLeadName(e.target.value)}
                    required
                    maxLength={100}
                    autoComplete="name"
                    className="h-11"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="t-lead-phone" className="text-xs font-semibold text-foreground">
                    Mobile number <span className="text-destructive">*</span>
                  </label>
                  <Input
                    id="t-lead-phone"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    placeholder="10-digit mobile"
                    value={leadPhone}
                    onChange={(e) => { setLeadPhone(e.target.value); if (phoneError) setPhoneError(null); }}
                    required
                    maxLength={24}
                    className={`h-11 ${phoneError ? "border-destructive" : ""}`}
                  />
                  {phoneError ? (
                    <p className="text-[11px] text-destructive">{phoneError}</p>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">We’ll use this number for your trip review.</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="t-lead-email" className="text-xs font-semibold text-foreground">
                    Email <span className="text-muted-foreground font-normal">(optional)</span>
                  </label>
                  <Input
                    id="t-lead-email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={leadEmail}
                    onChange={(e) => setLeadEmail(e.target.value)}
                    maxLength={255}
                    className="h-11"
                  />
                </div>
                {leadError && <p role="alert" className="text-xs text-destructive font-medium">
                  {leadError} <a href="/contact" target="_blank" rel="noopener noreferrer" className="underline">Talk to us</a>
                </p>}
                <WhatsAppOptIn phone={leadPhone} busy={leadSubmitting} />
                <Button type="submit" size="lg" className={leadSubmitting?"sk-busy w-full gap-2 h-12":"w-full gap-2 h-12"} disabled={leadSubmitting}>
                  {leadSubmitting ? (
                    <><Loader2 size={14} className="animate-spin" /> Submitting…</>
                  ) : (
                    <>{leadCaptureCopy.button} <ArrowRight size={14} /></>
                  )}
                </Button>
                <p className="text-[10px] text-muted-foreground text-center leading-relaxed">
                  No spam. No credit-score impact. Reviewed by a real travel advisor.
                </p>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};

export default TravelerQuoteUploader;
