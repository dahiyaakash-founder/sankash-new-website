import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

// The MSG91 key and the worker's signing key stay on SanKash infrastructure.
// This relay can only lease one item, recheck it, close its lease or record STOP.
const uuid = (x: unknown) => typeof x === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x);
const positive = (x: unknown) => Number.isSafeInteger(x) && Number(x) > 0;
const decode = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const fail = (status: number) => new Response(null, { status });
const ok = (value: unknown) => Response.json(value, { headers: { "cache-control": "no-store" } });

async function readLimited(req: Request) {
  if (!req.body || Number(req.headers.get("content-length")) > 2048) return null;
  const reader = req.body.getReader();
  let raw = "";
  const decoder = new TextDecoder("utf8", { fatal: true });
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return raw + decoder.decode();
    if ((size += value.byteLength) > 2048) {
      await reader.cancel();
      return null;
    }
    raw += decoder.decode(value, { stream: true });
  }
}

async function authenticate(req: Request) {
  const publicKey = Deno.env.get("WEBSITE_HELLO_WORKER_PUBLIC_KEY");
  const sig = req.headers.get("x-website-signature");
  if (!publicKey || !sig || sig.length !== 88 || req.method !== "POST" ||
      req.headers.get("content-type") !== "application/json") return null;
  const raw = await readLimited(req);
  if (!raw) return null;
  const key = await crypto.subtle.importKey("raw", decode(publicKey), "Ed25519", false, ["verify"]);
  const signed = new TextEncoder().encode("sankash:website-hello:v1\n" + raw);
  if (!await crypto.subtle.verify("Ed25519", key, decode(sig), signed)) return null;
  const input = JSON.parse(raw) as Record<string, unknown>;
  if (!input || !Number.isSafeInteger(input.ts) || Math.abs(Date.now() - Number(input.ts)) > 45000 ||
      !uuid(input.nonce)) return null;
  return input;
}

Deno.serve(async req => {
  const input = await authenticate(req).catch(() => null);
  if (!input) return fail(403);
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const url = Deno.env.get("SUPABASE_URL");
  if (!url || !service) return fail(503);
  try {
    const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const call = async (name: string, args: Record<string, unknown>) => {
      const { data, error } = await db.rpc(name, args);
      if (error) throw Error("rpc");
      return data;
    };
    if (input.op === "claim") {
      if (Object.keys(input).length !== 3) return fail(400);
      // A unique, time-limited nonce is consumed even if the queue is empty.
      const job = await call("website_hello_claim_once", { _nonce: input.nonce });
      return job ? ok(job) : fail(204);
    }
    if (input.op === "stop") {
      if (typeof input.phone !== "string" || !/^[6-9]\d{9}$/.test(input.phone)) return fail(400);
      return await call("suppress_website_hello", { _phone: input.phone }) === true ? ok(true) : fail(503);
    }
    if (!uuid(input.id) || !uuid(input.lease)) return fail(400);
    const lease = { _lead_id: input.id, _lease: input.lease };
    if (input.op === "check") return ok(await call("website_hello_permitted", lease) === true);
    if (input.op !== "finish" || typeof input.result !== "string" ||
        !["existing","accepted","waiting","review","suppressed","assigned"].includes(input.result) ||
        typeof input.reason !== "string" || !/^[a-z0-9_]{1,40}$/.test(input.reason) ||
        (input.provider != null && (typeof input.provider !== "string" || !/^[A-Za-z0-9_.:-]{1,64}$/.test(input.provider))) ||
        (input.channel != null && !positive(input.channel)) ||
        (input.agent != null && !positive(input.agent))) return fail(400);
    const saved = await call("finish_website_hello", {
      ...lease, _result: input.result, _provider_id: input.provider ?? null,
      _channel_id: input.channel ?? null, _agent_id: input.agent ?? null, _reason: input.reason,
    });
    return saved === true ? ok(true) : fail(409);
  } catch {
    // Never log the signed body, a lead ID, a phone number or a provider response.
    return fail(503);
  }
});
