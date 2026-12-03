import { createServer, defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

const alias = { "@": path.resolve(__dirname, "./src") };

function prerenderHomepage(): Plugin {
  let routeFiles: string[] = [];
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
          const { renderHomepage, staticRouteFiles } = await renderer.ssrLoadModule("/build/render-homepage.tsx");
          routeFiles = staticRouteFiles();
          return html.replace("<!--homepage-preview-->", () =>
            "<!--homepage-start-->" + renderHomepage() + "<!--homepage-end-->"
          );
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
        const innerHtml = entry.source.toString()
          .replace(/<!--homepage-start-->[\s\S]*?<!--homepage-end-->/,
            '<noscript><p>Enable JavaScript to open this page. <a href="/">Return to the SanKash homepage</a>.</p></noscript>');
        for (const fileName of routeFiles) {
          this.emitFile({ type: "asset", fileName, source: innerHtml });
        }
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
