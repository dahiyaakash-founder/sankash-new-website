import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";

const {
  captureTripContact,
  saveAgentQuoteReviewLead,
  createLeadWithDedup,
  uploadLeadAttachment,
  refreshLeadTripIntelligence,
  toastSuccess,
  toastError,
} = vi.hoisted(() => ({
  captureTripContact: vi.fn(),
  saveAgentQuoteReviewLead: vi.fn(),
  createLeadWithDedup: vi.fn(),
  uploadLeadAttachment: vi.fn(),
  refreshLeadTripIntelligence: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/agent-quote-review-service", () => ({
  saveAgentQuoteReviewLead,
}));

vi.mock("@/lib/upload-validation", () => ({
  validateFile: vi.fn(() => ({ valid: true })),
  assessTravelConfidence: vi.fn(() => ({ confidence: "high" })),
  sampleAcceptedFiles: ["holiday-quote.pdf"],
}));

vi.mock("@/lib/insurance-rules", () => ({
  getAgentInsuranceInsight: vi.fn(() => ({
    headline: "Protection products may be relevant",
    detail: "Attach travel protection to increase ancillary revenue on this itinerary",
  })),
}));

vi.mock("@/lib/traveler-contact-service", () => ({
  captureTravelerContact: captureTripContact,
}));

vi.mock("@/lib/analytics", () => ({
  trackEvent: vi.fn(),
  trackAgentQuoteUpload: vi.fn(),
  trackQuoteAnalysisRequested: vi.fn(),
  trackItineraryUploadSuccess: vi.fn(),
  trackItineraryPreviewShown: vi.fn(),
  trackItineraryUnlockOpen: vi.fn(),
  trackLeadFormOpen: vi.fn(),
  trackLeadFormError: vi.fn(),
  trackLeadSubmit: vi.fn(),
  trackTravelerPathClick: vi.fn(),
}));

vi.mock("@/lib/leads-service", () => ({
  createLeadWithDedup,
}));

vi.mock("@/lib/attachments-service", () => ({
  uploadLeadAttachment,
}));

vi.mock("@/lib/lead-trip-intelligence-service", () => ({
  refreshLeadTripIntelligence,
}));

vi.mock("sonner", () => ({
  toast: {
    success: toastSuccess,
    error: toastError,
  },
}));

vi.mock("framer-motion", () => {
  const motion = new Proxy(
    {},
    {
      get: () =>
        React.forwardRef<HTMLElement, React.HTMLAttributes<HTMLElement>>(({ children, ...props }, ref) => (
          <div ref={ref as React.Ref<HTMLDivElement>} {...props}>
            {children}
          </div>
        )),
    },
  );

  return {
    motion,
    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  };
});

import ItineraryUploader from "@/components/agents/ItineraryUploader";
import TravelerEmiEnquiry from "@/components/travelers/TravelerEmiEnquiry";
import BuildMyTrip from "@/components/travelers/BuildMyTrip";

describe("agent itinerary upload and build-my-trip submission", () => {
  beforeEach(() => {
    vi.useRealTimers();
    captureTripContact.mockReset();
    saveAgentQuoteReviewLead.mockReset();
    createLeadWithDedup.mockReset();
    uploadLeadAttachment.mockReset();
    refreshLeadTripIntelligence.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
  });

  it("waits for agent contact details before creating an actionable quote-review lead", async () => {
    vi.useRealTimers();
    saveAgentQuoteReviewLead.mockResolvedValue({ id: "agent-lead-1" });

    const { container } = render(<ItineraryUploader />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["quote"], "goa-package.pdf", { type: "application/pdf" });

    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByText("Commercial Review Preview", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(saveAgentQuoteReviewLead).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /share details to unlock/i }));
    fireEvent.change(screen.getByPlaceholderText("Your full name"), {
      target: { value: "Aakash Dahiya" },
    });
    fireEvent.click(screen.getByRole("button", { name: /unlock full review/i }));

    expect(await screen.findByText(/share a mobile number or email/i)).toBeInTheDocument();
    expect(saveAgentQuoteReviewLead).not.toHaveBeenCalled();

    const phone = screen.getByPlaceholderText("10-digit mobile");
    fireEvent.change(phone, {target:{value:"123"}});
    fireEvent.click(screen.getByRole("button", {name:/unlock full review/i}));
    expect(await screen.findByRole("alert")).toHaveTextContent("10-digit Indian mobile number");
    expect(saveAgentQuoteReviewLead).not.toHaveBeenCalled();
    fireEvent.change(phone, {target:{value:""}});
    fireEvent.change(screen.getByPlaceholderText("you@agency.com"), {
      target: { value: "akash@agency.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /unlock full review/i }));

    await waitFor(() => {
      expect(saveAgentQuoteReviewLead).toHaveBeenCalledWith(
        file,
        "high",
        expect.objectContaining({
          full_name: "Aakash Dahiya",
          email: "akash@agency.com",
        }),
      );
    });

    expect(await screen.findByText("Review request saved")).toBeInTheDocument();
  }, 10000);

  it("keeps the selected upgrade and recognises pasted mobile numbers", async () => {
    const {rerender} = render(<TravelerEmiEnquiry requested={85000}/>);
    rerender(<TravelerEmiEnquiry requested={112000}/>);
    expect(screen.getByText("Request an EMI callback for ₹1,12,000")).toBeInTheDocument();
    expect(screen.getByText(/To continue/)).toHaveTextContent("a valid mobile number");
    const mobile = screen.getByPlaceholderText("10-digit mobile number");
    fireEvent.change(mobile,{target:{value:"+91 98765 43210"}});
    expect(screen.getByText(/To continue/)).not.toHaveTextContent("a valid mobile number");
    fireEvent.change(mobile,{target:{value:"+91 98765 43210 1"}});
    expect(screen.getByText(/To continue/)).toHaveTextContent("a valid mobile number");
    expect(createLeadWithDedup).not.toHaveBeenCalled();
  });

  it("shapes a Maldives shortlist without forcing a second holiday style choice", async () => {
    createLeadWithDedup.mockResolvedValue({ lead: { id: "trip-shortlist" }, isDuplicate: false });
    refreshLeadTripIntelligence.mockResolvedValue(undefined);
    render(<MemoryRouter><BuildMyTrip /></MemoryRouter>);

    fireEvent.click(screen.getByText("Help me choose"));
    fireEvent.click(screen.getByText("Next"));
    expect(screen.getByText("Next")).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Maldives"));
    fireEvent.click(screen.getByRole("button", { name: /^couple$/i }));
    fireEvent.click(screen.getByText("Next"));
    fireEvent.change(screen.getByPlaceholderText(/When\? e.g./), { target: { value: "Next 1–2 months" } });
    fireEvent.click(screen.getByRole("button", { name: /^See /i }));
    fireEvent.click(screen.getByRole("button", { name: /^relaxation$/i }));
    fireEvent.change(screen.getByPlaceholderText(/sunset hotel/), { target: { value: "Vjk" } });

    expect(screen.getByText("Add a budget to compare trip ideas")).toBeInTheDocument();
    const shape = screen.getByText("Shape this trip");
    expect(shape).toBeEnabled();
    fireEvent.click(shape);
    expect(await screen.findByText("Trip direction saved")).toBeInTheDocument();
    expect(createLeadWithDedup).toHaveBeenCalledTimes(1);
    expect(createLeadWithDedup.mock.calls[0][0]).toMatchObject({
      destination_type: "Maldives",
      metadata_json: {
        build_trip_brief: {
          shortlisted_destinations: ["Maldives"], holiday_style: "", traveler_mix: "couple",
          tentative_month_or_dates: "Next 1–2 months", priorities: ["relaxation"], notes: "Vjk",
        },
      },
    });
    expect(screen.getByText("Ask for a price check")).toBeInTheDocument();
    expect(captureTripContact).not.toHaveBeenCalled();
  }, 10000);

  it("keeps an already saved plan actionable if one inspiration file fails", async () => {
    createLeadWithDedup.mockResolvedValue({ lead: { id: "plan" }, isDuplicate: false });
    refreshLeadTripIntelligence.mockResolvedValue(undefined);
    uploadLeadAttachment.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({});
    const { container } = render(<MemoryRouter><BuildMyTrip /></MemoryRouter>);
    fireEvent.click(screen.getByText("Inspiration dump"));
    fireEvent.click(screen.getByText("Next"));
    fireEvent.change(screen.getByPlaceholderText(/One line each/), {target: {value: "Beach resort in Bali"}});
    const input = container.querySelector('input[type="file"]')!;
    for (const name of ["first.pdf", "second.pdf", "third.pdf"]) {
      fireEvent.change(input, {target: {files: [new File(["trip"], name, {type:"application/pdf"})]}});
    }
    fireEvent.click(screen.getByLabelText("Remove second.pdf"));
    fireEvent.click(screen.getByText("Next"));
    fireEvent.click(screen.getByRole("button", { name: /^See /i }));
    fireEvent.click(screen.getByText("Shape this trip"));
    expect(await screen.findByRole("alert")).toHaveTextContent("1 of 2 files could not upload");
    expect(uploadLeadAttachment.mock.calls.map(([file]) => file.name)).toEqual(["first.pdf", "third.pdf"]);
    expect(createLeadWithDedup).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Ask for a price check")).toBeEnabled();
  });

  it("stores build-my-trip leads under itinerary_upload and gives the submitted state a live talk-to-us path", async () => {
    createLeadWithDedup.mockResolvedValue({
      lead: { id: "lead-build-trip" },
      isDuplicate: false,
    });
    uploadLeadAttachment.mockResolvedValue(null);
    refreshLeadTripIntelligence.mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <BuildMyTrip />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /I know where/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Next$/i }));

    fireEvent.change(screen.getByPlaceholderText("e.g. Bali, Vietnam, Kashmir"), {
      target: { value: "Phuket" },
    });
    fireEvent.click(screen.getByRole("button", { name: /couple/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Next$/i }));

    fireEvent.click(screen.getByRole("button", { name: /See /i }));
    fireEvent.click(screen.getByRole("button", { name: /Shape this trip/i }));

    await waitFor(() => {
      expect(createLeadWithDedup).toHaveBeenCalled();
    });

    expect(createLeadWithDedup.mock.calls[0]?.[0]).toMatchObject({
      lead_source_type: "itinerary_upload",
      lead_source_page: "for-travelers",
      audience_type: "traveler",
    });

    expect(await screen.findByText("Trip direction saved")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Talk to us/i })).toHaveAttribute("href", "/contact");
    fireEvent.click(screen.getByText("Ask for a price check"));
    fireEvent.click(screen.getByText("Skip"));
    expect(captureTripContact).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Ask for a price check"));
    fireEvent.change(screen.getByLabelText("Your name"), {target:{value:"Test traveller"}});
    fireEvent.change(screen.getByLabelText("Mobile number"), {target:{value:"1234"}});
    fireEvent.click(screen.getByText("Request a call"));
    expect(captureTripContact).not.toHaveBeenCalled();
    captureTripContact.mockRejectedValueOnce(new Error("Failed")).mockResolvedValueOnce({ success:true });
    fireEvent.change(screen.getByLabelText("Mobile number"), {target:{value:"+91 98765 43210"}});
    fireEvent.click(screen.getByText("Request a call"));
    expect(await screen.findByText(/couldn’t confirm the callback/)).toBeInTheDocument();
    expect(screen.queryByText(/Callback requested/)).toBeNull();
    fireEvent.click(screen.getByText("Request a call"));
    expect(await screen.findByText(/Callback requested/)).toBeInTheDocument();
    expect(captureTripContact).toHaveBeenLastCalledWith(expect.objectContaining({
      lead_id:"lead-build-trip", mobile_number:"9876543210",
      intent_snapshot:expect.objectContaining({requested_action:"trip_pricing_callback"}),
    }));
    expect(createLeadWithDedup).toHaveBeenCalledTimes(1);
  }, 10000);
});
