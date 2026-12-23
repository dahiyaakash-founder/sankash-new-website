// "Add EMI to a quote": the generic agent link and QR, the calculator landing
// they open, the holiday examples and the label saved with an explicit
// enquiry. Local mocks only; nothing here reaches a network.
import { webcrypto } from "node:crypto";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_LINK, AGENT_QR_LINK, QR_ROWS, agentOrigin } from "@/lib/agent-quote";
import { callbackState, readCallback } from "@/lib/emi-callback";
import { calculateEmi, defaultEmiType, formatINR } from "@/lib/emi-calculator";
import { AGENT_LOGIN_URL } from "@/lib/constants";
import { EMI_CALCULATOR_SEO } from "@/lib/site-seo";
import EmiCalculator from "@/pages/EmiCalculator";
import ForTravelers from "@/pages/ForTravelers";
import ForTravelAgents from "@/pages/ForTravelAgents";

const { rpc, invoke, events } = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn(), events: [] as [string, Record<string, unknown>][] }));
vi.mock("@/lib/analytics", async () => {
  const actual = await vi.importActual<typeof import("@/lib/analytics")>("@/lib/analytics");
  const out: Record<string, unknown> = { ...actual };
  for (const key of Object.keys(actual)) if (key.startsWith("track")) out[key] = (params: Record<string, unknown> = {}) => { events.push([key, params]); };
  out.trackEvent = (name: string, params: Record<string, unknown> = {}) => { events.push([name, params]); };
  return out;
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, functions: { invoke }, auth: { getSession: async () => ({ data: { session: null } }) } } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const saved = { data: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", is_duplicate: false } };
beforeEach(() => {
  events.length = 0; sessionStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  HTMLElement.prototype.scrollIntoView = () => {};
  HTMLElement.prototype.hasPointerCapture = () => false;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
});
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); vi.restoreAllMocks(); });

const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search + l.hash}
  <Link to="/emi-calculator">go plain</Link><Link to="/emi-calculator?via=agent_quote">go link</Link><Link to="/emi-calculator?via=agent_qr">go code</Link>
</output>; };
const site = (at: string) => render(<MemoryRouter initialEntries={[at]}><Where /><Routes>
  <Route path="/emi-calculator" element={<EmiCalculator />} />
  <Route path="/for-travelers" element={<ForTravelers />} />
  <Route path="/for-travel-agents" element={<ForTravelAgents />} />
</Routes></MemoryRouter>);
const where = () => screen.getByTestId("where").firstChild!.textContent;
const go = (name: string) => fireEvent.click(screen.getByRole("link", { name }));
const form = () => within(document.getElementById("emi-form")!);
const box = (id: string) => document.getElementById("emi-" + id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(box(id), { target: { value } });
const choose = async (id: string, option: string) => {
  fireEvent.keyDown(box(id), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
};
const send = () => form().getByRole("button", { name: "Request my callback" });
const lastSave = () => rpc.mock.calls.at(-1)![1];
const trip = () => screen.getByRole("textbox", { name: "Trip amount" });
const agentEvents = () => events.filter(e => e[0] === "agent_quote_link");
const conversions = () => events.filter(e => e[0] === "traveler_emi_enquiry");
const prompt = /Your agent handles the booking\. Ask SanKash about EMI\./;

// The literal supplied with the request, kept apart from the app's copy.
const SUPPLIED = `111111100000111101110011001111111 100000100011011100101101101000001 101110100100110010100000101011101
101110100111111111101011001011101 101110100111101001111001001011101 100000101011110111110100101000001
111111101010101010101010101111111 000000000101100111000100100000000 100101101000111010100101010100000
011100001111110011001000111100011 011111111010011010111110101110101 001100001110110000100101110011011
111011101111001010111101111101010 100011010010101100101000101011011 000101100001111110010101011100110
011110011111001011101101001010010 101011100100100101001110101011010 011100010010100011001101000101010
000100110010011001001000000000111 001111010100000100000110110100010 000110111111011101010001110100010
010000011000010101010010111100011 110100110010101010011100001010101 011011011010011100101110100101010
100010110001010011001101111110001 000000001010111011011010100011011 111111100100000001101100101011110
100000101101010101100110100010001 101110100100011100110110111111011 101110101111010111100111101011100
101110100101000110000011110011001 100000100010001001100100100000000 111111101011111110001101110010010`.split(/\s+/);

// A small reader for a 33 x 33 (version 4) byte-mode code, without error correction.
function readQr(rows: string[]) {
  const n = rows.length, m = rows.map(r => [...r].map(Number));
  const bitsOf = [...[0, 1, 2, 3, 4, 5, 7, 8].map(i => m[8][i]), ...[7, 5, 4, 3, 2, 1, 0].map(i => m[i][8])];
  const format = parseInt(bitsOf.join(""), 2) ^ 0b101010000010010;
  const masks = [
    (r: number, c: number) => (r + c) % 2 === 0, (r: number) => r % 2 === 0, (_: number, c: number) => c % 3 === 0,
    (r: number, c: number) => (r + c) % 3 === 0, (r: number, c: number) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r: number, c: number) => (r * c) % 2 + (r * c) % 3 === 0, (r: number, c: number) => ((r * c) % 2 + (r * c) % 3) % 2 === 0,
    (r: number, c: number) => ((r + c) % 2 + (r * c) % 3) % 2 === 0,
  ];
  const mask = masks[(format >> 10) & 7];
  const fixed = (r: number, c: number) => (r < 9 && c < 9) || (r < 9 && c >= n - 8) || (r >= n - 8 && c < 9) || r === 6 || c === 6 ||
    (r >= 24 && r <= 28 && c >= 24 && c <= 28);
  const bits: number[] = [];
  let up = true;
  for (let c = n - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let i = 0; i < n; i++) {
      const r = up ? n - 1 - i : i;
      for (const cc of [c, c - 1]) if (!fixed(r, cc)) bits.push(m[r][cc] ^ (mask(r, cc) ? 1 : 0));
    }
    up = !up;
  }
  const words = Array.from({ length: Math.floor(bits.length / 8) }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(""), 2));
  const [blocks, length] = ({ 1: [1, 80], 0: [2, 32], 3: [2, 24], 2: [4, 9] } as Record<number, number[]>)[format >> 13];
  const data = Array.from({ length: blocks }, (_, b) => Array.from({ length }, (_, i) => words[i * blocks + b])).flat();
  const stream = data.map(w => w.toString(2).padStart(8, "0")).join("");
  expect(stream.slice(0, 4)).toBe("0100");
  const size = parseInt(stream.slice(4, 12), 2);
  return Array.from({ length: size }, (_, i) => String.fromCharCode(parseInt(stream.slice(12 + i * 8, 20 + i * 8), 2))).join("");
}

describe("the fixed agent label", () => {
  it("accepts only the two exact single-parameter addresses", () => {
    expect(agentOrigin("?via=agent_quote")).toBe("agent_quote");
    expect(agentOrigin("?via=agent_qr")).toBe("agent_qr");
    for (const bad of ["", "?via=", "?via=agent", "?via=AGENT_QR", "?via=agent_quote&via=agent_qr", "?via=agent_qr&via=agent_qr",
      "?via=agent_quote&phone=9000000001", "?utm_source=x&via=agent_qr", "?via=agent_qr%20", "?VIA=agent_qr", "?via[]=agent_qr", "?source=agent_quote"])
      expect(agentOrigin(bad)).toBeNull();
    expect(agentOrigin("?via=agent_qr", "#plan=120000-6")).toBeNull();
    expect(AGENT_LINK).toBe("https://www.sankash.in/emi-calculator?via=agent_quote");
    expect(AGENT_QR_LINK).toBe("https://www.sankash.in/emi-calculator?via=agent_qr");
  });

  it("is read from navigation state only as one of the two values and never with an example", () => {
    expect(readCallback(callbackState({ amount: 150000, origin: "agent_qr" }))).toEqual({ amount: 150000, origin: "agent_qr" });
    expect(readCallback({ estimateAmount: 150000, enquiryOrigin: "partner_42" })).toEqual({ amount: 150000 });
    expect(readCallback({ estimateAmount: 150000, enquiryOrigin: ["agent_qr"] })).toEqual({ amount: 150000 });
    expect(readCallback({ estimateAmount: 96000, example: "bali", enquiryOrigin: "agent_qr" })).not.toHaveProperty("origin");
    expect(readCallback({ estimateAmount: 96000, example: "atlantis", enquiryOrigin: "agent_qr" })).toEqual({ amount: 96000 });
    expect(callbackState({ amount: 150000 })).toEqual({ estimateAmount: 150000 });
  });
});

describe("Add EMI to a quote on the agent page", () => {
  it("matches the supplied QR, which reads as the calculator address", () => {
    expect(QR_ROWS).toEqual(SUPPLIED);
    expect(readQr(QR_ROWS)).toBe(AGENT_QR_LINK);
  });

  it("opens only when pressed, copies the link, falls back to manual selection and prepares a crisp PNG", async () => {
    site("/for-travel-agents");
    expect(screen.queryByRole("dialog")).toBeNull();
    for (const login of screen.getAllByRole("link", { name: "Agent Login" })) expect(login).toHaveAttribute("href", AGENT_LOGIN_URL);
    expect(screen.getAllByRole("button", { name: /Upload a Quote/ }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Add EMI to a quote" }));
    const panel = within(await screen.findByRole("dialog", { name: "Add EMI to a quote" }));
    expect(panel.getByText(/keeps the booking with you, their own agent/)).toBeInTheDocument();
    const link = panel.getByRole("textbox", { name: "Customer link" });
    expect(link).toHaveValue(AGENT_LINK);
    expect(link).toHaveAttribute("readonly");
    expect(events).toEqual([]);

    // The drawn code is the supplied matrix inside a four-module white margin.
    const qr = panel.getByRole("img", { name: /QR code/ });
    expect(qr).toHaveAttribute("viewBox", "0 0 41 41");
    expect(qr.querySelector("rect")).toHaveAttribute("fill", "#ffffff");
    const grid = Array.from({ length: 41 }, () => Array(41).fill("0"));
    for (const [, x, y] of qr.querySelector("path")!.getAttribute("d")!.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) grid[+y][+x] = "1";
    const lines = grid.map(r => r.join(""));
    expect(lines.slice(4, 37).map(r => r.slice(4, 37))).toEqual(SUPPLIED);
    expect(lines.join("").split("1").length - 1).toBe(SUPPLIED.join("").split("1").length - 1);
    expect(readQr(lines.slice(4, 37).map(r => r.slice(4, 37)))).toBe(AGENT_QR_LINK);

    const writeText = vi.fn().mockRejectedValueOnce(new Error("blocked")).mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    fireEvent.click(panel.getByRole("button", { name: "Copy customer link" }));
    expect(await panel.findByText(/Select the link above and copy it/)).toBeInTheDocument();
    expect(events).toEqual([]);
    fireEvent.click(panel.getByRole("button", { name: "Copy customer link" }));
    expect(await panel.findByText("Link copied.")).toBeInTheDocument();
    expect(writeText).toHaveBeenLastCalledWith(AGENT_LINK);
    expect(events).toEqual([["agent_quote_link", { source_type: "agent_quote", action: "copy_link" }]]);

    const fills: number[][] = [];
    let colour = "";
    const colours: string[] = [];
    const ctx = { set fillStyle(v: string) { colour = v; }, fillRect: (...a: number[]) => { fills.push(a); colours.push(colour); } };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AA");
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { clicked.push(this); });
    fireEvent.click(panel.getByRole("button", { name: /Download QR/ }));
    expect(clicked).toHaveLength(1);
    expect(clicked[0].download).toBe("SanKash-EMI-calculator-QR.png");
    expect(clicked[0].href).toMatch(/^data:image\/png/);
    expect(fills[0]).toEqual([0, 0, 984, 984]);
    expect(colours[0]).toBe("#ffffff");
    expect(fills).toHaveLength(1 + SUPPLIED.join("").split("1").length - 1);
    expect(fills.slice(1).every(([x, y, w, h]) => w === 24 && h === 24 && x % 24 === 0 && y % 24 === 0 && x >= 96 && y >= 96 && x < 888 && y < 888)).toBe(true);
    expect(new Set(colours.slice(1))).toEqual(new Set(["#004657"]));
    expect(panel.queryByText(/shared|sent to your customer$|downloaded/i)).toBeNull();
    expect(events.at(-1)).toEqual(["agent_quote_link", { source_type: "agent_qr", action: "download_qr" }]);
    expect(events).toHaveLength(2);
    expect(where()).toBe("/for-travel-agents");
    expect(rpc).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("the calculator opened from an agent's link", () => {
  it("starts empty, shows the agent's role, and saves one enquiry with the label only after an explicit press", async () => {
    site("/emi-calculator?via=agent_quote");
    expect(screen.getByText(prompt)).toBeInTheDocument();
    expect(trip()).toHaveValue("");
    expect(trip()).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByText(/Enter the total from your agent's quote/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Request an EMI callback/ })).toBeNull();
    expect(document.querySelector(".sk-calculator")!.textContent).not.toMatch(/85,000/);
    expect(document.querySelector("main")!.textContent).not.toMatch(/agent_quote|agent_qr|verified|via=/i);
    expect(agentEvents()).toEqual([["agent_quote_link", { source_type: "agent_quote", action: "landing" }]]);

    // Monthly budget also starts empty rather than suggesting a trip.
    fireEvent.click(screen.getByRole("button", { name: "Monthly budget" }));
    expect(screen.getByRole("textbox", { name: "Monthly budget" })).toHaveValue("");
    expect(screen.queryByRole("link", { name: /Request an EMI callback/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Trip cost" }));

    fireEvent.change(trip(), { target: { value: "150000" } });
    expect(document.querySelector(".sk-ticket")!.textContent).toContain(formatINR(calculateEmi(150000, 6, "no_cost").totalPayable));
    fireEvent.click(screen.getByRole("link", { name: "Request an EMI callback" }));
    expect(where()).toBe("/for-travelers#emi-enquiry");
    expect(form().getByText("Request an EMI callback for ₹1,50,000")).toBeInTheDocument();
    expect(form().getByText(prompt)).toBeInTheDocument();
    expect(box("destination")).toHaveValue("");
    expect(form().queryByRole("checkbox")).toBeNull();
    expect(send()).toBeDisabled();
    expect(rpc).not.toHaveBeenCalled();
    expect(conversions()).toHaveLength(0);
    expect(agentEvents().at(-1)).toEqual(["agent_quote_link", { source_type: "agent_quote", action: "callback_intent" }]);

    type("destination", "Kyoto");
    await choose("month", "May");
    type("mobile", "9000000001");
    expect(form().getByRole("checkbox")).not.toBeChecked();
    let finish!: (v: unknown) => void;
    rpc.mockReturnValueOnce(new Promise(r => { finish = r; }));
    fireEvent.click(send());
    fireEvent.submit(document.querySelector("#emi-form form")!);
    await act(async () => { finish(saved); });
    expect(await form().findByText("Enquiry received")).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(lastSave()).toMatchObject({
      _lead_source_type: "traveler_emi_enquiry", _lead_source_page: "/for-travelers",
      _metadata_json: { enquiry_origin: "agent_quote", enquiry_trip_amount: 150000, website_whatsapp: { granted: false } },
    });
    expect(conversions()).toEqual([["traveler_emi_enquiry", { source_type: "traveler_emi_enquiry", audience_type: "traveler", enquiry_origin: "agent_quote" }]]);
    expect(JSON.stringify([agentEvents(), conversions()])).not.toMatch(/Kyoto|9000000001|150000|1,50,000|May|\?/);
    expect(invoke).not.toHaveBeenCalled();
  }, 20000);

  it("keeps the label but not the amount once the traveller edits the budget, and carries the chosen comparison total", async () => {
    rpc.mockResolvedValue(saved);
    site("/emi-calculator?via=agent_qr");
    fireEvent.change(trip(), { target: { value: "100000" } });
    fireEvent.click(screen.getByRole("switch", { name: "Compare a package upgrade" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Upgrade price" }), { target: { value: "180000" } });
    expect(screen.getByRole("link", { name: "Callback for ₹1,00,000" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: "Callback for ₹1,80,000" }));
    expect(form().getByText("Request an EMI callback for ₹1,80,000")).toBeInTheDocument();
    expect(box("budget")).toHaveTextContent("₹1,00,000 – ₹2,00,000");
    await choose("budget", "₹2,00,000 – ₹5,00,000");
    expect(form().queryByText(/1,80,000/)).toBeNull();
    expect(form().getByText(prompt)).toBeInTheDocument();
    type("destination", "Kyoto");
    await choose("month", "May");
    type("mobile", "9000000001");
    fireEvent.click(form().getByRole("checkbox"));
    fireEvent.click(send());
    await form().findByText("Enquiry received");
    expect(lastSave()._metadata_json).toMatchObject({ enquiry_origin: "agent_qr", enquiry_budget: "2l_5l", website_whatsapp: { granted: true } });
    expect(lastSave()._metadata_json).not.toHaveProperty("enquiry_trip_amount");
    expect(conversions()).toHaveLength(1);
  }, 20000);

  it("leaves the plain calculator, malformed sources and plan links exactly as before", async () => {
    rpc.mockResolvedValue(saved);
    for (const at of ["/emi-calculator", "/emi-calculator?via=agent_quote&via=agent_qr", "/emi-calculator?via=partner", "/emi-calculator?via=agent_qr&amount=90000"]) {
      const view = site(at);
      expect(screen.queryByText(prompt)).toBeNull();
      expect(trip()).toHaveValue("85000");
      expect(agentEvents()).toEqual([]);
      view.unmount();
    }
    const plan = site("/emi-calculator?via=agent_qr#plan=120000-12");
    expect(screen.queryByText(prompt)).toBeNull();
    expect(trip()).toHaveValue("120000");
    expect(screen.getByRole("button", { name: "12 months" })).toHaveAttribute("aria-pressed", "true");
    plan.unmount();

    site("/emi-calculator#plan=120000-6");
    expect(trip()).toHaveValue("120000");
    fireEvent.click(screen.getByRole("link", { name: "Request an EMI callback" }));
    expect(form().getByText("Request an EMI callback for ₹1,20,000")).toBeInTheDocument();
    expect(form().queryByText(prompt)).toBeNull();
    type("destination", "Kyoto");
    await choose("month", "May");
    type("mobile", "9000000001");
    fireEvent.click(send());
    await form().findByText("Enquiry received");
    expect(lastSave()._metadata_json).not.toHaveProperty("enquiry_origin");
    expect(lastSave()._metadata_json.enquiry_trip_amount).toBe(120000);
    expect(conversions()).toEqual([["traveler_emi_enquiry", { source_type: "traveler_emi_enquiry", audience_type: "traveler" }]]);
    expect(agentEvents()).toEqual([]);
  }, 20000);
});

describe("holiday EMI examples on the calculator page", () => {
  it("come from the calculator's own functions and open the calculator at that example", () => {
    site("/emi-calculator");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(EMI_CALCULATOR_SEO.canonical).toBe("https://www.sankash.in/emi-calculator");
    const section = within(screen.getByRole("heading", { name: /EMI for a ₹50,000, ₹1 lakh or ₹2 lakh holiday/ }).closest("section")!);
    expect(section.getByText(/Subject to customer eligibility and lender approval/)).toBeInTheDocument();
    expect(section.getByText(/not offers or prices/)).toBeInTheDocument();
    expect(section.getByRole("link", { name: /holiday ideas by monthly budget/ })).toHaveAttribute("href", "/holidays");
    for (const [amount, name] of [[50000, "₹50,000"], [100000, "₹1 lakh"], [200000, "₹2 lakh"]] as const) {
      const card = within(section.getByRole("article", { name: name + " holiday" }));
      for (const months of [6, 12]) {
        const r = calculateEmi(amount, months, defaultEmiType(months));
        const link = card.getByRole("link", { name: "Adjust the " + name + " holiday over " + months + " months in the calculator" });
        expect(link).toHaveAttribute("href", "/emi-calculator#plan=" + amount + "-" + months);
        const row = within(link.parentElement!);
        expect(row.getByText(months + " months · " + (months === 6 ? "No Cost EMI" : "Standard EMI"))).toBeInTheDocument();
        expect(link.parentElement!.textContent).toContain(formatINR(r.monthlyEmi) + " / month");
        expect(row.getByText(formatINR(r.totalInterest))).toBeInTheDocument();
        expect(row.getByText(formatINR(r.totalPayable))).toBeInTheDocument();
        expect(row.getByText(new RegExp(formatINR(r.processingFee).replace(/[₹,]/g, "\\$&") + " \\("))).toBeInTheDocument();
      }
    }
    expect(section.getAllByRole("link")).toHaveLength(7);
    fireEvent.click(section.getByRole("link", { name: "Adjust the ₹2 lakh holiday over 12 months in the calculator" }));
    expect(where()).toBe("/emi-calculator#plan=200000-12");
    expect(trip()).toHaveValue("200000");
    expect(screen.getByRole("button", { name: "12 months" })).toHaveAttribute("aria-pressed", "true");
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("agent landing QA", () => {
  it("never measures the amount typed after an agent link, while the plain calculator still does", () => {
    const agent = site("/emi-calculator?via=agent_quote");
    fireEvent.change(trip(), { target: { value: "150000" } });
    fireEvent.blur(trip());
    fireEvent.click(screen.getByRole("button", { name: "12 months" }));
    fireEvent.click(screen.getByRole("button", { name: "Monthly budget" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Monthly budget" }), { target: { value: "14000" } });
    fireEvent.blur(screen.getByRole("textbox", { name: "Monthly budget" }));
    expect(events.filter(e => e[0] === "trackEmiAmountChange")).toEqual([]);
    expect(agentEvents()).toEqual([["agent_quote_link", { source_type: "agent_quote", action: "landing" }]]);
    // Nothing typed, no address and no amount reaches any measurement call on this path.
    expect(JSON.stringify(events)).not.toMatch(/150000|1,50,000|14000|14,000|via=|sankash\.in|\?/);
    // Every property is a fixed lowercase label, or one of the six tenures.
    for (const [, value] of events.flatMap(e => Object.entries(e[1])))
      expect(typeof value === "number" ? [3, 6, 9, 12, 18, 24].includes(value) : /^[a-z_]+$/.test(String(value))).toBe(true);
    agent.unmount();

    events.length = 0;
    site("/emi-calculator");
    fireEvent.change(trip(), { target: { value: "150000" } });
    fireEvent.blur(trip());
    expect(events.filter(e => e[0] === "trackEmiAmountChange")).toEqual([["trackEmiAmountChange", { trip_amount: 150000, tenure: 6, emi_type: "no_cost" }]]);
    expect(agentEvents()).toEqual([]);
  });

  it("clears stale amounts and counts one landing for each arrival when the source changes on the same page", () => {
    const view = site("/emi-calculator");
    fireEvent.change(trip(), { target: { value: "120000" } });
    go("go link");
    expect(where()).toBe("/emi-calculator?via=agent_quote");
    expect(trip()).toHaveValue("");
    expect(screen.getByText(prompt)).toBeInTheDocument();
    fireEvent.change(trip(), { target: { value: "150000" } });
    view.rerender(<></>);
    expect(agentEvents()).toEqual([["agent_quote_link", { source_type: "agent_quote", action: "landing" }]]);
    view.unmount();

    events.length = 0;
    site("/emi-calculator?via=agent_quote");
    fireEvent.change(trip(), { target: { value: "150000" } });
    fireEvent.click(screen.getByRole("button", { name: "Monthly budget" }));
    fireEvent.click(screen.getByRole("button", { name: "Trip cost" }));
    go("go code");
    expect(trip()).toHaveValue("");
    expect(screen.queryByRole("link", { name: /Request an EMI callback/ })).toBeNull();
    fireEvent.change(trip(), { target: { value: "90000" } });
    go("go plain");
    expect(where()).toBe("/emi-calculator");
    expect(trip()).toHaveValue("85000");
    expect(screen.queryByText(prompt)).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Request an EMI callback" }));
    expect(form().getByText("Request an EMI callback for ₹85,000")).toBeInTheDocument();
    expect(form().queryByText(prompt)).toBeNull();
    expect(agentEvents()).toEqual([
      ["agent_quote_link", { source_type: "agent_quote", action: "landing" }],
      ["agent_quote_link", { source_type: "agent_qr", action: "landing" }],
    ]);
    expect(events.filter(e => e[0] === "trackEmiCalculatorView")).toHaveLength(1);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("counts a return to the same agent link as a new arrival and keeps examples as ordinary plan links", () => {
    site("/emi-calculator?via=agent_qr");
    go("go plain");
    go("go code");
    expect(agentEvents()).toHaveLength(2);
    fireEvent.click(screen.getByRole("link", { name: "Adjust the ₹1 lakh holiday over 6 months in the calculator" }));
    expect(where()).toBe("/emi-calculator#plan=100000-6");
    expect(trip()).toHaveValue("100000");
    expect(screen.queryByText(prompt)).toBeNull();
    expect(agentEvents()).toHaveLength(2);
  });
});
