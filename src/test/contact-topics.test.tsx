// The public Contact form: no preview fragment and no build flag.
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createLeadWithDedup } = vi.hoisted(() => ({ createLeadWithDedup: vi.fn() }));
vi.mock("@/lib/leads-service", () => ({ createLeadWithDedup }));
vi.mock("@/lib/analytics", () => ({
  trackContactFormSubmit: vi.fn(), trackDemoRequestSubmit: vi.fn(), trackSupportClick: vi.fn(), trackEvent: vi.fn(),
}));
vi.mock("@/components/SiteLayout", () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/components/SEOHead", () => ({ default: () => null, contactPageSchema: {} }));
vi.mock("@/components/contact/SanKashAssistant", () => ({ default: () => null }));

import Contact from "@/pages/Contact";

const open = (path = "/contact") => {
  expect(window.location.hash).toBe("");
  const view = render(<MemoryRouter initialEntries={[path]}><Contact /></MemoryRouter>);
  const field = (name: string) => view.container.querySelector(`[name="${name}"]`) as HTMLInputElement;
  const fill = (phone?: string) => {
    fireEvent.change(field("fullName"), { target: { value: "Synthetic Visitor" } });
    fireEvent.change(field("email"), { target: { value: "visitor@example.invalid" } });
    if (phone !== undefined) fireEvent.change(field("phone"), { target: { value: phone } });
  };
  const topic = () => screen.queryByRole("combobox", { name: /what do you need help with/i });
  const consent = () => screen.queryByRole("checkbox", { name: /message me on WhatsApp/i });
  const submit = async () => {
    fireEvent.submit(screen.getByRole("button", { name: /submit/i }).closest("form")!);
    await screen.findByText("Thank you!");
    return createLeadWithDedup.mock.calls.at(-1)![0];
  };
  return { ...view, fill, topic, consent, submit };
};
const granted = { version: "website_enquiry_v1", granted: true };
const declined = { version: "website_enquiry_v1", granted: false };

describe("public Contact topics and WhatsApp choice", () => {
  beforeEach(() => {
    createLeadWithDedup.mockReset();
    createLeadWithDedup.mockResolvedValue({ lead: { id: "lead-1" }, isDuplicate: false });
  });

  it("shows the topic selector on the plain page, defaulting to a general enquiry with no WhatsApp choice", async () => {
    const page = open();
    expect(page.topic()).toHaveValue("general");
    page.fill("9000000000");
    expect(page.consent()).toBeNull();
    const saved = await page.submit();
    expect(saved).toEqual(expect.objectContaining({
      lead_source_type: "contact_form", lead_source_page: "contact", insurance_flag: false,
    }));
    expect(saved.metadata_json).toEqual({ website_whatsapp: declined });
  });

  it.each([
    ["/contact?intent=insurance", "insurance", true, undefined],
    ["/contact?intent=onboarding", "onboarding", false, "agent_onboarding"],
  ])("%s preselects the topic and offers an optional, unticked choice for a valid Indian mobile", async (path, value, insurance, intent) => {
    const page = open(path);
    expect(page.topic()).toHaveValue(value);
    expect(page.consent()).toBeNull();
    page.fill("12345");
    expect(page.consent()).toBeNull();
    page.fill("+91 90000 00000");
    expect(page.consent()).not.toBeChecked();
    fireEvent.click(page.consent()!);
    const saved = await page.submit();
    expect(saved.insurance_flag).toBe(insurance);
    expect(saved.lead_source_type).toBe("contact_form");
    expect(saved.metadata_json).toEqual({ website_whatsapp: granted, ...(intent ? { website_intent: intent } : {}) });
  });

  it("records no consent when the box is left alone", async () => {
    const page = open("/contact?intent=insurance");
    page.fill("9000000000");
    expect((await page.submit()).metadata_json).toEqual({ website_whatsapp: declined });
  });

  it("clears a tick when the number or the topic changes", () => {
    const page = open("/contact?intent=insurance");
    page.fill("9000000000");
    fireEvent.click(page.consent()!);
    expect(page.consent()).toBeChecked();
    page.fill("9000000001");
    expect(page.consent()).not.toBeChecked();
    fireEvent.click(page.consent()!);
    fireEvent.change(page.topic()!, { target: { value: "onboarding" } });
    expect(page.consent()).not.toBeChecked();
    fireEvent.click(page.consent()!);
    fireEvent.change(page.topic()!, { target: { value: "general" } });
    expect(page.consent()).toBeNull();
    fireEvent.change(page.topic()!, { target: { value: "insurance" } });
    expect(page.consent()).not.toBeChecked();
  });

  it("never carries a tick into a general enquiry", async () => {
    const page = open("/contact?intent=onboarding");
    page.fill("9000000000");
    fireEvent.click(page.consent()!);
    fireEvent.change(page.topic()!, { target: { value: "general" } });
    const saved = await page.submit();
    expect(saved.metadata_json).toEqual({ website_whatsapp: declined });
    expect(saved.insurance_flag).toBe(false);
  });

  it("keeps the demo form as it was: no topic, no WhatsApp choice", async () => {
    const page = open("/contact?intent=demo");
    page.fill("9000000000");
    expect(page.topic()).toBeNull();
    expect(page.consent()).toBeNull();
    const saved = await page.submit();
    expect(saved.lead_source_type).toBe("demo_request");
    expect(saved.insurance_flag).toBe(false);
    expect(saved.metadata_json).toEqual({ website_whatsapp: declined });
  });

  it("promises no message after saving and keeps the internal fragment out of the page", async () => {
    const page = open("/contact?intent=insurance");
    page.fill("9000000000");
    fireEvent.click(page.consent()!);
    await page.submit();
    expect(screen.getByText("We'll be in touch within 24 hours.")).toBeInTheDocument();
    expect(page.container.textContent).not.toMatch(/whatsapp message|we(?:'|’)ve sent|message sent|SK-/i);
    expect(page.container.innerHTML).not.toContain("website-pilot");
  });

  it("links Start agent onboarding to the clean Contact address", () => {
    const page = open();
    const link = screen.getByRole("link", { name: /start agent onboarding/i });
    expect(link).toHaveAttribute("href", "/contact?intent=onboarding");
    expect(page.container.innerHTML).not.toContain("website-pilot");
  });
});
