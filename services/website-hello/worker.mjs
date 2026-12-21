// Node 24, SanKash host only. No dependencies, website DB login or browser session.
import { createHash, createPrivateKey, randomUUID, sign, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { processJob, inbound, template } from "./provider.ts";

const hash = text => createHash("sha256").update(text).digest("hex");
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const target = "/functions/v1/website-hello";

export function makeRelay(endpoint, privateKey, http = fetch) {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.pathname !== target || url.username || url.password ||
      url.search || url.hash || privateKey.asymmetricKeyType !== "ed25519") throw Error("invalid configuration");
  return async command => {
    const body = JSON.stringify({ ...command, nonce: randomUUID(), ts: Date.now() });
    const signature = sign(null, Buffer.from("sankash:website-hello:v1\n" + body), privateKey);
    const response = await http(url.href, {
      method: "POST", body, signal: AbortSignal.timeout(7000), redirect: "error",
      headers: { "content-type": "application/json", "x-website-signature": signature.toString("base64") },
    });
    if (response.status === 204 && command.op === "claim") return null;
    if (response.status !== 200) throw Error("relay unavailable");
    return response.json();
  };
}

// Short-lived hints when Hello's list response omits the actual message body.
// Only an exact sender number + enquiry reference is evidence for assignment.
export function messageHints() {
  const seen = new Map();
  return {
    add(phone, ref) {
      if (seen.size >= 1000) seen.delete(seen.keys().next().value);
      seen.set(hash(phone + ":" + ref), Date.now() + 15 * 60_000);
    },
    matches(phone, ref) {
      return (seen.get(hash(phone + ":" + ref)) ?? 0) > Date.now();
    },
  };
}

export async function runOne(config, relay, hints, http = fetch) {
  const pilot = config.mode === "pilot";
  if (!config.auth || config.approved !== template || (!pilot && config.mode !== "live") ||
      (pilot && !/^[0-9a-f]{64}$/.test(config.pilotHash))) return "off";
  const job = await relay({ op: "claim" });
  if (!job) return "idle";
  if (!uuid.test(job.lead_id) || !uuid.test(job.lease)) throw Error("invalid lease");
  const lease = { id: job.lead_id, lease: job.lease };
  const permitted = async () => await relay({ op: "check", ...lease }) === true;
  const outcome = pilot && hash(job.phone) !== config.pilotHash
    ? { result: "review", reason: "pilot_mismatch" }
    : await processJob(job, config.auth, permitted, http, () => hints.matches(job.phone, job.reference));
  if (outcome.reason === "stop_received" && await relay({ op: "stop", phone: job.phone }) !== true) {
    throw Error("stop not confirmed");
  }
  if (await relay({ op: "finish", ...lease, ...outcome }) !== true) throw Error("lease not confirmed");
  return outcome.result;
}

export function hookHandler(secret, relay, hints) {
  if (!secret || secret.length < 32) throw Error("missing hook secret");
  const expected = Buffer.from(secret);
  return async (req, res) => {
    const reply = status => { res.writeHead(status); res.end(); };
    const given = Buffer.from(req.headers["x-sk-website-hook"] || "");
    if (req.method !== "POST" || req.url !== "/website-hello/inbound" ||
        given.length !== expected.length || !timingSafeEqual(given, expected)) return reply(403);
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        if ((size += chunk.length) > 16384) return reply(413);
        chunks.push(chunk);
      }
      const event = inbound(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (event?.stop && await relay({ op: "stop", phone: event.phone }) !== true) return reply(503);
      if (event?.reference) hints.add(event.phone, event.reference);
      return reply(200);
    } catch (error) {
      return reply(error instanceof SyntaxError ? 400 : 503);
    }
  };
}

async function main(env) {
  const relay = makeRelay(env.WEBSITE_HELLO_URL, createPrivateKey(readFileSync(env.WEBSITE_HELLO_KEY_FILE)));
  const config = {
    mode: env.WEBSITE_HELLO_MODE, pilotHash: env.WEBSITE_HELLO_PILOT_HASH,
    approved: env.WEBSITE_HELLO_APPROVED_TEMPLATE, auth: env.MSG91_AUTHKEY,
  };
  if (config.auth && config.auth === env.WEBSITE_HELLO_HOOK) throw Error("distinct secrets required");
  const hints = messageHints();
  const server = createServer({ requestTimeout: 10000, headersTimeout: 8000 },
    hookHandler(env.WEBSITE_HELLO_HOOK, relay, hints));
  // Bind locally behind SanKash's TLS reverse proxy. Start STOP before any sends.
  await new Promise((resolve, reject) => server.once("error", reject).listen(9182, "127.0.0.1", resolve));
  let closing = false;
  const shutdown = () => { closing = true; server.close(); };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  while (!closing) {
    let delay = 30000;
    try {
      const outcome = await runOne(config, relay, hints);
      if (!["idle", "off"].includes(outcome)) {
        console.info("Website Hello result", outcome);
        delay = 2000;
      }
    } catch {
      // Never repeat a send after a timeout. The DB moves stale claims to Ops review.
      console.error("Website Hello unavailable. Check Ops and service health.");
    }
    if (!closing) await sleep(delay, undefined, { ref: false });
  }
}

if (import.meta.main) main(process.env).catch(() => {
  console.error("Website Hello worker failed to start. Check private configuration.");
  process.exitCode = 1;
});
