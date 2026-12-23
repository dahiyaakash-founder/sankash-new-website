/**
 * Centralized analytics tracking for GA4, Google Ads, and Meta Pixel.
 * 
 * GA4: window.gtag('event', ...)
 * Meta: window.fbq('track', ...) / window.fbq('trackCustom', ...)
 * 
 * All events are safe to call even if scripts haven't loaded yet.
 * Debug mode logs to console in development.
 */

// Extend window for gtag and fbq
declare global {
  interface Window {
    gtag?: (...args: any[]) => void;
    fbq?: (...args: any[]) => void;
    dataLayer?: any[];
  }
}

const IS_DEV = import.meta.env.DEV;
const IS_OPS_ROUTE = () => window.location.pathname.startsWith("/ops");

interface EventParams {
  page_path?: string;
  page_type?: string;
  source_type?: string;
  audience_type?: string;
  lead_source_type?: string;
  trip_amount?: number;
  file_uploaded?: boolean;
  file_type?: string;
  destination_type?: string;
  cta_location?: string;
  cta_label?: string;
  [key: string]: any;
}

// ── Page classification ──

export function classifyPage(pathname: string): string {
  // Internal ops traffic — kept separable from the public marketing funnel.
  if (pathname.startsWith("/ops")) return "internal_ops";
  // Agent-sent customers applying for a loan — its own operational funnel.
  if (pathname.startsWith("/cce")) return "cce_loan_application";
  if (pathname === "/") return "homepage";
  if (pathname.startsWith("/holidays")) return "holidays";
  if (pathname.startsWith("/for-travel-agents")) return "agent";
  if (pathname.startsWith("/for-travelers")) return "traveler";
  if (pathname.startsWith("/developers")) return "integrations";
  if (pathname.startsWith("/solutions")) return "solutions";
  if (pathname.startsWith("/emi-calculator")) return "emi_calculator";
  if (pathname.startsWith("/contact")) return "contact";
  if (pathname.startsWith("/about")) return "about";
  if (pathname.startsWith("/insurance")) return "insurance";
  if (pathname.startsWith("/lending")) return "lending";
  if (pathname.startsWith("/payments")) return "payments";
  return "other";
}

// ── Session-scoped, non-PII context ──

/** The first public pathname of this browsing session (entry page). */
let LANDING_PAGE: string | null = null;

export function getLandingPage(): string {
  if (LANDING_PAGE) return LANDING_PAGE;
  try {
    const stored = sessionStorage.getItem("sk_landing_page");
    if (stored) {
      LANDING_PAGE = stored;
      return stored;
    }
    const current = window.location.pathname;
    sessionStorage.setItem("sk_landing_page", current);
    LANDING_PAGE = current;
    return current;
  } catch {
    return window.location.pathname;
  }
}

/**
 * Random, session-scoped correlation id used to stitch the anonymous
 * itinerary funnel stages together. Contains no personal data.
 */
export function getFunnelSessionId(): string {
  try {
    const existing = sessionStorage.getItem("sk_funnel_sid");
    if (existing) return existing;
    const generated = `f_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    sessionStorage.setItem("sk_funnel_sid", generated);
    return generated;
  } catch {
    return "f_unavailable";
  }
}

/**
 * Core tracking function. Sends to GA4 + Meta + console (dev).
 * Skips /ops routes entirely. Never throws — analytics must not block user flows.
 */
export function trackEvent(eventName: string, params: EventParams = {}) {
  try {
    trackEventUnsafe(eventName, params);
  } catch (err) {
    if (IS_DEV) console.warn("[Analytics] tracking failed (non-blocking):", err);
  }
}

function trackEventUnsafe(eventName: string, params: EventParams = {}) {
  if (IS_OPS_ROUTE()) return;

  const enrichedParams = {
    page_path: window.location.pathname,
    page_type: classifyPage(window.location.pathname),
    landing_page: getLandingPage(),
    funnel_session_id: getFunnelSessionId(),
    ...params,
  };


  // GA4
  if (window.gtag) {
    window.gtag("event", eventName, enrichedParams);
  }

  // Google Ads conversions — fire on confirmed success events only
  if (window.gtag) {
    const gadsConversions: Record<string, string> = {
      demo_request_submit: "AW-939281479/cilNCO7wzJMcEMeY8b8D",
      contact_form_submit: "AW-939281479/SxRgCPHwzJMcEMeY8b8D",
      sandbox_request_submit: "AW-939281479/9o-wCPTwzJMcEMeY8b8D",
      production_request_submit: "AW-939281479/3P-YCPfwzJMcEMeY8b8D",
      traveler_unlock_submit: "AW-939281479/H-TwCPrwzJMcEMeY8b8D",
      traveler_emi_enquiry: "AW-939281479/EBPACIXeipgcEMeY8b8D",
    };
    const sendTo = gadsConversions[eventName];
    if (sendTo) {
      window.gtag("event", "conversion", { send_to: sendTo });
      if (IS_DEV) {
        console.log(
          `%c[GAds] conversion → ${sendTo}`,
          "color: #f59e0b; font-weight: bold;"
        );
      }
    }
  }

  // Meta Pixel — map to standard events where possible
  if (window.fbq) {
    const metaMapping: Record<string, string> = {
      contact_form_submit: "Lead",
      demo_request_submit: "Lead",
      sandbox_request_submit: "Lead",
      production_request_submit: "Lead",
      traveler_unlock_submit: "Lead",
      traveler_emi_enquiry: "Lead",
      integration_question_submit: "Lead",
      traveler_quote_upload: "InitiateCheckout",
      agent_quote_upload: "InitiateCheckout",
      emi_calculator_view: "ViewContent",
      agent_signup_click: "CompleteRegistration",
    };

    const standardEvent = metaMapping[eventName];
    if (standardEvent) {
      window.fbq("track", standardEvent, { content_name: eventName, ...enrichedParams });
    } else {
      window.fbq("trackCustom", eventName, enrichedParams);
    }
  }

  // Dev debug logging
  if (IS_DEV) {
    console.log(
      `%c[Analytics] ${eventName}`,
      "color: #0891b2; font-weight: bold;",
      enrichedParams
    );
  }
}

// ── SPA Page View ──

export function trackPageView(pathname: string) {
  if (pathname.startsWith("/ops")) return;

  // Ensure the entry page is recorded on the very first view of the session.
  getLandingPage();

  const pageType = classifyPage(pathname);


  // GA4 page_view
  if (window.gtag) {
    window.gtag("config", "G-TY2M6S2EKS", { page_path: pathname });
  }

  // Meta PageView
  if (window.fbq) {
    window.fbq("track", "PageView");
  }

  // Audience-specific page view events
  const audiencePageEvents: Record<string, string> = {
    agent: "page_view_agent",
    traveler: "page_view_traveler",
    integrations: "page_view_integrations",
    emi_calculator: "page_view_emi",
  };

  const audienceEvent = audiencePageEvents[pageType];
  if (audienceEvent) {
    trackEvent(audienceEvent, { page_path: pathname, page_type: pageType });
  }

  if (IS_DEV) {
    console.log(
      `%c[Analytics] page_view`,
      "color: #059669; font-weight: bold;",
      { page_path: pathname, page_type: pageType }
    );
  }
}

// ── Lead / conversion events ──

export const trackContactFormSubmit = (params: { source_type: string; audience_type: string }) =>
  trackEvent("contact_form_submit", params);

export const trackDemoRequestSubmit = (params: { audience_type?: string }) =>
  trackEvent("demo_request_submit", { source_type: "demo_request", ...params });

export const trackSandboxRequestSubmit = () =>
  trackEvent("sandbox_request_submit", { source_type: "sandbox_access_request", audience_type: "developer" });

export const trackProductionRequestSubmit = () =>
  trackEvent("production_request_submit", { source_type: "production_access_request", audience_type: "developer" });

export const trackTravelerQuoteUpload = (params: { file_uploaded: boolean; file_type?: string }) =>
  trackEvent("traveler_quote_upload", { audience_type: "traveler", ...params });

export const trackTravelerUnlockSubmit = (params: {
  trip_amount?: number;
  form_context?: string;
  lead_source_type?: string;
  cta_location?: string;
  anonymous_to_contactable?: boolean;
}) =>
  trackEvent("traveler_unlock_submit", { audience_type: "traveler", source_type: "traveler_quote_unlock", ...params });

export const trackAgentQuoteUpload = (params: { file_uploaded: boolean; file_type?: string }) =>
  trackEvent("agent_quote_upload", { audience_type: "agent", ...params });

export const trackIntegrationQuestionSubmit = () =>
  trackEvent("integration_question_submit", { source_type: "integration_query", audience_type: "developer" });

// ── Commercial intent / CTA click events ──

export const trackAgentSignupClick = (params?: { cta_location?: string }) =>
  trackEvent("agent_signup_click", { audience_type: "agent", ...params });

export const trackAgentLoginClick = (params?: { cta_location?: string }) =>
  trackEvent("agent_login_click", { audience_type: "agent", ...params });

export const trackGetStartedAgentClick = (params?: { cta_location?: string }) =>
  trackEvent("get_started_agent_click", { audience_type: "agent", ...params });

export const trackUploadQuoteClick = (params?: { audience_type?: string; cta_location?: string }) =>
  trackEvent("upload_quote_click", params);

export const trackBookDemoClick = (params?: { cta_location?: string }) =>
  trackEvent("book_demo_click", params);

export const trackGetSandboxAccessClick = () =>
  trackEvent("get_sandbox_access_click", { audience_type: "developer" });

export const trackEmiCalculatorView = () =>
  trackEvent("emi_calculator_view", { source_type: "emi_calculator" });

export const trackEmiAmountChange = (params: { trip_amount: number; tenure?: number; emi_type?: string }) =>
  trackEvent("emi_amount_change", params);

export const trackDocsClick = (params?: { source_page?: string; source_cta?: string }) =>
  trackEvent("docs_click", { source_type: "docs", ...params });

export const trackSupportClick = (params?: { source_page?: string }) =>
  trackEvent("support_click", { source_type: "support", ...params });

// ── Engagement events ──

export const trackQuoteAnalysisRequested = (params?: { audience_type?: string }) =>
  trackEvent("quote_analysis_requested", params);

export const trackItineraryAnalysisOpened = () =>
  trackEvent("itinerary_analysis_opened", { source_type: "ops_itinerary" });

export const trackTravelerEmiEnquirySubmit = (params: { destination?: string; budget?: string }) =>
  trackEvent("traveler_emi_enquiry", { audience_type: "traveler", source_type: "traveler_emi_enquiry", ...params });

// ── Sprint 0: measurement instrumentation (no UX changes) ──

/** Canonical traveler intents used across entry points. */
export type TravelerPath = "review_quote" | "check_emi" | "build_trip";

/** Contexts in which a contact/lead capture UI can open. */
export type LeadFormContext =
  | "traveler_emi_enquiry"
  | "traveler_quote_unlock"
  | "traveler_refine_trip"
  | "traveler_manual_review"
  | "agent_quote_review";

/** Fires when a visitor picks one of the traveler journeys from any entry point. */
export const trackTravelerPathClick = (params: {
  traveler_path: TravelerPath;
  cta_location: string;
}) =>
  trackEvent("traveler_path_click", { audience_type: "traveler", ...params });

/** Fires when a contact/lead capture UI actually becomes visible. */
export const trackLeadFormOpen = (params: {
  form_context: LeadFormContext;
  cta_location?: string;
  audience_type?: string;
}) => trackEvent("lead_form_open", params);

/** Fires on meaningful client-side validation or submission failures. No PII. */
export const trackLeadFormError = (params: {
  form_context: LeadFormContext;
  error_type: string;
  audience_type?: string;
}) => trackEvent("lead_form_error", params);

/**
 * Normalized success event. Used only where no success event previously existed
 * (agent quote review); existing success events are left intact and not duplicated.
 */
export const trackLeadSubmit = (params: {
  form_context: LeadFormContext;
  lead_source_type?: string;
  audience_type?: string;
  cta_location?: string;
  anonymous_to_contactable?: boolean;
}) => trackEvent("lead_submit", params);

// ── Anonymous itinerary funnel (stitched via funnel_session_id) ──

export const trackItineraryUploadSuccess = (params: {
  audience_type?: string;
  file_count?: number;
}) => trackEvent("itinerary_upload_success", { audience_type: "traveler", ...params });

export const trackItineraryPreviewShown = (params?: {
  audience_type?: string;
  parsing_confidence?: string;
  contact_captured?: boolean;
}) => trackEvent("itinerary_preview_shown", { audience_type: "traveler", ...params });

export const trackItineraryUnlockOpen = (params: {
  form_context: LeadFormContext;
  cta_location?: string;
}) => trackEvent("itinerary_unlock_open", { audience_type: "traveler", ...params });

// ── Holiday discovery (no amounts, files, text inputs or query strings) ──

/** A visitor changed the monthly budget or tenure themselves. Counts only. */
export const trackHolidayBudgetSearch = (params: { source_type: "homepage" | "holidays"; tenure: number; match_count: number }) =>
  trackEvent("holiday_budget_search", { audience_type: "traveler", ...params });

/** A visitor picked one of the six sample destinations. */
export const trackHolidayExampleSelect = (params: { destination_type: string; action: "calculator" | "guide" | "brief"; tenure?: number; cta_location?: string }) =>
  trackEvent("holiday_example_select", { audience_type: "traveler", ...params });

/** A visitor typed or corrected a whole-trip total for a local estimate. The amount is never sent. */
export const trackHolidayEstimate = (params: { action: "manual" | "correction"; tenure: number; cta_location: string }) =>
  trackEvent("holiday_manual_estimate", { audience_type: "traveler", ...params });

/** A visitor asked for help: their own agent brief, a quote review or the EMI enquiry. */
export const trackHolidayHelpIntent = (params: { action: "agent_brief_copy" | "quote_review" | "emi_help" | "emi_callback" | "calculator"; cta_location: string }) =>
  trackEvent("holiday_help_intent", { audience_type: "traveler", ...params });
