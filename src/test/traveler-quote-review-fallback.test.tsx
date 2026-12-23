import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import TravelerAnalysisResults from "@/components/travelers/TravelerAnalysisResults";
import TravelerQuoteUploader from "@/components/travelers/TravelerQuoteUploader";
import type { ItineraryAnalysis } from "@/lib/itinerary-analysis-service";

const {
  createLeadWithDedupMock,
  uploadQuoteFileMock,
  uploadLeadAttachmentMock,
  logLeadCreatedMock,
  triggerItineraryAnalysisMock,
  trackTravelerQuoteUploadMock,
  trackTravelerUnlockSubmitMock,
  trackQuoteAnalysisRequestedMock,
  validateFileMock,
  captureTravelerContactMock,
  trackHolidayEstimateMock,
} = vi.hoisted(() => ({
  trackHolidayEstimateMock: vi.fn(),
  createLeadWithDedupMock: vi.fn(),
  uploadQuoteFileMock: vi.fn(),
  uploadLeadAttachmentMock: vi.fn(),
  logLeadCreatedMock: vi.fn(),
  triggerItineraryAnalysisMock: vi.fn(),
  trackTravelerQuoteUploadMock: vi.fn(),
  trackTravelerUnlockSubmitMock: vi.fn(),
  trackQuoteAnalysisRequestedMock: vi.fn(),
  validateFileMock: vi.fn(),
  captureTravelerContactMock: vi.fn(),
}));

vi.mock("framer-motion", () => {
  const MockDiv = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
    ({ children, ...props }, ref) => (
      <div ref={ref} {...props}>
        {children}
      </div>
    ),
  );

  return {
    motion: new Proxy(
      {},
      {
        get: () => MockDiv,
      },
    ),
    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

vi.mock("@/lib/leads-service", () => ({
  createLeadWithDedup: createLeadWithDedupMock,
  uploadQuoteFile: uploadQuoteFileMock,
}));

vi.mock("@/lib/attachments-service", () => ({
  uploadLeadAttachment: uploadLeadAttachmentMock,
  attachmentRef: (id: string) => "attachment:" + id,
}));

vi.mock("@/lib/activity-service", () => ({
  logLeadCreated: logLeadCreatedMock,
}));

vi.mock("@/lib/itinerary-analysis-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/itinerary-analysis-service")>(
    "@/lib/itinerary-analysis-service",
  );

  return {
    ...actual,
    triggerItineraryAnalysis: triggerItineraryAnalysisMock,
  };
});

vi.mock("@/lib/analytics", () => ({
  trackTravelerQuoteUpload: trackTravelerQuoteUploadMock,
  trackTravelerUnlockSubmit: trackTravelerUnlockSubmitMock,
  trackQuoteAnalysisRequested: trackQuoteAnalysisRequestedMock,
  trackItineraryUploadSuccess: vi.fn(),
  trackItineraryPreviewShown: vi.fn(),
  trackItineraryUnlockOpen: vi.fn(),
  trackLeadFormOpen: vi.fn(),
  trackLeadFormError: vi.fn(),
  trackLeadSubmit: vi.fn(),
  trackTravelerPathClick: vi.fn(),
  trackHolidayEstimate: trackHolidayEstimateMock,
}));

vi.mock("@/lib/upload-validation", () => ({
  validateFile: validateFileMock,
  sampleAcceptedFiles: ["Trip PDF", "WhatsApp screenshot"],
}));

vi.mock("@/lib/traveler-contact-service", () => ({
  captureTravelerContact: captureTravelerContactMock,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    storage: {
      from: () => ({
        getPublicUrl: () => ({
          data: { publicUrl: "https://example.com/lead-attachment.pdf" },
        }),
      }),
    },
  },
}));

function makeAnalysis(overrides: Partial<ItineraryAnalysis> = {}): ItineraryAnalysis {
  return {
    id: "analysis-1",
    lead_id: "lead-1",
    attachment_id: null,
    created_at: "2026-04-14T10:00:00.000Z",
    updated_at: "2026-04-14T10:00:00.000Z",
    uploaded_by_audience: "traveler",
    raw_text: null,
    parsing_confidence: "medium",
    domestic_or_international: null,
    destination_country: null,
    destination_city: null,
    travel_start_date: null,
    travel_end_date: null,
    duration_nights: null,
    duration_days: null,
    total_price: null,
    price_per_person: null,
    currency: "INR",
    traveller_count_total: null,
    adults_count: null,
    children_count: null,
    infants_count: null,
    travel_agent_name: null,
    customer_name: null,
    hotel_names_json: [],
    airline_names_json: [],
    sectors_json: [],
    additional_destinations_json: [],
    inclusions_text: null,
    exclusions_text: null,
    visa_mentioned: null,
    insurance_mentioned: null,
    emi_candidate: false,
    insurance_candidate: false,
    pg_candidate: false,
    missing_fields_json: [],
    extracted_snippets_json: [],
    extracted_fields_json: {},
    file_count: 1,
    file_names_json: ["trip.pdf"],
    extraction_warnings_json: [],
    flight_departure_time: null,
    flight_arrival_time: null,
    hotel_check_in: null,
    hotel_check_out: null,
    confidence_notes: null,
    package_mode: "unknown",
    extracted_completeness_score: null,
    advisory_summary: null,
    advisory_insights_json: [],
    traveler_questions_json: [],
    seller_questions_json: [],
    next_inputs_needed_json: [],
    unlockable_modules_json: [],
    enrichment_status_json: {},
    decision_flags_json: {},
    traveler_output_json: {},
    pain_signals_json: [],
    pleasure_signals_json: [],
    customer_conversion_json: {},
    optional_missing_prompts_json: [],
    inspiration_capture_json: {},
    ...overrides,
  };
}

describe("traveler quote review fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    validateFileMock.mockReturnValue({ valid: true });
    uploadQuoteFileMock.mockResolvedValue({ url: "https://example.com/uploaded.pdf" });
    createLeadWithDedupMock.mockResolvedValue({
      lead: { id: "lead-1" },
      isDuplicate: false,
    });
    uploadLeadAttachmentMock.mockResolvedValue({
      id: "test-file-id", storage_path: "lead-1/maldives.pdf",
    });
    logLeadCreatedMock.mockResolvedValue(undefined);
    triggerItineraryAnalysisMock.mockResolvedValue(null);
  });

  it("shows a graceful manual review fallback when no structured analysis is available", () => {
    render(
      <TravelerAnalysisResults
        analysis={null}
        files={[new File(["trip"], "maldives-itinerary.pdf", { type: "application/pdf" })]}
        onUnlock={vi.fn()}
        onAddMore={vi.fn()}
        onReanalyze={vi.fn()}
        onReset={vi.fn()}
      />,
    );

    expect(screen.getByText("We understood you're planning a trip")).toBeInTheDocument();
    expect(
      screen.getByText(/automatic review could not fully identify all the trip details/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Continue with our team/i })).toBeInTheDocument();
    expect(screen.getByText("Trip document received")).toBeInTheDocument();
  });

  it("uses the partial-readable recovery state when the itinerary has meaningful travel clues", () => {
    render(
      <TravelerAnalysisResults
        analysis={makeAnalysis({
          duration_nights: 4,
          duration_days: 5,
          inclusions_text: "Male airport transfers, resort stay, snorkelling excursion",
          parsing_confidence: "low",
        })}
        files={[new File(["trip"], "maldives-itinerary.pdf", { type: "application/pdf" })]}
        onUnlock={vi.fn()}
        onAddMore={vi.fn()}
        onReanalyze={vi.fn()}
        onReset={vi.fn()}
      />,
    );

    expect(screen.getByText("Here’s what we already understood")).toBeInTheDocument();
    expect(screen.getByText(/Duration clue: 4N \/ 5D/i)).toBeInTheDocument();
    expect(screen.getByText(/Which month are you hoping to travel\?/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /skip this and continue with our team/i })).toBeInTheDocument();
  });

  it("keeps the traveler in a recoverable review flow when itinerary analysis fails", async () => {
    triggerItineraryAnalysisMock.mockRejectedValue(new Error("edge function failed"));

    const { container } = render(<TravelerQuoteUploader />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["%PDF-1.4"], "maldives-itinerary.pdf", { type: "application/pdf" });

    fireEvent.change(input, {
      target: { files: [file] },
    });

    fireEvent.click(screen.getByRole("button", { name: /review my trip/i }));

    expect(await screen.findByText("We understood you're planning a trip")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Continue with our team/i })).toBeInTheDocument();

    await waitFor(() => {
      expect(createLeadWithDedupMock).toHaveBeenCalledWith(
        expect.objectContaining({
          lead_source_page: "for-travelers",
          lead_source_type: "itinerary_upload",
          metadata_json: expect.objectContaining({
            anonymous_intent: true,
            lead_capture_classification: "anonymous_upload",
          }),
        }),
      );
    });
  });

  it("only attaches optional trip answers when the traveller sends their details",async()=>{
    triggerItineraryAnalysisMock.mockResolvedValue(makeAnalysis({
      duration_nights:4,duration_days:5,inclusions_text:"Male airport transfers, resort stay",parsing_confidence:"low",
    }));
    const {container}=render(<TravelerQuoteUploader/>);
    const file=new File(["%PDF-1.4"], "maldives-itinerary.pdf",{type:"application/pdf"});
    fireEvent.change(container.querySelector('input[type="file"]')!,{target:{files:[file]}});
    fireEvent.click(screen.getByText(/review my trip/i));
    fireEvent.click(await screen.findByText("Flexible"));
    fireEvent.click(screen.getByText(/Continue with my answers/));
    expect(captureTravelerContactMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText("Full name"),{target:{value:"Test Traveller"}});
    fireEvent.change(screen.getByPlaceholderText("10-digit mobile"),{target:{value:"9876543210"}});
    fireEvent.submit(screen.getByPlaceholderText("Full name").closest("form")!);
    await waitFor(()=>expect(captureTravelerContactMock).toHaveBeenCalledWith(expect.objectContaining({
      intent_snapshot:expect.objectContaining({review_answers:{travel_month:"Flexible"}}),
    })));
  });

  it("reviews every attachment in the selected order by its registered ID", async () => {
    uploadLeadAttachmentMock.mockImplementationOnce(async () => ({ id: "second-id", storage_path: "second.pdf" }))
      .mockImplementationOnce(async () => ({ id: "first-id", storage_path: "first.pdf" }));
    triggerItineraryAnalysisMock.mockResolvedValue(null);
    const { container } = render(<TravelerQuoteUploader />);
    const files = ["first.pdf", "second.pdf"].map(name => new File(["quote"], name, { type: "application/pdf" }));
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files } });
    fireEvent.click(screen.getByLabelText("Move file 2 earlier"));
    fireEvent.click(screen.getByText("Review my trip"));
    await waitFor(() => expect(triggerItineraryAnalysisMock).toHaveBeenCalledTimes(1));
    expect(triggerItineraryAnalysisMock.mock.calls[0][0].files).toEqual([
      { file_name: "second.pdf", file_url: "attachment:second-id" },
      { file_name: "first.pdf", file_url: "attachment:first-id" },
    ]);
  });

  it("accepts a manual callback even when storage keeps failing", async () => {
    uploadQuoteFileMock.mockRejectedValue(new Error("offline"));
    const { container } = render(<TravelerQuoteUploader />);
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["quote"], "summary.pdf", { type: "application/pdf" })] },
    });
    fireEvent.click(screen.getByText("Review my trip"));
    fireEvent.click(await screen.findByText("Continue with our team"));
    fireEvent.change(screen.getByPlaceholderText("Full name"), { target: { value: "QA Traveller" } });
    fireEvent.change(screen.getByPlaceholderText("10-digit mobile"), { target: { value: "+91 98765 43210" } });
    fireEvent.click(screen.getByRole("button", {name: "Request a review"}));
    expect(await screen.findByText(/The file did not upload/)).toBeInTheDocument();
    expect(createLeadWithDedupMock).toHaveBeenCalledWith(expect.objectContaining({
      mobile_number: "9876543210", quote_file_url: null,
      metadata_json: expect.objectContaining({ request_trip_documents: true }),
    }));
    expect(createLeadWithDedupMock).toHaveBeenCalledTimes(1);
  });

  it("requires mobile capture before re-analyzing extra files after the first useful readback", async () => {
    triggerItineraryAnalysisMock.mockResolvedValue(
      makeAnalysis({
        destination_city: "Maldives",
        parsing_confidence: "medium",
        duration_nights: 4,
        duration_days: 5,
        total_price: 185000,
        extracted_completeness_score: 46,
        next_inputs_needed_json: [
          {
            label: "Share your travel month",
            reason: "We need your month of travel to tighten timing and budget checks.",
            priority: "high",
          },
        ],
      }),
    );

    const { container } = render(<TravelerQuoteUploader />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["%PDF-1.4"], "maldives-itinerary.pdf", { type: "application/pdf" });

    fireEvent.change(input, {
      target: { files: [file] },
    });

    fireEvent.click(screen.getByRole("button", { name: /review my trip/i }));

    expect(await screen.findByText("What's Missing")).toBeInTheDocument();

    const fileInputs = container.querySelectorAll('input[type="file"]');
    const addMoreInput = fileInputs[fileInputs.length - 1] as HTMLInputElement;
    const extraFile = new File(["image"], "travel-dates.png", { type: "image/png" });

    fireEvent.change(addMoreInput, {
      target: { files: [extraFile] },
    });

    fireEvent.click(screen.getByRole("button", { name: /re-analyze/i }));

    expect(await screen.findByText("Refine this trip with our team")).toBeInTheDocument();
    expect(triggerItineraryAnalysisMock).toHaveBeenCalledTimes(1);
    expect(uploadLeadAttachmentMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", {name: "Close"}));
    expect(captureTravelerContactMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", {name: /re-analyze/i}));
    fireEvent.change(await screen.findByPlaceholderText("Full name"), {target:{value:"Test Traveller"}});
    fireEvent.change(screen.getByPlaceholderText("10-digit mobile"), {target:{value:"9876543210"}});
    fireEvent.submit(screen.getByPlaceholderText("Full name").closest("form")!);
    await waitFor(()=>expect(triggerItineraryAnalysisMock).toHaveBeenCalledTimes(2));
    expect(captureTravelerContactMock).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Review requested/)).toBeInTheDocument();
    expect(screen.queryByRole("button", {name: /request full review|re-analyze/i})).toBeNull();
    expect(triggerItineraryAnalysisMock.mock.calls[1][0].files.map((item:{file_name:string})=>item.file_name))
      .toEqual(["maldives-itinerary.pdf","travel-dates.png"]);
  });

  // Synthetic quote: destination, duration and a clear rupee group total.
  const clearQuote = () => makeAnalysis({ destination_city: "Maldives", parsing_confidence: "high", duration_nights: 4, duration_days: 5,
    total_price: 185000, extracted_completeness_score: 80 });
  const totalBox = () => screen.getByRole("textbox", { name: "Whole-trip total" });
  const review = (container: HTMLElement, name: string) => {
    fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File(["%PDF-1.4"], name, { type: "application/pdf" })] } });
    fireEvent.click(screen.getByRole("button", { name: /review my trip/i }));
  };

  it("starts the next review with an empty monthly-cost estimate: no read total, no typed total, no old measurement", async () => {
    triggerItineraryAnalysisMock.mockResolvedValue(clearQuote());
    const { container } = render(<TravelerQuoteUploader />);
    review(container, "first-quote.pdf");
    await waitFor(() => expect(totalBox()).toHaveValue("185000"));
    expect(screen.getByText(/Read from your quote/)).toBeInTheDocument();
    // One monthly figure on the review: the editable 12-month estimate, not a second fixed 6-month one.
    expect(container).not.toHaveTextContent(/month × 6/);
    expect(screen.getByRole("button", { name: /See what your whole-trip total costs per month/ })).toBeInTheDocument();
    fireEvent.change(totalBox(), { target: { value: "150000" } });
    fireEvent.click(screen.getByLabelText("18 months"));
    fireEvent.blur(totalBox());
    expect(trackHolidayEstimateMock).toHaveBeenCalledTimes(1);
    expect(trackHolidayEstimateMock).toHaveBeenLastCalledWith({ action: "correction", tenure: 18, cta_location: "traveler_quote_estimate" });
    expect(screen.getByText(/Using your figure/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Start over/ }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(totalBox()).toHaveValue("");
    expect(screen.getByLabelText("12 months")).toHaveAttribute("aria-pressed", "true");
    expect(container).not.toHaveTextContent(/Read from your quote|Using your figure|1,85,000|1,50,000|Estimated monthly EMI/);

    // The next visitor's quote cannot be read. Nothing from the first review comes back.
    triggerItineraryAnalysisMock.mockResolvedValue(null);
    review(container, "second-quote.pdf");
    expect(await screen.findByText(/couldn't read a total/)).toBeInTheDocument();
    expect(totalBox()).toHaveValue("");
    expect(container).not.toHaveTextContent(/1,85,000|1,50,000/);
    fireEvent.change(totalBox(), { target: { value: "90000" } });
    fireEvent.blur(totalBox());
    expect(trackHolidayEstimateMock).toHaveBeenCalledTimes(2);
    expect(trackHolidayEstimateMock).toHaveBeenLastCalledWith({ action: "manual", tenure: 12, cta_location: "traveler_quote_estimate" });
    expect(JSON.stringify(trackHolidayEstimateMock.mock.calls)).not.toMatch(/90000|150000|185000/);
  });

  it("clears a prefilled total when adding a page makes the read unreliable, and never sends the estimate", async () => {
    const firstRead = { ...clearQuote(), extracted_completeness_score: 46,
      next_inputs_needed_json: [{ label: "Share your travel month", reason: "Needed for timing.", priority: "high" as const }] };
    triggerItineraryAnalysisMock.mockReset();
    // The re-read finds a per-person price equal to the "total" for two travellers.
    triggerItineraryAnalysisMock.mockResolvedValueOnce(firstRead)
      .mockResolvedValueOnce({ ...firstRead, price_per_person: 185000, traveller_count_total: 2 });
    const { container } = render(<TravelerQuoteUploader />);
    review(container, "quote.pdf");
    await waitFor(() => expect(totalBox()).toHaveValue("185000"));
    expect(await screen.findByText("What's Missing")).toBeInTheDocument();
    const inputs = container.querySelectorAll('input[type="file"]');
    fireEvent.change(inputs[inputs.length - 1], { target: { files: [new File(["image"], "page-2.png", { type: "image/png" })] } });
    fireEvent.click(screen.getByRole("button", { name: /re-analyze/i }));
    fireEvent.change(await screen.findByPlaceholderText("Full name"), { target: { value: "Test Traveller" } });
    fireEvent.change(screen.getByPlaceholderText("10-digit mobile"), { target: { value: "9876543210" } });
    fireEvent.submit(screen.getByPlaceholderText("Full name").closest("form")!);
    await waitFor(() => expect(triggerItineraryAnalysisMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(totalBox()).toHaveValue(""));
    expect(screen.getByText(/looks like a per-person figure, so we haven't multiplied it/)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/Read from your quote|Estimated monthly EMI/);
    expect(JSON.stringify([captureTravelerContactMock.mock.calls, createLeadWithDedupMock.mock.calls])).not.toMatch(/estimate|whole_trip/i);
  });
});
