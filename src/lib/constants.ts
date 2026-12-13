/**
 * Central constants for external URLs and shared references.
 * Update these when final production URLs are confirmed.
 */

/** SanKash docs home */
export const SANKASH_DOCS_HOME_URL = "https://docs.sankash.in";

/** SanKash API documentation intro */
export const SANKASH_DOCS_URL = "https://docs.sankash.in/docs/intro";

/** Lending docs */
export const SANKASH_LENDING_DOCS_URL = "https://docs.sankash.in/docs/category/travel-now-pay-later";

/** Insurance docs */
export const SANKASH_INSURANCE_DOCS_URL = "https://docs.sankash.in/docs/travel-insurance-b2b/overview";

/** Payments docs fallback until a dedicated payments section is published */
export const SANKASH_PAYMENTS_DOCS_URL = "https://docs.sankash.in/docs/intro";

/** Agent platform login */
export const AGENT_LOGIN_URL = "https://app.sankash.in/agent/auth/login";

/** Agent platform signup */
export const AGENT_SIGNUP_URL = "https://app.sankash.in/agent/auth/register";

/** Official general public contact, confirmed for voice calls and WhatsApp. */
export const SANKASH_PUBLIC_CONTACT = {
  label: "Call & WhatsApp support",
  number: "+91 92893 06006",
  telephone: "+919289306006",
  callUrl: "tel:+919289306006",
  url: "https://wa.me/919289306006",
  hours: "Monday–Friday, 10 AM–7 PM IST",
} as const;
