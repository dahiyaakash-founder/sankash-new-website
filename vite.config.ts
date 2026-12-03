import { createServer, defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

const alias = { "@": path.resolve(__dirname, "./src") };

function prerenderHomepage(): Plugin {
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
          const { renderHomepage } = await renderer.ssrLoadModule("/build/render-homepage.tsx");
          return html.replace("<!--homepage-preview-->", () => renderHomepage());
        } finally {
          await renderer.close();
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
