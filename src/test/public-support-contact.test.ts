import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { fireEvent, render, cleanup } from "@testing-library/react";
import { SANKASH_PUBLIC_CONTACT } from "@/lib/constants";
import { organizationSchema } from "@/components/SEOHead";
import WhatsAppSupportLink from "@/components/WhatsAppSupportLink";
import { trackSupportClick } from "@/lib/analytics";

vi.mock("@/lib/analytics", () => ({ trackSupportClick: vi.fn() }));

describe("authorized public partner-support contact", () => {
  it("routes the authorized number to voice calling and WhatsApp", () => {
    expect(SANKASH_PUBLIC_CONTACT.number).toBe("+91 92893 06006");
    expect(SANKASH_PUBLIC_CONTACT.callUrl).toBe("tel:+919289306006");
    expect(SANKASH_PUBLIC_CONTACT.url).toBe("https://wa.me/919289306006");
    expect(organizationSchema.telephone).toBe("+919289306006");
    expect(organizationSchema.contactPoint.telephone).toBe("+919289306006");
  });

  it("limits staffed hours to Monday through Friday, 10 AM to 7 PM IST", () => {
    expect(SANKASH_PUBLIC_CONTACT.hours).toBe("Monday–Friday, 10 AM–7 PM IST");
  });

  it.each(["Call +91 92893 06006", "Chat on WhatsApp (opens in a new tab)"])(
    "preserves support-click tracking for %s",
    (name) => {
      vi.mocked(trackSupportClick).mockClear();
      const view = render(createElement(WhatsAppSupportLink, { sourcePage: "contact" }));
      const link = view.getByRole("link", { name });
      link.addEventListener("click", (event) => event.preventDefault());
      fireEvent.click(link);
      expect(trackSupportClick).toHaveBeenCalledExactlyOnceWith({ source_page: "contact" });
      cleanup();
    },
  );
});