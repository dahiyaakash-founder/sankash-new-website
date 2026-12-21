import { getTripAccess } from "../_shared/trip-authority.ts";
import { failure } from "../_shared/trip-access.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import {
  refreshLeadTripIntelligence,
} from "../_shared/lead-trip-intelligence.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function triggerOutcomeLearning(leadId: string) {
  const url = `${SUPABASE_URL}/functions/v1/process-trip-outcome-learning`;
  const request = fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
    body: JSON.stringify({ lead_id: leadId }),
  }).catch((error) => {
    console.warn("process-trip-outcome-learning trigger failed:", error);
  });

  const edgeRuntime = (globalThis as unknown as { EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void } }).EdgeRuntime;
  if (edgeRuntime?.waitUntil) {
    edgeRuntime.waitUntil(request);
  }
}

interface RefreshRequest {
  lead_id?: string;
  reason?: string;
  limit?: number;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") return failure(corsHeaders, 405);

  try {
    const body = (req.body === null ? {} : await req.json().catch(() => null)) as RefreshRequest;
    const access = await getTripAccess(req, body, "refresh");
    if (!access) return failure(corsHeaders);
    const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    if (access.kind !== "queue") {
      const result = await refreshLeadTripIntelligence({
        supabaseAdmin,
        leadId: access.leadId,
        reason: access.kind === "guest" ? "build_trip_created" : body.reason ?? "manual_refresh",
      });
      triggerOutcomeLearning(access.leadId);

      return new Response(JSON.stringify({ success: true, mode: "single", result: access.kind === "guest" ? undefined : result }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const limit = Math.max(1, Math.min(25, body.limit ?? 10));
    const { data: jobs, error } = await supabaseAdmin
      .from("trip_intelligence_refresh_queue")
      .select("lead_id, reason")
      .eq("status", "pending")
      .lte("due_at", new Date().toISOString())
      .order("requested_at", { ascending: true })
      .limit(limit);

    if (error) throw error;

    const results = [];
    for (const job of jobs ?? []) {
      const result = await refreshLeadTripIntelligence({
        supabaseAdmin,
        leadId: job.lead_id,
        reason: job.reason ?? "queued_refresh",
      });
      triggerOutcomeLearning(job.lead_id);
      results.push(result);
    }

    return new Response(JSON.stringify({
      success: true,
      mode: "queue",
      processed: results.length,
      results,
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("refresh-trip-intelligence error:", error);
    return new Response(JSON.stringify({ error: "We could not complete your request. Please try again." }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
