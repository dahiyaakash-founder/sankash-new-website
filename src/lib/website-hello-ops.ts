import { supabase } from "@/integrations/supabase/client";

export type HelloStatus = {
  state: string;
  reference: string;
  route: "jaya" | "shibani" | "ayushi";
  agent_id: number | null;
  channel_id: number | null;
  accepted: boolean;
  opted_in: boolean;
  reason: string | null;
};

// Narrow interface for the staff RPCs from 0006 and 0007, including nullable
// results for out-of-scope leads. Avoid importing any worker functionality.
type Result<T> = PromiseLike<{ data: T | null; error: unknown }>;
const staff = supabase as unknown as {
  rpc(name: "website_hello_status", args: { _lead_id: string }): Result<HelloStatus>;
  rpc(name: "stop_website_hello", args: { _lead_id: string }): Result<boolean>;
  rpc(name: "website_hello_find", args: { _reference: string }): Result<string>;
};
export const getHelloStatus = (id: string) => staff.rpc("website_hello_status", { _lead_id: id });
export const stopHello = (id: string) => staff.rpc("stop_website_hello", { _lead_id: id });
export function findHello(search: string) {
  const ref = search.trim().toUpperCase();
  if (!/^SK-[0-9A-F]{12}$/.test(ref)) return null;
  return staff.rpc("website_hello_find", { _reference: ref });
}
