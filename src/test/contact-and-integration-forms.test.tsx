import { beforeEach as startPilotPreview, afterEach as endPilotPreview } from "vitest";
startPilotPreview(() => window.history.replaceState(null, "", "/#website-pilot"));
endPilotPreview(() => window.history.replaceState(null, "", "/"));
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createLeadWithDedup } = vi.hoisted(() => ({
  createLeadWithDedup: vi.fn(),
}));

vi.mock("@/lib/leads-service", () => ({
  createLeadWithDedup,
}));

vi.mock("@/lib/analytics", () => ({
  trackContactFormSubmit: vi.fn(),
  trackDemoRequestSubmit: vi.fn(),
  trackSupportClick: vi.fn(),
  trackIntegrationQuestionSubmit: vi.fn(),
}));

vi.mock("@/components/SiteLayout", () => ({
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/SEOHead", () => ({
  default: () => null,
  contactPageSchema: {},
}));

vi.mock("@/components/contact/SanKashAssistant", () => ({
  default: () => null,
}));

import Contact from "@/pages/Contact";
import IntegrationQuestionModal from "@/components/developers/IntegrationQuestionModal";

describe("contact and integration submission flows", () => {
  beforeEach(() => {
    createLeadWithDedup.mockReset();
  });

  it.each([true, false])("passes the customer’s insurance choice (%s) from the insurance CTA", async (selected) => {
    createLeadWithDedup.mockResolvedValueOnce({lead:{id:"lead-ti"}, isDuplicate:false});
    const {container} = render(<MemoryRouter initialEntries={["/contact?intent=insurance"]}><Contact /></MemoryRouter>);
    const topic = screen.getByRole("combobox", {name:/what do you need help with/i});
    expect(topic).toHaveValue("insurance");
    if (!selected) fireEvent.change(topic,{target:{value:"general"}});
    fireEvent.change(container.querySelector('input[name="fullName"]')!, {target:{value:"Trial"}});
    fireEvent.change(container.querySelector('input[name="email"]')!, {target:{value:"trial@example.com"}});
    fireEvent.submit(screen.getByRole("button", {name:/submit/i}).closest("form")!);
    await screen.findByText("Thank you!");
    expect(createLeadWithDedup).toHaveBeenCalledWith(expect.objectContaining({
      lead_source_type:"contact_form", lead_source_page:"contact", insurance_flag:selected,
    }));
  });

  it.each(["onboarding","insurance","general"])("honours the final topic %s even for an agent", async (choice) => {
    createLeadWithDedup.mockResolvedValueOnce({lead:{id:"lead-oa"}, isDuplicate:false});
    const {container} = render(<MemoryRouter initialEntries={["/contact?intent=onboarding"]}><Contact /></MemoryRouter>);
    const topic = screen.getByRole("combobox", {name:/what do you need help with/i});
    expect(topic).toHaveValue("onboarding");
    fireEvent.change(topic,{target:{value:choice}});
    fireEvent.change(container.querySelector('input[name="fullName"]')!, {target:{value:"Trial"}});
    fireEvent.change(container.querySelector('input[name="email"]')!, {target:{value:"trial@example.com"}});
    fireEvent.submit(screen.getByRole("button", {name:/submit/i}).closest("form")!);
    await screen.findByText("Thank you!");
    const payload = createLeadWithDedup.mock.calls[0][0];
    expect(payload.audience_type).toBe("agent");
    expect(payload.insurance_flag).toBe(choice === "insurance");
    expect(payload.metadata_json.website_intent).toBe(choice === "onboarding" ? "agent_onboarding" : undefined);
  });

  it("renders the contact thank-you state after a valid submission", async () => {
    createLeadWithDedup.mockResolvedValue({
      lead: { id: "lead-1" },
      isDuplicate: false,
    });

    const { container } = render(
      <MemoryRouter>
        <Contact />
      </MemoryRouter>,
    );

    fireEvent.change(container.querySelector('input[name="fullName"]')!, {
      target: { value: "Akash Dahiya" },
    });
    fireEvent.change(container.querySelector('input[name="email"]')!, {
      target: { value: "akash@example.com" },
    });
    fireEvent.submit(screen.getByRole("button", { name: /submit/i }).closest("form")!);

    expect(await screen.findByText("Thank you!")).toBeInTheDocument();
    expect(screen.getByText("We'll be in touch within 24 hours.")).toBeInTheDocument();
  });

  it("keeps the contact form on screen and shows an error when the lead response is malformed", async () => {
    createLeadWithDedup.mockRejectedValue(new Error("Lead submission did not return a lead id."));

    const { container } = render(
      <MemoryRouter>
        <Contact />
      </MemoryRouter>,
    );

    fireEvent.change(container.querySelector('input[name="fullName"]')!, {
      target: { value: "Akash Dahiya" },
    });
    fireEvent.change(container.querySelector('input[name="email"]')!, {
      target: { value: "akash@example.com" },
    });
    fireEvent.submit(screen.getByRole("button", { name: /submit/i }).closest("form")!);

    expect(await screen.findByText("Something went wrong. Please try again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /submit/i })).toBeInTheDocument();
  });

  it("shows the integration modal success state only after the lead call resolves", async () => {
    createLeadWithDedup.mockResolvedValue({
      lead: { id: "lead-2" },
      isDuplicate: false,
    });

    render(<IntegrationQuestionModal open onOpenChange={() => {}} />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Akash Dahiya" },
    });
    fireEvent.change(screen.getByLabelText("Work Email"), {
      target: { value: "akash@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Question"), {
      target: { value: "Need help with checkout integration" },
    });

    fireEvent.submit(screen.getByRole("button", { name: /send question/i }).closest("form")!);

    expect(await screen.findByText("Your question has been submitted")).toBeInTheDocument();
  });

  it("shows an inline integration error instead of crashing on malformed lead responses", async () => {
    createLeadWithDedup.mockRejectedValue(new Error("Lead submission did not return a lead id."));

    render(<IntegrationQuestionModal open onOpenChange={() => {}} />);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Akash Dahiya" },
    });
    fireEvent.change(screen.getByLabelText("Work Email"), {
      target: { value: "akash@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Question"), {
      target: { value: "Need help with checkout integration" },
    });

    fireEvent.submit(screen.getByRole("button", { name: /send question/i }).closest("form")!);

    await waitFor(() => {
      expect(screen.getByText("Something went wrong. Please try again.")).toBeInTheDocument();
    });
  });
});

it("regular visitors get the topic selector, and a WhatsApp choice only for the two approved topics", () => {
  window.history.replaceState(null, "", "/contact");
  const {container}=render(<MemoryRouter initialEntries={["/contact"]}><Contact /></MemoryRouter>);
  fireEvent.change(container.querySelector('input[name="phone"]')!, {target:{value:"9000000002"}});
  expect(container.querySelector('[name="topic"]')).toHaveValue("general");
  expect(container.querySelector('[name="website-whatsapp"]')).toBeNull();
  fireEvent.change(container.querySelector('[name="topic"]')!, {target:{value:"insurance"}});
  expect(container.querySelector('[name="website-whatsapp"]')).not.toBeChecked();
});
