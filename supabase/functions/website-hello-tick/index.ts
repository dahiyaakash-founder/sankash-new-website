import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { tick } from "../_shared/website-tick.ts";

const env = (key: string) => Deno.env.get(key)?.trim() ?? "";

// Scheduled entry point only. No visitor, staff session or request body can start a run.
Deno.serve(async req => {
  const out = await tick(req, {
    secret: env("LOVABLE_CRON_SECRET"),
    origin: env("SUPABASE_URL"),
    http: fetch,
    wake: async () => {
      const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"),
        { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await db.rpc("website_hello_wake_due");
      if (error) throw Error("database");
      return data;
    },
  });
  if (out.sent) {
    // deno-lint-ignore no-explicit-any
    const runtime = (globalThis as any).EdgeRuntime;
    if (runtime?.waitUntil) runtime.waitUntil(out.sent); else await out.sent;
  }
  return new Response(null, { status: out.status, headers: { "Cache-Control": "no-store" } });
});
