// TEMPORARY, private, single-use internal test. Not committed. Delete after the
// operator's one run. No customer, no lead, no job, no gate, no WhatsApp.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { agents } from "../_shared/website-hello.ts";
import { inboxId, processInbox } from "../_shared/website-inbox.ts";
import { lockedTransport, type Tally } from "./transport.ts";

const env = (name: string) => Deno.env.get(name)?.trim() ?? "";
const deadline = Date.parse("2026-12-22T05:35:40Z");
const reference = "SK-2B47A1228256";
const card = {
  title: "WEBSITE LEAD · TRAVEL INSURANCE · INTERNAL TEST ONLY",
  text: "INTERNAL TEST ONLY · TRAVEL INSURANCE · Two adults, Singapore, five days · No call, reply or follow-up.",
};
const empty = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
const summary = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body),
  { status, headers: { "Cache-Control": "no-store", "Content-Type": "application/json" } });

Deno.serve(async req => {
  if (req.method !== "POST") return empty(405);
  const nonce = req.headers.get("x-sk-private-check") ?? "";
  if (Date.now() >= deadline || new URL(req.url).search || !/^[0-9a-f]{64}$/.test(nonce) ||
      ["x-website-dispatch", "x-desk-wake", "x-website-access-check", "x-website-pilot-report-check"]
        .some(name => req.headers.has(name))) return empty(403);
  let text: string;
  try { text = await req.text(); } catch { return empty(403); }
  if (text.length > 8 || text.trim() !== "{}") return empty(403);

  const key = env("MSG91_DESK_CHECK_2B47"), widget = env("MSG91_WEBSITE_WIDGET_TOKEN");
  if (!key || !widget || key === widget || env("WEBSITE_INBOX_MODE") !== "off" ||
      env("WEBSITE_DESK_MODE") !== "pilot" || env("WEBSITE_HELLO_MODE") !== "pilot" ||
      agents.nanci.id !== 630633 || inboxId !== 65737) return empty(503);

  // The database authorisation is used up here, before any provider request.
  try {
    const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"),
      { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await db.rpc("take_website_hello_access_check", { _nonce: nonce });
    if (error || data !== true) return empty(403);
  } catch {
    return empty(403);
  }

  const label = "Website " + card.title.split(" · ")[1] + " " + reference.replace("-", "");
  const { http, tally } = lockedTransport({
    key, widget, reference, label, brief: card.text, inbox: inboxId, agent: 630633, deadline,
    placeholder: "WEBSITE LEAD · Internal routing · " + reference + " · Do not reply",
  });
  const stages = (t: Tally) => t;
  try {
    const out = await processInbox({
      lead_id: crypto.randomUUID(), lease: crypto.randomUUID(), reference, route: "nanci",
      action: "create", source: "contact_form", mode: "live", // local parameter only: no database setting
      channel_id: null, phone_tail: null, tenure: null,
    }, key, widget, async () => Date.now() < deadline, http, card);
    return summary(200, {
      result: ["assigned", "existing", "review", "waiting"].includes(out.result) ? out.result : "review",
      reason: /^[a-z0-9_]{1,40}$/.test(out.reason) ? out.reason : "unlisted",
      channel: Number.isSafeInteger(out.channel) && out.channel! > 0 ? out.channel : null,
      agent: Number.isSafeInteger(out.agent) && out.agent! > 0 ? out.agent : null,
      stages: stages(tally),
    });
  } catch {
    return summary(503, { result: "review", reason: "operation_uncertain", channel: null, agent: null, stages: stages(tally) });
  }
});
