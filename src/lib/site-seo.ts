// Head tags for the public entry pages that ship their own built HTML.
// The page components and the build both read these, so the tags a crawler
// gets in the file match what the running page sets. index.html carries the
// home values as plain text; a test keeps the two in step.
const SITE_URL = "https://www.sankash.in";

export const HOME_SEO = {
  title: "SanKash — Holidays on a Monthly Budget, Travel EMI & Agent Tools",
  description: "See where your monthly budget could take you, check the EMI on a holiday quote from any agent, or use SanKash EMI, insurance and payment tools as a travel agent.",
  image: SITE_URL + "/trips/maldives.webp",
};

export const EMI_CALCULATOR_SEO = {
  path: "/emi-calculator",
  title: "Travel EMI Calculator — Holiday and Tour Package EMI Calculator | SanKash",
  description: "Estimate monthly EMI for holidays and tour packages across 3, 6, 9, 12, 18 and 24-month tenures with SanKash's travel EMI calculator.",
  canonical: SITE_URL + "/emi-calculator",
  image: SITE_URL + "/trips/bali.webp",
};

export const FOR_TRAVELERS_SEO = {
  path: "/for-travelers",
  title: "Travel EMI — Pay for Your Holiday in Easy Monthly Instalments | SanKash",
  description: "Edit your whole-trip group total, review processing fees and illustrative monthly amounts, then choose whether to share your phone number for help.",
  canonical: SITE_URL + "/for-travelers",
  image: SITE_URL + "/trips/kashmir.webp",
};
