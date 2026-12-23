# Frontend architecture

- Keep the general public voice and WhatsApp identity in one shared constant and reuse the public support-link component for repeated placements and structured data; this prevents contact and accessibility drift without touching protected contacts.
- Holiday discovery (home budget panel, /holidays, /holidays/:slug, quote estimate) derives every figure from `src/lib/travel-estimates.ts` through `src/lib/holiday-discovery.ts`; never add a second calculator or per-destination pricing, so one set of terms and rounding applies everywhere.
- Keep the visitor's budget and tenure in tab storage (`use-holiday-plan`), not the URL; this keeps financial inputs out of page-view records and avoids indexable filter URLs.
- Indexable holiday routes are prerendered by the Vite plugin from `holidayRoutes()` with their own head tags; add a new indexable holiday page there and in `public/sitemap.xml`, and run `node build/check-prerender.mjs` after a build, so no route ships the homepage's metadata.
