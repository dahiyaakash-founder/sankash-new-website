import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import SiteNavbar from "../src/components/SiteNavbar";
import HomepageHero from "../src/components/home/HomepageHero";
import TrustBar from "../src/components/home/TrustBar";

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
