// Protected sync. Started only by the verified owner's own signed-in session or by the Lovable job; never by page render.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { workEntry } from "../_shared/work/entry.ts";
import { runWork } from "../_shared/work/worker.ts";
import { credentials } from "../_shared/work/gmail.ts";
import { helloSession } from "../_shared/work/hello.ts";
import { reportKey } from "../_shared/work/report.ts";
import { summarise } from "../_shared/work/model.ts";

const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (work: Promise<unknown>) => void } }).EdgeRuntime;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const { status, body } = await workEntry(req, {
    scheduler: authenticateCronRequest,
    owner: async (authorization) => {
      const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
      const { data, error } = await client.auth.getUser();
      if (error || !data.user) return 401;
      const { data: owner, error: denied } = await client.rpc("work_is_private_owner");
      return denied || owner !== true ? 403 : 200;
    },
    background: runtime?.waitUntil ? (work) => runtime.waitUntil!(work) : undefined,
    run: () => runWork(createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } }), {
      http: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20000) }), // a stuck provider must never use up the run
      now: () => new Date(), summarise,
      emailCredentials: () => credentials((name) => Deno.env.get(name)),
      helloKey: () => helloSession((name) => Deno.env.get(name)), reportKey: () => reportKey((name) => Deno.env.get(name)),
    }),
  });
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
});
