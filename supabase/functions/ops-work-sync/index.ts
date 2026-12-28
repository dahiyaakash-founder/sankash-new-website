// Disabled read-only sync entrypoint. No cron and no calls from page render. Admin session + active Ops profile required.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { runWork } from "../_shared/work/worker.ts";
import { summarise } from "../_shared/work/model.ts";

Deno.serve(async (req) => {
  const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST" || new URL(req.url).search) return response({ error: "invalid_request" }, 405);
  const token = req.headers.get("Authorization");
  if (!token?.startsWith("Bearer ")) return response({ error: "not_allowed" }, 401);
  try {
    const text = await req.text(); if (text.length > 16 || text.trim() !== "{}") return response({ error: "invalid_request" }, 400);
    const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const client = createClient(url, anon, { global: { headers: { Authorization: token } }, auth: { persistSession: false } });
    const { data, error } = await client.auth.getUser();
    if (error || !data.user) return response({ error: "not_allowed" }, 401);
    const uid = data.user.id;
    const { data: isAdmin } = await client.rpc("has_role", { _user_id: uid, _role: "super_admin" });
    const { data: profile } = await client.from("profiles").select("status").eq("user_id", uid).maybeSingle();
    if (!isAdmin || profile?.status !== "active") return response({ error: "not_allowed" }, 403);
    const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    return response(await runWork(db, {
      http: (url, init) => fetch(url, init), now: () => new Date(), summarise,
      // The approved private connection is chosen by name, set separately by the operator. There is no default or fallback to another connection,
      // and the reader still checks the connected account before every sync.
      emailCredentials: () => {
        const name = Deno.env.get("OPS_EMAIL_CONNECTION_KEY_NAME");
        if (!name || !/^GOOGLE_MAIL_API_KEY(?:_\d+)?$/.test(name)) return null;
        const lovableKey = Deno.env.get("LOVABLE_API_KEY"), connectionKey = Deno.env.get(name);
        return lovableKey && connectionKey ? { lovableKey, connectionKey } : null;
      },
      helloKey: () => Deno.env.get("MSG91_AUTHKEY") || null,
    }));
  } catch { return response({ error: "work_sync_unavailable" }, 503); } // no raw payloads, exceptions or credentials logged
});
