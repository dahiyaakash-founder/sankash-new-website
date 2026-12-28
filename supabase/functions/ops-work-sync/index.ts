// Disabled read-only sync entrypoint. Two callers only: the database schedule, with a one-use token it issued seconds earlier, or a signed-in active
// super admin. Never called from page render. It returns "off" until work is switched on, before any credential or provider is touched.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { runWork } from "../_shared/work/worker.ts";
import { credentials } from "../_shared/work/gmail.ts";
import { summarise } from "../_shared/work/model.ts";

Deno.serve(async (req) => {
  const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST" || new URL(req.url).search) return response({ error: "invalid_request" }, 405);
  const token = req.headers.get("Authorization"), wake = req.headers.get("x-work-wake");
  if (wake === null ? !token?.startsWith("Bearer ") : !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(wake)) return response({ error: "not_allowed" }, 401);
  try {
    const text = await req.text(); if (text.length > 16 || text.trim() !== "{}") return response({ error: "invalid_request" }, 400);
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    if (wake !== null) {
      const { data: ok, error } = await db.rpc("work_take_wake", { _token: wake });
      if (error || ok !== true) return response({ error: "not_allowed" }, 403);
    } else {
      const client = createClient(url, anon, { global: { headers: { Authorization: token! } }, auth: { persistSession: false } });
      const { data, error } = await client.auth.getUser();
      if (error || !data.user) return response({ error: "not_allowed" }, 401);
      const uid = data.user.id;
      const { data: isAdmin } = await client.rpc("has_role", { _user_id: uid, _role: "super_admin" });
      const { data: profile } = await client.from("profiles").select("status").eq("user_id", uid).maybeSingle();
      if (!isAdmin || profile?.status !== "active") return response({ error: "not_allowed" }, 403);
    }
    const result = await runWork(db, {
      http: (url, init) => fetch(url, init), now: () => new Date(), summarise,
      emailCredentials: () => credentials((name) => Deno.env.get(name)),
      helloKey: () => Deno.env.get("MSG91_AUTHKEY") || null,
    });
    // The schedule learns only whether the run happened; counts stay on the admin screen.
    return response(wake !== null ? { result: result.result } : result);
  } catch { return response({ error: "work_sync_unavailable" }, 503); } // no raw payloads, exceptions or credentials logged
});
