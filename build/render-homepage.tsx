import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesFromElements, Route, Routes, type RouteObject } from "react-router-dom";
import { routeElements } from "../src/App";
import { StaticRouter } from "react-router-dom/server";
import SiteNavbar from "../src/components/SiteNavbar";
import HomepageHero from "../src/components/home/HomepageHero";
import TrustBar from "../src/components/home/TrustBar";
import Holidays from "../src/pages/Holidays";
import HolidayDestination from "../src/pages/HolidayDestination";
import EmiCalculator, { emiFaqs } from "../src/pages/EmiCalculator";
import SiteLayout from "../src/components/SiteLayout";
import TravelerHero, { TravelerFaqList, travelerFaqs } from "../src/components/travelers/TravelerHero";
import { createBreadcrumbSchema, createFAQSchema } from "../src/components/SEOHead";
import { EMI_CALCULATOR_SEO, FOR_TRAVELERS_SEO } from "../src/lib/site-seo";
import { holidayRoutes } from "../src/lib/holiday-discovery";

// Build the first screen from the same components and links used by the app.
export function renderHomepage() {
  return renderToStaticMarkup(
    <StaticRouter location="/">
      <div data-home-preview="">
        <header><SiteNavbar /></header>
        <main className="pt-16"><HomepageHero /><TrustBar /></main>
      </div>
    </StaticRouter>,
  );
}

// Static hosts can serve these shells even with scripts disabled. Wildcard/details
// still use the SPA fallback, where the inline path check protects the first paint.
export function staticRouteFiles() {
  const files = new Set<string>();
  function visit(routes: RouteObject[], parent = "") {
    for (const route of routes) {
      const path = (route.path?.startsWith("/") ? route.path : [parent, route.path].filter(Boolean).join("/"))
        .replace(/\/\*$/, "").replace(/^\/|\/$/g, "");
      if (path && path !== "index.html" && !/[:*?]/.test(path)) {
        if (path.endsWith(".html")) {
          files.add(path);
        } else {
          files.add(path + ".html");
          files.add(path + "/index.html");
        }
      }
      if (route.children) visit(route.children, path);
    }
  }
  visit(createRoutesFromElements(routeElements));
  // Holiday pages get their own readable HTML below, not the generic shell.
  for (const page of [...holidayRoutes(), EMI_CALCULATOR_SEO, FOR_TRAVELERS_SEO]) for (const file of routeFileNames(page.path)) files.delete(file);
  return [...files, "404.html"];
}

const routeFileNames = (path: string) => [path.slice(1) + ".html", path.slice(1) + "/index.html"];

// The holiday hub and each destination guide, rendered with the same page
// components, copy and calculator the app uses, plus that page's own head tags.
export function renderHolidayPages() {
  return holidayRoutes().map(seo => ({
    files: routeFileNames(seo.path),
    head: { title: seo.title, description: seo.description, canonical: seo.canonical, image: seo.image,
      jsonLd: JSON.stringify(createBreadcrumbSchema(seo.breadcrumbs)) },
    html: renderToStaticMarkup(
      <StaticRouter location={seo.path}>
        <Routes>
          <Route path="/holidays" element={<Holidays />} />
          <Route path="/holidays/:slug" element={<HolidayDestination />} />
        </Routes>
      </StaticRouter>,
    ),
  }));
}

// The calculator and the travellers page are the two other public entry
// points. The calculator is the whole page in its opening state. The
// travellers page is its first screen and its questions list, the parts that
// read the same before and after the app starts.
export function renderEntryPages() {
  const page = (seo: typeof EMI_CALCULATOR_SEO, faqs: { q: string; a: string }[], body: JSX.Element, styles: string[] = []) => ({
    files: routeFileNames(seo.path), styles,
    head: { title: seo.title, description: seo.description, canonical: seo.canonical, image: seo.image,
      jsonLd: JSON.stringify(createFAQSchema(faqs)) },
    html: renderToStaticMarkup(<StaticRouter location={seo.path}>{body}</StaticRouter>),
  });
  return [
    page(EMI_CALCULATOR_SEO, emiFaqs, <EmiCalculator />, ["TravelCalculator"]),
    page(FOR_TRAVELERS_SEO, travelerFaqs, <SiteLayout>
      <TravelerHero />
      <section className="py-10 md:py-20"><div className="container max-w-3xl space-y-3"><TravelerFaqList /></div></section>
    </SiteLayout>),
  ];
}
