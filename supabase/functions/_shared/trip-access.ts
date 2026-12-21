// The lead used downstream must come from a trusted decision. A caller's ID
// is only a lookup key. Queue and report operations have no guest capability.
export type TripAction = "analyze" | "contact" | "refresh" | "outcome" | "enrich";
export type TripAccess =
  | { kind: "guest" | "staff" | "service"; leadId: string }
  | { kind: "queue"; leadId: null };

export function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

export function internalRequest(request: Request, secret: string | undefined) {
  return !!secret && request.headers.get("authorization") === "Bearer " + secret;
}

interface Authority {
  internal: boolean;
  resolveGuest: (id: string, token: string, action: TripAction) => Promise<string | null>;
  visibleStaffLead: (id: string) => Promise<string | null>;
}

export async function authorizeTrip(
  body: unknown, action: TripAction, authority: Authority,
): Promise<TripAccess | null> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { lead_id: id, review_token: token } = body as Record<string, unknown>;
  if (id === undefined) {
    if (authority.internal && ["refresh", "outcome", "enrich"].includes(action)) {
      return { kind: "queue", leadId: null };
    }
    return null;
  }
  if (!uuid(id)) return null;
  if (authority.internal) return { kind: "service", leadId: id };
  if (action === "enrich") return null;
  if (token !== undefined) {
    if (action === "outcome" || !uuid(token)) return null;
    const leadId = await authority.resolveGuest(id, token, action);
    return leadId && leadId === id ? { kind: "guest", leadId } : null;
  }
  if (action === "contact") return null;
  const leadId = await authority.visibleStaffLead(id);
  return leadId && leadId === id ? { kind: "staff", leadId } : null;
}

export function failure(headers: Record<string, string>, status = 403) {
  return Response.json({ error: status === 405 ? "Method not allowed" : "Request not permitted" },
    { status, headers });
}
