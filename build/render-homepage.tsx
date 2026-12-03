import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesFromElements, type RouteObject } from "react-router-dom";
import { routeElements } from "../src/App";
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
  return [...files, "404.html"];
}
