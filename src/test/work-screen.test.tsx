// What staff read on My work: grouped reminders and honest WhatsApp status. Invented data, mocked backend.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const h = vi.hoisted(() => ({ rows: {} as Record<string, unknown[]>, rpc: vi.fn() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ role: "super_admin" }) }));
vi.mock("@/components/ops/work/WorkHours", () => ({ default: () => null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: h.rpc, from: (t: string) => {
  const q: any = new Proxy({}, { get: (_o, k) => k === "then" ? (ok: any) => ok({ data: h.rows[t] ?? [], error: null }) : () => q }); return q; } } }));
import WorkAlerts from "@/components/ops/work/WorkAlerts";
import WorkFeeds from "@/components/ops/work/WorkFeeds";
import { checkHello, groupAlerts, lastCheck, syncLines } from "@/lib/work-service";

const alert = (id: string, audience: string, minute: number, over = {}) => ({ id, case_id: "c1", kind: "first_response", audience, body: "Claim WK-1 needs attention", created_at: `2026-12-28T08:${minute}:00Z`, ...over });
const levels = [alert("a3", "management", 30), alert("a2", "supervisor", 20), alert("a1", "owner", 10)];
const show = (ui: JSX.Element) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
beforeEach(() => { h.rows = {}; h.rpc.mockReset().mockResolvedValue({ data: true, error: null }); });

describe("reminders", () => {
  it("combines only one case's first-response levels, whatever order they arrive in", () => {
    const other = [alert("b1", "management", 40, { case_id: "c2" }), alert("n1", "owner", 41, { kind: "next_action" }), alert("n2", "supervisor", 42, { kind: "next_action" }), alert("s1", "management", 43, { case_id: null, kind: "sync_problem" })];
    const out = groupAlerts([...[...levels].reverse(), ...other]);
    expect(out).toHaveLength(5);
    expect(out.find((g) => g.ids.length > 1)).toMatchObject({ audience: "management", created_at: "2026-12-28T08:30:00Z", ids: ["a1", "a2", "a3"] });
  });
  it("names the claim's visible reason, opens it, and marks only that group read on click", async () => {
    const row = { id: "c1", reference: "WK-1", classification: "claims", reason: "Claim — documents to review", owner_id: null }, open = vi.fn();
    h.rows.work_queue = [row];
    show(<WorkAlerts groups={groupAlerts([...levels, alert("b1", "owner", 15, { case_id: "c2", body: "Claim WK-2 needs attention" })])} failed={false} loading={false} open={open}/>);
    const card = within(await screen.findByRole("article", { name: "Review claim · documents to review" }));
    expect(card.getByText(/Final reminder/)).toBeInTheDocument();
    fireEvent.click(card.getByRole("button", { name: "Open case WK-1" })); expect(open).toHaveBeenCalledExactlyOnceWith(row);
    expect(h.rpc).not.toHaveBeenCalled();
    // Not in this person's queue: no reason and no link.
    expect(within(screen.getByRole("article", { name: "Claim WK-2 needs attention" })).queryByRole("button", { name: /Open case/ })).toBeNull();
    fireEvent.click(card.getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(h.rpc.mock.calls).toEqual(["a3", "a2", "a1"].map((id) => ["work_alert_read", { _id: id }])));
  });
});

describe("WhatsApp status", () => {
  const run = { source: "whatsapp_8102", started_at: "2026-12-28T08:40:00Z", ok: false, note: "whatsapp_report_incomplete", seen: 7, new_events: 0, duplicates: 0, excluded: 0, unexplained_missing: 0 };
  const source = () => ({ key: "whatsapp_8102", enabled: true, connected: true, activation_at: "2026-12-28T00:00:00Z", last_good_sync_at: new Date().toISOString(), gap_from: null, last_error: "whatsapp_report_incomplete", inbound_coverage: "partial", reply_coverage: "unknown" });
  it("shows a partial read as partial, never as failed, complete or a raw code", async () => {
    h.rows = { work_sources: [source()], work_sync_runs: [run] }; const { container } = show(<WorkFeeds/>);
    expect(await screen.findByText("Partial sync")).toBeInTheDocument(); expect(screen.getByText("Check replies in Hello")).toBeInTheDocument();
    expect(await screen.findByText(/Last check .*7 messages checked, 0 cases added.*Some messages may be missing\. Check Hello\./)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/none found|read failed|last successful sync.*08:|whatsapp_report_incomplete/i);
  });
  it("still shows a stopped reader and a real failure", async () => {
    h.rows = { work_sources: [{ ...source(), last_good_sync_at: "2026-12-01T00:00:00Z" }], work_sync_runs: [{ ...run, note: "whatsapp_report_refused" }] }; show(<WorkFeeds/>);
    expect(await screen.findByText("Stale")).toBeInTheDocument(); expect(await screen.findByText(/Read failed: MSG91 refused/)).toBeInTheDocument();
    expect(lastCheck({ ...run, note: "some_code_500" })).toBe("Read failed. Some messages may be missing.");
  });
  it("says the same after Sync now, and flags open WhatsApp cases only", () => {
    expect(syncLines({ result: "checked", sources: { whatsapp_8102: { ok: false, new: 1, error: "whatsapp_report_incomplete" } } })[0]).toMatch(/partial sync, 1 case added.*Check Hello\.$/);
    expect([checkHello({ state: "new", origin: "whatsapp" }), checkHello({ state: "resolved", origin: "whatsapp" }), checkHello({ state: "new", origin: "email", channels: ["email"] })]).toEqual([true, false, false]);
  });
});
