import { beforeEach as startPilotPreview, afterEach as endPilotPreview } from "vitest";
startPilotPreview(() => window.history.replaceState(null, "", "/#website-pilot"));
endPilotPreview(() => window.history.replaceState(null, "", "/"));
import { webcrypto } from "node:crypto";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi, afterEach } from "vitest";
import TravelerEmiEnquiry from "@/components/travelers/TravelerEmiEnquiry";
import { enquiryReference } from "@/lib/website-whatsapp";
import { trackEvent } from "@/lib/analytics";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/analytics", () => ({
  trackEvent: vi.fn(), trackSupportClick: vi.fn(), trackLeadFormOpen: vi.fn(), trackLeadFormError: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("keeps holiday EMI details and internal reference out of WhatsApp links", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const mobile = "9000000002";
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  rpc.mockResolvedValueOnce({ data: { id, is_duplicate: false } });
  const { container } = render(<TravelerEmiEnquiry requested={150000} />);
  const field = (key: string, value: string) =>
    fireEvent.change(container.querySelector("#emi-" + key)!, { target: { value } });
  field("destination", "Maldives");
  field("mobile", mobile);
  const prevScroll = HTMLElement.prototype.scrollIntoView;
  const prevCapture = HTMLElement.prototype.hasPointerCapture;
  try {
    HTMLElement.prototype.scrollIntoView = vi.fn();
    HTMLElement.prototype.hasPointerCapture = () => false;
    fireEvent.keyDown(container.querySelector("#emi-month")!, { key: "Enter" });
    fireEvent.click(await screen.findByRole("option", { name: "February" }));
  } finally {
    HTMLElement.prototype.scrollIntoView = prevScroll;
    HTMLElement.prototype.hasPointerCapture = prevCapture;
  }
  const send = screen.getByRole("button", { name: /check my emi options/i });
  expect(send).toBeDisabled();
  field("name", "  Akash  ");
  const consent = screen.getByRole("checkbox");
  expect(consent).not.toBeChecked();
  fireEvent.click(consent);
  expect(send).toBeEnabled();
  fireEvent.click(send);
  await screen.findByText("Enquiry received");
  const ref = await enquiryReference(id);
  expect(screen.getByRole("link").getAttribute("href")).not.toContain(ref);
  expect(screen.queryByText(/SK-/)).toBeNull();
  expect(rpc).toHaveBeenCalledExactlyOnceWith("upsert_lead_with_dedup", expect.objectContaining({
    _mobile_number: mobile, _full_name: "Akash", _lead_source_type: "traveler_emi_enquiry",
    _metadata_json: expect.objectContaining({
      enquiry_destination: "Maldives", enquiry_budget: "1l_2l", enquiry_trip_amount: 150000,
      enquiry_travel_month: "February", website_whatsapp: { version: "website_enquiry_v1", granted: true },
    }),
  }));
  expect(screen.getByRole("link").getAttribute("href")).not.toMatch(/Akash|Maldives|150000|9000000002/);
  expect(JSON.stringify(vi.mocked(trackEvent).mock.calls)).not.toMatch(/Akash|9000000002/);
}, 15000);
