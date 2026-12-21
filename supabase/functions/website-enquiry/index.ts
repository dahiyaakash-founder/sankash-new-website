import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { enquiry, workerUrl } from "../_shared/website-enquiry.ts";

const env = (key: string) => Deno.env.get(key)?.trim() ?? "";
// The production site and the project preview. No other page can post here.
const origins = ["https://www.sankash.in", "https://sankash.in",
  "https://id-preview--f3637cff-ff4a-4ee4-be18-4feb3d95829c.lovable.app"];

Deno.serve(async req => {
  const base = env("SUPABASE_URL"), anon = env("SUPABASE_ANON_KEY");
  const out = await enquiry(req, {
    origins,
    // Same conditions as the worker's delivery-only rehearsal: no staff or agent credential.
    stage: env("WEBSITE_HELLO_TEST_STAGE") === "first_contact_delivery" && env("WEBSITE_HELLO_MODE") === "pilot" &&
      env("WEBSITE_INBOX_MODE") === "off" && !env("WEBSITE_HELLO_PILOT_CHAT") && !env("MSG91_WEBSITE_SERVICE_AGENT"),
    // Customer input always runs as the anonymous visitor, never with the service key.
    submit: async body => {
      if (!anon) throw Error("config");
      const res = await fetch(base + "/rest/v1/rpc/upsert_lead_with_dedup", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15000), body,
        headers: { apikey: anon, Authorization: "Bearer " + anon, "Content-Type": "application/json" },
      });
      return { status: res.status, body: await res.text() };
    },
    wake: async leadId => {
      const db = createClient(base, env("SUPABASE_SERVICE_ROLE_KEY"),
        { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await db.rpc("website_hello_wake_due", { _new_lead_id: leadId });
      if (error) throw Error("database");
      return data;
    },
    worker: async token => {
      const url = workerUrl(base);
      if (!url) return;
      const res = await fetch(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(50000), body: "{}",
        headers: { "Content-Type": "application/json", "x-website-dispatch": token },
      });
      await res.body?.cancel();
    },
  });
  if (out.after) {
    // deno-lint-ignore no-explicit-any
    const runtime = (globalThis as any).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(out.after); else await out.after;
  }
  return new Response(out.body, { status: out.status, headers: out.headers });
});
