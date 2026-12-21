// Scheduled queue check. It can do exactly one thing: ask the database for a
// one-use 60s wake and hand it to this project's own website-hello worker.
// Nothing in the request selects a job, phone, template, key or destination,
// and nothing is logged or returned.
export type TickDeps = {
  secret: string;                       // LOVABLE_CRON_SECRET, server-side only
  origin: string;                       // SUPABASE_URL of this project
  wake: () => Promise<unknown>;         // service-role call to website_hello_wake_due()
  http: typeof fetch;
};
export type TickResult = { status: number; sent?: Promise<void> };

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

// PROVISIONAL: stands in for the platform's authenticateCronRequest, whose
// header contract is not published. Swap only this function when a native job
// is attached. Fails closed on a missing, empty or different credential.
export function cronAuthorized(req: Request, secret: string): boolean {
  const given = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
  if (!secret || !given || given.length !== secret.length) return false;
  let different = 0;
  for (let i = 0; i < secret.length; i++) different |= secret.charCodeAt(i) ^ given.charCodeAt(i);
  return different === 0;
}

function workerUrl(origin: string): string | null {
  try {
    const u = new URL(origin);
    const local = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "kong";
    if ((u.protocol !== "https:" && !(local && u.protocol === "http:")) || u.username || u.password ||
        u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return null;
    return u.origin + "/functions/v1/website-hello";
  } catch { return null; }
}

export async function tick(req: Request, deps: TickDeps): Promise<TickResult> {
  if (req.method !== "POST") return { status: 405 };
  if (!cronAuthorized(req, deps.secret)) return { status: 401 };
  const url = workerUrl(deps.origin);
  if (!url) return { status: 503 };
  let token: unknown;
  try { token = await deps.wake(); } catch { return { status: 503 }; }
  if (token == null) return { status: 204 };
  if (typeof token !== "string" || !uuid.test(token)) return { status: 503 };
  // One attempt. The worker authenticates the token itself; a failure is never retried here.
  const sent = (async () => {
    try {
      const res = await deps.http(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(50000),
        headers: { "Content-Type": "application/json", "x-website-dispatch": token as string },
        body: "{}",
      });
      await res.body?.cancel();
    } catch { /* the database reconciles the lease */ }
  })();
  return { status: 204, sent };
}
