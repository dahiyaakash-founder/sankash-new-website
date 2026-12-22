// The public holiday EMI form on /for-travelers: no preview fragment and no build flag.
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TravelerEmiEnquiry from "@/components/travelers/TravelerEmiEnquiry";
import { WhatsAppOptIn } from "@/components/WhatsAppSupportLink";
import { whatsappChoice } from "@/lib/website-whatsapp";

const { rpc, invoke } = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn() }));
vi.mock("@/lib/analytics", () => ({
  trackEvent: vi.fn(), trackSupportClick: vi.fn(), trackLeadFormOpen: vi.fn(), trackLeadFormError: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, functions: { invoke } } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));

const granted = { version: "website_enquiry_v1", granted: true };
const declined = { version: "website_enquiry_v1", granted: false };
const request = vi.fn();
const open = async () => {
  expect(window.location.hash).toBe("");
  const view = render(<TravelerEmiEnquiry requested={150000} />);
  const field = (key: string, value: string) =>
    fireEvent.change(view.container.querySelector("#emi-" + key)!, { target: { value } });
  field("destination", "Maldives");
  const prevScroll = HTMLElement.prototype.scrollIntoView;
  const prevCapture = HTMLElement.prototype.hasPointerCapture;
  try {
    HTMLElement.prototype.scrollIntoView = vi.fn();
    HTMLElement.prototype.hasPointerCapture = () => false;
    fireEvent.keyDown(view.container.querySelector("#emi-month")!, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "February" }));
  } finally {
    HTMLElement.prototype.scrollIntoView = prevScroll;
    HTMLElement.prototype.hasPointerCapture = prevCapture;
  }
  const consent = () => screen.queryByRole("checkbox", { name: /message me on WhatsApp/i });
  const submit = async () => {
    fireEvent.click(screen.getByRole("button", { name: /check my emi options/i }));
    await screen.findByText("Enquiry received");
    return rpc.mock.calls.at(-1)![1];
  };
  return { ...view, field, consent, submit };
};

describe("public holiday EMI form and the optional WhatsApp choice", () => {
  beforeEach(() => {
    rpc.mockResolvedValue({ data: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", is_duplicate: false } });
    vi.stubGlobal("fetch", request);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it("offers an optional, unticked choice only once a valid Indian mobile is entered, with the approved wording", async () => {
    const page = await open();
    expect(page.container.querySelector("#emi-name")).toBeNull();
    expect(page.consent()).toBeNull();
    page.field("mobile", "12345");
    expect(page.consent()).toBeNull();
    page.field("mobile", "5000000000");
    expect(page.consent()).toBeNull();
    page.field("mobile", "+91 90000 00000");
    expect(page.consent()).not.toBeChecked();
    expect(page.consent()).not.toBeRequired();
    expect(page.consent()!.closest("label")).toHaveTextContent(
      "SanKash can message me on WhatsApp about this enquiry.Optional. Reply STOP to opt out.");
  }, 15000);

  it("saves without the tick as an explicit no, through the one normal save and nothing else", async () => {
    const page = await open();
    page.field("mobile", "9000000000");
    const saved = await page.submit();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("upsert_lead_with_dedup", expect.anything());
    expect(invoke).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(saved).toEqual(expect.objectContaining({
      _lead_source_type: "traveler_emi_enquiry", _lead_source_page: "/for-travelers", _mobile_number: "9000000000",
      _full_name: "Traveler Enquiry", _emi_flag: true,
    }));
    expect(saved._metadata_json.website_whatsapp).toEqual(declined);
    // The confirmation never claims that a message was or will be sent.
    expect(screen.getByRole("status")).not.toHaveTextContent(/whatsapp|message/i);
    expect(screen.queryByRole("link")).toBeNull();
  }, 15000);

  it("records the exact consent contract when ticked, still with one save and no browser dispatch", async () => {
    const page = await open();
    page.field("mobile", "9000000000");
    fireEvent.click(page.consent()!);
    const saved = await page.submit();
    expect(saved._metadata_json).toEqual({
      __submission_scope: expect.any(String),
      website_whatsapp: granted, enquiry_destination: "Maldives", enquiry_budget: "1l_2l",
      enquiry_budget_label: "₹1,00,000 – ₹2,00,000", enquiry_trip_amount: 150000, enquiry_travel_month: "February",
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  }, 15000);

  it("clears the tick whenever the number changes, so consent is always for the number that is saved", async () => {
    const page = await open();
    page.field("mobile", "9000000000");
    fireEvent.click(page.consent()!);
    expect(page.consent()).toBeChecked();
    page.field("mobile", "9000000001");
    expect(page.consent()).not.toBeChecked();
    fireEvent.click(page.consent()!);
    page.field("mobile", "900000000");
    expect(page.consent()).toBeNull();
    page.field("mobile", "9000000001");
    expect(page.consent()).not.toBeChecked();
    const saved = await page.submit();
    expect(saved._mobile_number).toBe("9000000001");
    expect(saved._metadata_json.website_whatsapp).toEqual(declined);
  }, 15000);

  it("shows the failure plainly and no success when the save itself fails", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "unavailable" } });
    const page = await open();
    page.field("mobile", "9000000000");
    fireEvent.click(page.consent()!);
    fireEvent.click(screen.getByRole("button", { name: /check my emi options/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We couldn’t confirm your enquiry");
    expect(screen.queryByText("Enquiry received")).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  }, 15000);

  it("stays hidden on every form that does not offer it itself", () => {
    const { container } = render(<form><WhatsAppOptIn phone="9000000000" busy={false} /></form>);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(whatsappChoice(new FormData(container.querySelector("form")!), "9000000000")).toEqual(declined);
  });
});
