// The owner's Sync now button. The backend is mocked; nothing is read.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const h = vi.hoisted(() => ({ owner: true, on: true, invoke: vi.fn() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ role: "super_admin" }) }));
vi.mock("@/components/ops/work/WorkHours", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", () => {
  const rows: Record<string, () => unknown> = { work_settings: () => ({ workers_enabled: h.on }), work_sources: () => [{ key: "gmail_stream", enabled: h.on, connected: h.on, activation_at: "2026-12-28T00:00:00Z" }], work_sync_runs: () => [] };
  const from = (t: string) => { const q: any = new Proxy({}, { get: (_o, k) => k === "then" ? (ok: any) => ok({ data: rows[t](), error: null }) : () => q }); return q; };
  return { supabase: { from, rpc: async () => ({ data: h.owner, error: null }), functions: { invoke: h.invoke } } };
});
import WorkFeeds from "@/components/ops/work/WorkFeeds";
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><WorkFeeds /></QueryClientProvider>);
beforeEach(() => { h.owner = true; h.on = true; h.invoke.mockReset(); });
describe("Sync now", () => {
  it("sends one empty request however often it is pressed, and reports each feed plainly", async () => {
    let done!: (v: unknown) => void; h.invoke.mockReturnValue(new Promise((r) => { done = r; }));
    show(); const b = await screen.findByRole("button", { name: "Sync now" }); await waitFor(() => expect(b).toBeEnabled());
    fireEvent.click(b); fireEvent.click(b); fireEvent.click(b);
    await waitFor(() => expect(h.invoke).toHaveBeenCalledExactlyOnceWith("ops-work-sync", { body: {} }));
    done({ data: { result: "checked", sources: { gmail_stream: { ok: true, new: 3 }, whatsapp_8102: { ok: false, new: 0, error: "hello_permission_missing" } } }, error: null });
    expect(await screen.findByText("Company email: up to date, 3 cases added (may include older messages)")).toBeInTheDocument();
    expect(screen.getByText("WhatsApp inbox 8102: needs attention, MSG91 read permission is missing")).toBeInTheDocument();
  });
  it("stays disabled until the operator activates it", async () => {
    h.on = false; show(); const b = await screen.findByRole("button", { name: "Sync now" });
    await screen.findByText(/Not switched on yet/); expect(b).toBeDisabled(); fireEvent.click(b); expect(h.invoke).not.toHaveBeenCalled();
  });
  it("is not shown to another admin", async () => {
    h.owner = false; show(); await screen.findByText("Company email"); await waitFor(() => expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull());
  });
});
