// Pilot insurance enquiry wrapper. It submits the visitor's normal form
// arguments as the anonymous visitor, relays the database's own answer, and
// only then may wake the existing worker for the lead the database returned.
// Nothing in the request selects a lead, job, owner, template or destination,
// and nothing submitted is logged or echoed.
export type EnquiryDeps = {
  origins: readonly string[];                 // production site and the configured preview
  stage: boolean;                             // delivery-only pilot stage, no agent credentials
  submit: (body: string) => Promise<{ status: number; body: string }>; // anonymous-key save
  wake: (leadId: string) => Promise<unknown>; // service-only website_hello_wake_due(_new_lead_id)
  worker: (token: string) => Promise<unknown>; // one POST to this project's website-hello
};
export type EnquiryResult = { status: number; headers: Record<string, string>; body: string | null; after?: Promise<void> };

// The browser only routes bodies of up to 6000 characters here (18000 bytes at most).
export const maxBody = 20000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const optional = (v: unknown) => v === null || typeof v === "string";
const same = (keys: string[], v: Record<string, unknown>) =>
  Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));

// Exactly what the Contact form sends for a consented insurance enquiry.
const fixed: Record<string, unknown> = {
  _lead_source_page: "contact", _lead_source_type: "contact_form", _insurance_flag: true,
  _quote_file_url: null, _quote_file_name: null, _quote_amount: null, _city: null, _destination_type: null,
  _detected_trip_type: "unknown", _emi_flag: false, _pg_flag: false, _website_url: null,
};
const free = ["_full_name", "_email", "_mobile_number", "_company_name", "_message", "_audience_type", "_metadata_json"];

export function insuranceEnquiry(v: unknown): v is Record<string, unknown> {
  if (!object(v) || !same([...Object.keys(fixed), ...free], v)) return false;
  for (const [k, want] of Object.entries(fixed)) if (v[k] !== want) return false;
  const meta = v._metadata_json, choice = object(meta) ? meta.website_whatsapp : null;
  // Same reading of an Indian mobile as the form's own check.
  const mobile = typeof v._mobile_number === "string"
    ? v._mobile_number.replace(/[\s().-]/g, "").replace(/^(?:\+?91|0)(?=\d{10}$)/, "") : "";
  return typeof v._full_name === "string" && v._full_name.trim() !== ""
    && optional(v._email) && /^[6-9]\d{9}$/.test(mobile)
    && optional(v._company_name) && optional(v._message)
    && ["traveler", "agent", "developer", "partner", "other"].includes(v._audience_type as string)
    && object(meta) && same(["website_whatsapp", "__submission_scope"], meta)
    && typeof meta.__submission_scope === "string" && /^[A-Za-z0-9-]{32,200}$/.test(meta.__submission_scope)
    && object(choice) && same(["version", "granted"], choice)
    && choice.version === "website_enquiry_v1" && choice.granted === true;
}

export function workerUrl(origin: string): string | null {
  try {
    const u = new URL(origin);
    const local = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "kong";
    if ((u.protocol !== "https:" && !(local && u.protocol === "http:")) || u.username || u.password ||
        u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return null;
    return u.origin + "/functions/v1/website-hello";
  } catch { return null; }
}

async function bounded(req: Request): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > maxBody || !req.body) return null;
  const reader = req.body.getReader(), parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBody) { await reader.cancel(); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(all); } catch { return null; }
}

export async function enquiry(req: Request, deps: EnquiryDeps): Promise<EnquiryResult> {
  const origin = req.headers.get("origin") ?? "";
  const allowed = deps.origins.includes(origin);
  const headers: Record<string, string> = { "Cache-Control": "no-store, private", "Vary": "Origin",
    ...(allowed ? { "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS" } : {}) };
  const out = (status: number, body: string | null = null, after?: Promise<void>): EnquiryResult =>
    ({ status, body, after, headers: body === null ? headers : { ...headers, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return out(allowed ? 204 : 403);
  if (req.method !== "POST") return out(405);
  if (!allowed) return out(403);
  const refuse = (status: number) => out(status, '{"error":"invalid_request"}');
  if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) return refuse(415);
  const raw = await bounded(req);
  if (raw === null) return refuse(413);
  let args: unknown;
  try { args = JSON.parse(raw); } catch { return refuse(400); }
  if (!insuranceEnquiry(args)) return refuse(400);

  // One save, as the anonymous visitor. Its answer is relayed untouched; never a second insert.
  let saved: { status: number; body: string };
  try { saved = await deps.submit(JSON.stringify(args)); } catch { return out(502, '{"error":"unavailable"}'); }
  let result: unknown = null;
  if (saved.status === 200) try { result = JSON.parse(saved.body); } catch { /* relayed as received */ }
  const fresh = object(result) && result.is_duplicate === false && !result.error &&
    typeof result.id === "string" && uuid.test(result.id) ? result.id : null;
  if (!fresh || !deps.stage) return out(saved.status, saved.body);

  // Background only: the saved enquiry never depends on it, and it is never replayed.
  const after = (async () => {
    try {
      const token = await deps.wake(fresh);
      if (typeof token === "string" && uuid.test(token)) await deps.worker(token);
    } catch { /* the database reconciles the lease */ }
  })();
  return out(saved.status, saved.body, after);
}
