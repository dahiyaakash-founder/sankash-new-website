// Who may start a sync. Two separate doors, chosen by the exact request body, and a refusal at one never tries the other:
//   {}                      the verified owner's own signed-in session (Sync now)
//   {"trigger":"schedule"}  the Lovable job, checked with the platform's own job credential
export type Entry = {
  scheduler: (req: Request) => Response | null; // null = accepted
  owner: (authorization: string) => Promise<200 | 401 | 403>;
  run: () => Promise<unknown>;
};
export function trigger(text: string): "owner" | "schedule" | null {
  if (text.length > 64) return null;
  let body: unknown; try { body = JSON.parse(text); } catch { return null; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const entries = Object.entries(body);
  if (!entries.length) return "owner";
  return entries.length === 1 && entries[0][0] === "trigger" && entries[0][1] === "schedule" ? "schedule" : null;
}
export async function workEntry(req: Request, entry: Entry): Promise<{ status: number; body: unknown }> {
  if (req.method !== "POST" || new URL(req.url).search) return { status: 405, body: { error: "invalid_request" } };
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return { status: 401, body: { error: "not_allowed" } };
  try {
    const by = trigger(await req.text());
    if (!by) return { status: 400, body: { error: "invalid_request" } };
    if (by === "schedule") {
      const refused = entry.scheduler(req);
      if (refused) return { status: refused.status, body: { error: "not_allowed" } };
    } else {
      const status = await entry.owner(authorization);
      if (status !== 200) return { status, body: { error: "not_allowed" } };
    }
    return { status: 200, body: await entry.run() };
  } catch { return { status: 503, body: { error: "work_sync_unavailable" } }; }
}
