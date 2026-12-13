import { describe, expect, it } from "vitest";
import { SANKASH_WHATSAPP_SUPPORT } from "@/lib/constants";

describe("authorized public partner-support contact", () => {
  it("routes the authorized number to WhatsApp, not a voice call", () => {
    expect(SANKASH_WHATSAPP_SUPPORT.number).toBe("+91 92893 06006");
    expect(SANKASH_WHATSAPP_SUPPORT.url).toBe("https://wa.me/919289306006");
    expect(SANKASH_WHATSAPP_SUPPORT.url).not.toMatch(/^tel:/);
  });

  it("limits staffed hours to Monday through Friday, 10 AM to 7 PM IST", () => {
    expect(SANKASH_WHATSAPP_SUPPORT.hours).toBe("Monday–Friday, 10 AM–7 PM IST");
  });
});