import { createServer, defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

const alias = { "@": path.resolve(__dirname, "./src") };

type RouteHead = { title: string; description: string; canonical: string; image: string; jsonLd: string };
type RoutePage = { files: string[]; head: RouteHead; html: string; styles?: string[] };

const attr = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Give a prerendered route its own title, description, canonical and social tags.
// Every replacement must land, so a page can never ship with the homepage's head.
function routeHead(html: string, head: RouteHead, fail: (message: string) => never) {
  const swap = (pattern: RegExp, value: string, what: string) => {
    if (!pattern.test(html)) fail("Prerender: missing " + what + " in index.html");
    html = html.replace(pattern, () => value);
  };
  const meta = (key: string, value: string) => swap(
    new RegExp('<meta (name|property)="' + key + '" content="[^"]*"\\s*/?>'),
    '<meta ' + (key.startsWith("og:") ? "property" : "name") + '="' + key + '" content="' + attr(value) + '">', key);
  swap(/<title>[\s\S]*?<\/title>/, "<title>" + attr(head.title) + "</title>", "title");
  swap(/<link rel="canonical" href="[^"]*"\s*\/?>/, '<link rel="canonical" href="' + attr(head.canonical) + '">', "canonical");
  meta("description", head.description);
  meta("og:url", head.canonical);
  meta("og:title", head.title);
  meta("og:description", head.description);
  meta("og:image", head.image);
  meta("twitter:title", head.title);
  meta("twitter:description", head.description);
  meta("twitter:image", head.image);
  swap(/<\/head>/, '<script type="application/ld+json" data-seo-jsonld="true">' + head.jsonLd.replace(/</g, "\\u003c") + "</script></head>", "head end");
  return html;
}

function prerenderHomepage(): Plugin {
  let routeFiles: string[] = [];
  let pages: RoutePage[] = [];
  return {
    name: "prerender-homepage",
    apply: "build",
    transformIndexHtml: {
      // Render before Vite rewrites the logo URL to its production asset.
      order: "pre",
      async handler(html) {
        const renderer = await createServer({
          configFile: false,
          resolve: { alias },
          esbuild: { jsx: "automatic", jsxDev: false },
          server: { middlewareMode: true, hmr: false, watch: null },
          optimizeDeps: { noDiscovery: true },
          appType: "custom",
        });
        try {
          const { renderHomepage, staticRouteFiles, renderHolidayPages, renderEntryPages } = await renderer.ssrLoadModule("/build/render-homepage.tsx");
          routeFiles = staticRouteFiles();
          pages = [...renderHolidayPages(), ...renderEntryPages()];
          // Route pages ride through Vite's HTML pass so their asset URLs are rewritten too.
          const staged = pages.map((page, i) => "<!--route-start:" + i + "-->" + page.html + "<!--route-end-->").join("");
          return html.replace("<!--homepage-preview-->", () =>
            "<!--homepage-start-->" + renderHomepage() + "<!--homepage-end-->"
          ).replace("</div>\n    <script type=\"module\"", () => "</div>" + staged + "\n    <script type=\"module\"");
        } finally {
          await renderer.close();
        }
      },
    },
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const entry = bundle["index.html"];
        if (!entry || entry.type !== "asset") this.error("Built index.html is missing");
        const home = /<!--homepage-start-->[\s\S]*?<!--homepage-end-->/;
        const built: string[] = [];
        const full = entry.source.toString().replace(/<!--route-start:(\d+)-->([\s\S]*?)<!--route-end-->/g, (_all, i, body) => {
          built[+i] = body;
          return "";
        });
        if (!home.test(full)) this.error("Prerender: homepage block is missing");
        entry.source = full;
        const innerHtml = full.replace(home,
            '<noscript><p>Enable JavaScript to open this page. <a href="/">Return to the SanKash homepage</a>.</p></noscript>');
        for (const fileName of routeFiles) {
          this.emitFile({ type: "asset", fileName, source: innerHtml });
        }
        pages.forEach((page, i) => {
          if (!built[i]) this.error("Prerender: no HTML for " + page.files[0]);
          // A page whose styles live in a lazily loaded stylesheet links it, so the built first content is styled before the app starts.
          const links = (page.styles ?? []).map(name => {
            const file = Object.keys(bundle).find(f => f.startsWith("assets/" + name + "-") && f.endsWith(".css"));
            if (!file) this.error("Prerender: no stylesheet for " + name);
            return '<link rel="stylesheet" crossorigin href="/' + file + '">';
          }).join("");
          const source = routeHead(full.replace(home, () => "<div data-route-preview=\"\">" + built[i] + "</div>"), page.head, m => this.error(m))
            .replace("</head>", () => links + "</head>");
          for (const fileName of page.files) this.emitFile({ type: "asset", fileName, source });
        });
      },
    },
  };
}
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react(), prerenderHomepage(), mode === "development" && componentTagger()].filter(Boolean),
  resolve: {
    alias,
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime"],
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react/jsx-runtime", "react-dom", "react-router-dom"],
          "vendor-motion": ["framer-motion"],
          "vendor-supabase": ["@supabase/supabase-js"],
        },
      },
    },
  },
}));
