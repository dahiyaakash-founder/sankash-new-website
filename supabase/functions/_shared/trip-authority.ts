import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { authorizeTrip, internalRequest, type TripAction } from "./trip-access.ts";

const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

async function activeStaff(req: Request) {
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ") || authorization === "Bearer " + anonKey) return null;
  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await caller.auth.getUser(authorization.slice(7));
  if (error || !data.user || data.user.is_anonymous) return null;

  const id = data.user.id;
  const [profile, roles] = await Promise.all([
    caller.from("profiles").select("status").eq("user_id", id).maybeSingle(),
    caller.from("user_roles").select("role").eq("user_id", id),
  ]);
  if (profile.error || roles.error || profile.data?.status !== "active") return null;
  const names = (roles.data ?? []).map(row => row.role as string);
  if (!names.some(role => ["super_admin", "admin", "team_supervisor", "team_member"].includes(role))) return null;
  return { caller, names };
}

export async function allowReport(req: Request) {
  if (internalRequest(req, serviceKey)) return true;
  const staff = await activeStaff(req);
  return !!staff?.names.some(role => role === "super_admin" || role === "admin");
}

export function getTripAccess(req: Request, body: unknown, action: TripAction) {
  return authorizeTrip(body, action, {
    internal: internalRequest(req, serviceKey),
    async resolveGuest(id, token, scope) {
      // This service-only RPC can resolve an existing capability, never issue one.
      const { data, error } = await createClient(url, serviceKey).rpc("resolve_trip_access", {
        _lead_id: id, _token: token, _action: scope,
      });
      return !error && typeof data === "string" ? data : null;
    },
    async visibleStaffLead(id) {
      const staff = await activeStaff(req);
      if (!staff) return null;
      // Scope with the staff JWT, so the same owner/supervisor RLS applies as in Ops.
      const { data, error } = await staff.caller.from("leads").select("id").eq("id", id).maybeSingle();
      return !error && data ? data.id : null;
    },
  });
}
