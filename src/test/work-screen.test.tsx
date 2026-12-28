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
import WorkOverview, { coverageLines } from "@/components/ops/work/WorkOverview";
import { MemoryRouter } from "react-router-dom";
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

describe("operations overview", () => {
  const none = { total: 0, pending: 0, completed: 0 }, cover = { on: true, last_read: "2026-12-28T09:00:00Z", partial: false, failed: false, earlier: "reading" as const, read_to: "2026-12-10T00:00:00+05:30", first_found: "2026-12-04", missing: true };
  const data = { total: 9, pending: 6, completed: 2, lost: 1, new: 4, in_progress: 1, waiting_customer: 1, review: 2, older_pending: 5, opted_out: 1, unassigned: 4, ages: { day: 1, three: 2, week: 2, over: 1 },
    sources: { whatsapp_8102: { total: 5, pending: 4, completed: 1 }, gmail_claims: { total: 4, pending: 2, completed: 1 } }, queues: { claims: none, support: { total: 9, pending: 6, completed: 2 } }, owners: [{ owner_id: "me", name: "Invented", pending: 2 }] };
  const open = () => { h.rpc.mockImplementation(async (n: string) => ({ data: n === "work_coverage" ? { whatsapp_8102: cover, gmail_stream: { ...cover, on: false, earlier: "waiting", missing: false } } : data, error: null })); return show(<MemoryRouter><WorkOverview userId="me"/></MemoryRouter>); };
  it("shows every source and type equally, with each number leading to exactly its list", async () => {
    open(); const link = (name: RegExp) => screen.getByRole("link", { name });
    await screen.findByText("Requests received from 1 Dec 2026");
    for (const [name, want] of [[/^Pending\s*6/, "status=pending"], [/^Completed\s*2$/, "status=completed"], [/WhatsApp inbox 8102.*5/, "source=whatsapp_8102"], [/Insurance group.*0/, "source=gmail_insurance"], [/Support group.*0/, "source=gmail_support"], [/Claims group.*4/, "source=gmail_claims"], [/More than 7 days.*1/, "age=over"], [/Unassigned.*4/, "owner=none"], [/^You.*2/, "owner=me"]] as const)
      expect(screen.getAllByRole("link", { name })[0].getAttribute("href"), String(name)).toContain(want);
    expect(link(/^Claims\s*0 pending/).getAttribute("href")).toContain("queue=claims"); expect(screen.getByText(/5 of the pending requests were added from past messages/)).toBeInTheDocument();
  });
  it("never claims full coverage while anything is unread or WhatsApp is only a report", async () => {
    open(); expect(await screen.findByText(/earlier days still being added, checked up to 10 Dec; MSG91 gave nothing before 4 Dec\. Some messages may be missing/)).toBeInTheDocument();
    expect(screen.getByText(/Group email: reading is switched off; mail since 1 Dec not fully read yet/)).toBeInTheDocument(); expect(await screen.findByText(/Still incomplete/)).toBeInTheDocument();
    expect(coverageLines({ whatsapp_8102: { ...cover, earlier: "done", missing: false }, gmail_stream: { ...cover, earlier: "done" } })[0]).toContain("Some messages may be missing"); expect(coverageLines(null)[0]).toMatch(/unknown/);
  });
  it("shows no zero when the counts cannot be loaded", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: "x" } }); const { container } = show(<MemoryRouter><WorkOverview userId="me"/></MemoryRouter>); expect(await screen.findByRole("alert")).toHaveTextContent("Counts are unavailable"); expect(container.textContent).not.toMatch(/\b0\b/);
  });
});
