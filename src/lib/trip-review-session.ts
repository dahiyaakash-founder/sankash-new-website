// No review credentials in persisted state, lead metadata, URLs or analytics.
// Key per trip so parallel reviews and Ops views cannot inherit one another's access.
const sessions = new Map<string, { token: string; until: number }>();
let submissionScope: string | undefined;

export function pageSubmissionScope() {
  return submissionScope ??= crypto.randomUUID();
}

export function saveReviewSession(id: string, token: unknown) {
  if (typeof token !== "string" || !token) return;
  const now = Date.now();
  for (const [key, session] of sessions) {
    if (session.until <= now) sessions.delete(key);
  }
  sessions.set(id, { token, until: now + 2 * 60 * 60 * 1000 });
}

export function reviewToken(id: string) {
  const session = sessions.get(id);
  if (!session) return undefined;
  if (session.until > Date.now()) return session.token;
  sessions.delete(id);
  return undefined;
}

export function withReviewSession<T extends { lead_id: string }>(request: T) {
  const token = reviewToken(request.lead_id);
  return token ? { ...request, review_token: token } : request;
}
