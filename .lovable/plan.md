# Conversion audit — SanKash (read-only, no changes made)

Audit of the live code for the homepage, `/for-travelers`, itinerary upload/review, EMI entry and the agent page, read against Jul–Sep production numbers (falling visitors, ~78% bounce, 1.7–1.9 pages/visit, ~80s sessions, ~30 contactable leads/month plus a near-equal pile of anonymous itinerary uploads).

---

## 1–3. Top 5 conversion leaks

### Leak 1 — Every "Check EMI" link lands on a page area that cannot capture anything
**Where:** `src/pages/ForTravelers.tsx` line 362 (`id="emi-section"`) vs line 437 (the actual `TravelerEmiEnquiry` form section, which has no id). Linked from `src/components/home/HomepageHero.tsx:52`, `src/components/home/StickyMobileCTA.tsx:25`, `ForTravelers.tsx:614` (assistant chip), `src/components/travelers/BuildMyTrip.tsx:12`.

**Evidence:** `#emi-section` is a read-only indicative-EMI card — an amount input and three tenure rows, ending in a disclaimer. There is no submit, no phone field, no CTA out of it. The only EMI capture form (`TravelerEmiEnquiry`) sits in the *next* section, one more scroll down, unlinked.

**Why it matters:** `traveler_emi_enquiry` is the single largest contactable source. Every EMI CTA on the site currently drops the visitor just short of the form that produces those leads, on a site where the average visitor sees 1.7 pages and stays 80 seconds.

**Smallest fix:** Move the `id="emi-section"` anchor to the enquiry section (or add `id="emi-enquiry"` and repoint the four links), and add one primary button under the indicative card that scrolls to the form.
**Class:** Lovable/UI

---

### Leak 2 — Homepage has zero capture; it only forwards traffic
**Where:** `src/pages/Index.tsx` (Hero → TrustBar → AgentToolkit → AgentValueProp → SecondaryPaths → HomepageCTA), `src/components/home/HomepageHero.tsx:39-64`.

**Evidence:** Every homepage action is a cross-page `Link` or an external agent-portal link. No field is ever shown on `/`. `/` takes ~40% of all pageviews.

**Why it matters:** At 1.66–1.86 pages/visit, a large share of sessions are homepage-only. Those visitors currently have no way to convert without a page change.

**Smallest fix:** Put the existing `TravelerEmiEnquiry` component (destination + budget + month + mobile — already built and already the top source) directly on the homepage below the hero. No new logic, reuse as-is.
**Class:** Lovable/UI

---

### Leak 3 — Duplicate closing CTA block on the homepage
**Where:** `src/pages/Index.tsx` lines 31–32 — `<HomepageCTA />` rendered twice.

**Evidence:** The identical "Ready to get started?" section renders back-to-back.

**Why it matters:** Visible defect on the highest-traffic page; adds a dead scroll length at the exact point where bounce is decided, and makes the page's one closing action read as broken.

**Smallest fix:** Delete the duplicate line.
**Class:** Lovable/UI

---

### Leak 4 — Anonymous itinerary uploads are created as leads with no contact route back
**Where:** `src/components/travelers/TravelerQuoteUploader.tsx:229-247` (creates `full_name: "Traveler (anonymous)"`, `lead_source_type: "itinerary_upload"` at upload time), contact gating at lines 384-392 and 408-492.

**Evidence:** Contact is only requested when the user asks to unlock, refine, or add files. A user who reads the preview and leaves is stored permanently as an uncontactable record.

**Why it matters:** Roughly half of monthly intake is this anonymous bucket (23–31/month). It is the largest single pool of already-interested, already-engaged users the business cannot call.

**Smallest fix:** Keep the gating logic exactly as Codex built it; strengthen only the unlock affordance on the preview — a persistent, single, high-contrast "Get my full review on WhatsApp" bar under the preview rather than an inline link.
**Class:** Lovable/UI (any change to when the gate fires is Codex/logic and out of scope)

---

### Leak 5 — The capture dialog is only measured on success, so its drop-off is invisible
**Where:** `src/components/travelers/TravelerQuoteUploader.tsx:201-207` (`openLeadCapture` fires no analytics), line 436/484 (`trackTravelerUnlockSubmit` on success only); `src/lib/analytics.ts`.

**Evidence:** `openLeadCapture` sets state and opens the dialog with no `trackEvent`. Same in `TravelerEmiEnquiry.tsx` — the only event fires after a successful insert. Phone-validation failures (`setPhoneError`, line 412) are never tracked. The traveler entry cards (`ForTravelers.tsx:206-260`) call `scrollToUploader`/`scrollToEmi`/`scrollToBuildTrip` with no click event.

**Why it matters:** We can see leads created, but not how many people opened a capture step and abandoned it. Without that, no sprint below can be proved or disproved.

**Smallest fix:** Add `lead_form_open` (with context), `lead_form_error` and `traveler_path_click` (with `cta_location`) via the existing `trackEvent` helper.
**Class:** tracking/measurement

---

## 4. Fix classification summary

| # | Leak | Class |
|---|------|-------|
| 1 | EMI anchor points at a read-only card | Lovable/UI |
| 2 | No capture on the homepage | Lovable/UI |
| 3 | Duplicate `HomepageCTA` | Lovable/UI |
| 4 | Weak unlock affordance on anonymous preview | Lovable/UI |
| 5 | No funnel events on capture open/abandon | tracking/measurement |

Nothing here needs a Codex/logic change. Gating rules, classification and dedup stay untouched.

---

## 5. Recommended first sprint (3 changes, no redesign)

1. **Instrument first** — add `lead_form_open`, `lead_form_error`, `traveler_path_click`. Ship alone and let it run ~3 days so there is a baseline to compare against.
2. **Repoint the EMI anchors + delete the duplicate CTA** — smallest possible edits, both on the highest-traffic paths (Leak 1 + Leak 3).
3. **Put `TravelerEmiEnquiry` on the homepage** below the hero (Leak 2), reusing the existing component untouched.

Leak 4 is deliberately held for sprint two — it needs the sprint-one instrumentation to be measurable.

**Success metric:** contactable leads per 1,000 visitors, split by source, compared 14 days before vs 14 days after — not raw lead count, since visitor volume is declining month over month.

---

## 6. Analytics blind spots that would prevent proving the sprint worked

- **No form-open or abandon events.** Only successful submissions are tracked, so a change to a form's prominence cannot be attributed.
- **No scroll-depth or section-view events on `/for-travelers`.** The only proxy is `markTravelerIntentSignal("viewed_emi_section")` (`ForTravelers.tsx:129-148`), which writes to a session store, not to GA4 — so we cannot tell whether visitors ever reach the EMI enquiry section today.
- **No `cta_location` on the traveler entry cards or the sticky mobile bar,** so we cannot attribute leads to the entry path that produced them.
- **Anonymous → contactable is not a measurable funnel.** `traveler_quote_upload` fires on upload and `traveler_unlock_submit` fires on unlock, but they carry no shared identifier, so the conversion rate between them can only be estimated from the database.
- **`/cce` is unclassified.** `classifyPage` (`analytics.ts:40-53`) returns `"other"`, so agent-sent loan applicants are mixed into generic traffic and inflate bounce and pages/visit for the marketing funnel.
- **No `landing_page` dimension on lead events,** so homepage-originated leads cannot be separated from `/for-travelers`-originated ones — which is exactly what sprint change 3 needs to prove.
