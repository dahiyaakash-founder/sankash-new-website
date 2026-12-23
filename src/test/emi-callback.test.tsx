// "Request an EMI callback" from a holiday example, a guide, the agent brief,
// a typed quote total, the calculator and the no-match state. Local mocks only.
import { webcrypto } from "node:crypto";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { places } from "@/components/journey/places";
import { callbackState, readCallback, travelMonthFrom } from "@/lib/emi-callback";
import QuoteEstimate from "@/components/journey/QuoteEstimate";
import TravelCalculator from "@/components/journey/TravelCalculator";
import Holidays from "@/pages/Holidays";
import HolidayDestination from "@/pages/HolidayDestination";
import ForTravelers from "@/pages/ForTravelers";

const { rpc, invoke, events } = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn(), events: [] as [string, Record<string, unknown>][] }));
vi.mock("@/lib/analytics", async () => {
  const actual = await vi.importActual<typeof import("@/lib/analytics")>("@/lib/analytics");
  const out: Record<string, unknown> = { ...actual };
  for (const key of Object.keys(actual)) if (key.startsWith("track")) out[key] = (params: Record<string, unknown> = {}) => { events.push([key, params]); };
  out.trackEvent = (name: string, params: Record<string, unknown> = {}) => { events.push([name, params]); };
  return out;
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc, functions: { invoke } } }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const scrolled: string[] = [];
let phone = false;
const saved = { data: { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", is_duplicate: false } };
beforeEach(() => {
  events.length = 0; scrolled.length = 0; phone = false; sessionStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  HTMLElement.prototype.scrollIntoView = function () { scrolled.push((this as HTMLElement).id); };
  HTMLElement.prototype.hasPointerCapture = () => false;
  window.matchMedia = ((query: string) => ({ matches: phone && query.includes("max-width"), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
});
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search + l.hash}</output>; };
const site = (at: string | { pathname: string; hash?: string; state?: unknown }) => render(<MemoryRouter initialEntries={[at]}><Where /><Routes>
  <Route path="/holidays" element={<Holidays />} /><Route path="/holidays/:slug" element={<HolidayDestination />} />
  <Route path="/for-travelers" element={<ForTravelers />} />
</Routes></MemoryRouter>);
const where = () => screen.getByTestId("where").textContent;
const form = () => within(document.getElementById("emi-form")!);
const box = (id: string) => document.getElementById("emi-" + id) as HTMLInputElement;
const type = (id: string, value: string) => fireEvent.change(box(id), { target: { value } });
const choose = async (id: string, option: string) => {
  fireEvent.keyDown(box(id), { key: "Enter" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
};
const send = () => form().getByRole("button", { name: "Request my callback" });
const lastSave = () => rpc.mock.calls.at(-1)![1];
const sensitive = /Bali|Goa|Kyoto|96,?000|54,?000|1,?50,?000|2,?50,?000|9000000001|50k|1l_2l|\?/;

describe("callback prefill is validated", () => {
  it("accepts only a supported amount, a known example at its own amount and a listed month", () => {
    expect(readCallback(undefined)).toEqual({ amount: undefined });
    expect(readCallback({ estimateAmount: 49999, example: "bali" })).toEqual({ amount: undefined });
    expect(readCallback({ estimateAmount: "96000", example: "bali" })).toEqual({ amount: undefined });
    expect(readCallback({ estimateAmount: 150000, example: "bali", destination: "Paris", ownAgent: true })).toEqual({ amount: 150000 });
    expect(readCallback({ estimateAmount: 96000, example: "atlantis" })).toEqual({ amount: 96000 });
    expect(readCallback(callbackState({ amount: 96000, example: "bali", travelMonth: "Smarch", ownAgent: true })))
      .toEqual({ amount: 96000, destination: "Bali", travelMonth: undefined, ownAgent: true });
    for (const p of places) expect(readCallback(callbackState({ amount: p.cost, example: p.id })).destination).toBe(p.name);
    expect(travelMonthFrom("Mar 2027")).toBe("March");
    expect(travelMonthFrom("Sept 2027")).toBe("September");
    expect(travelMonthFrom("Flexible")).toBeUndefined();
  });
});

describe("Request an EMI callback", () => {
  it("takes a matched card to an editable form, saves once after an explicit press and survives a failed try", async () => {
    site("/holidays");
    const bali = within(screen.getByRole("article", { name: "Bali example" }));
    expect(bali.getByRole("button", { name: "Plan with my agent" })).toBeInTheDocument();
    expect(bali.getByRole("link", { name: "Adjust Bali in the calculator" })).toBeInTheDocument();
    expect(bali.getAllByRole("link")).toHaveLength(3);
    fireEvent.click(bali.getByRole("link", { name: "Request an EMI callback for the Bali example" }));
    expect(where()).toBe("/for-travelers#emi-enquiry");
    expect(scrolled.at(-1)).toBe("emi-enquiry");
    expect(form().getByText("Request an EMI callback for ₹96,000")).toBeInTheDocument();
    expect(form().getByText(/illustrative Bali trip budget, not a price or offer/)).toBeInTheDocument();
    expect(box("destination")).toHaveValue("Bali");
    expect(box("budget")).toHaveTextContent("₹50,000 – ₹1,00,000");
    expect(form().queryByText(/own travel agent/)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
    expect(send()).toBeDisabled();
    expect(events).toEqual([["trackHolidayHelpIntent", { action: "emi_callback", cta_location: "holidays_card" }]]);

    await choose("month", "February");
    type("mobile", "9000000001");
    expect(form().getByRole("checkbox")).not.toBeChecked();
    rpc.mockResolvedValueOnce({ data: null, error: { message: "unavailable" } });
    fireEvent.click(send());
    expect(await form().findByRole("alert")).toHaveTextContent("Your details are still here");
    expect(box("destination")).toHaveValue("Bali");
    expect(box("mobile")).toHaveValue("9000000001");
    expect(box("month")).toHaveTextContent("February");
    expect(events.filter(e => e[0] === "traveler_emi_enquiry")).toHaveLength(0);

    let finish!: (v: unknown) => void;
    rpc.mockReturnValueOnce(new Promise(r => { finish = r; }));
    fireEvent.click(send());
    fireEvent.submit(document.querySelector("#emi-form form")!);
    await act(async () => { finish(saved); });
    expect(await form().findByText("Enquiry received")).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(lastSave()).toMatchObject({
      _lead_source_type: "traveler_emi_enquiry", _lead_source_page: "/for-travelers", _mobile_number: "9000000001", _destination_type: "Bali",
      _metadata_json: { enquiry_destination: "Bali", enquiry_budget: "50k_1l", enquiry_trip_amount: 96000, enquiry_travel_month: "February",
        website_whatsapp: { version: "website_enquiry_v1", granted: false } },
    });
    expect(lastSave()._message).not.toContain("own travel agent");
    expect(events.filter(e => e[0] === "traveler_emi_enquiry")).toEqual([
      ["traveler_emi_enquiry", { source_type: "traveler_emi_enquiry", audience_type: "traveler" }]]);
    expect(JSON.stringify(events)).not.toMatch(sensitive);
    expect(invoke).not.toHaveBeenCalled();
  }, 20000);

  it("does not attribute the example amount once the destination or budget is changed", async () => {
    rpc.mockResolvedValue(saved);
    site({ pathname: "/for-travelers", hash: "#emi-enquiry", state: callbackState({ amount: 96000, example: "bali" }) });
    type("destination", "Kyoto");
    expect(form().queryByText(/₹96,000/)).toBeNull();
    type("destination", "bali ");
    expect(form().getByText("Request an EMI callback for ₹96,000")).toBeInTheDocument();
    await choose("budget", "₹1,00,000 – ₹2,00,000");
    expect(form().queryByText(/₹96,000/)).toBeNull();
    await choose("month", "May");
    type("mobile", "9000000001");
    fireEvent.click(send());
    await form().findByText("Enquiry received");
    expect(lastSave()._metadata_json).not.toHaveProperty("enquiry_trip_amount");
    expect(lastSave()._message).not.toMatch(/selected trip|own travel agent/);
    expect(lastSave()._metadata_json.enquiry_budget).toBe("1l_2l");
  }, 20000);

  it("keeps the own-agent relationship and a compatible travel month from the agent brief", async () => {
    rpc.mockResolvedValue(saved);
    site("/holidays");
    fireEvent.click(within(screen.getByRole("article", { name: "Bali example" })).getByRole("button", { name: "Plan with my agent" }));
    const brief = within(screen.getByRole("heading", { name: /Take the Bali example/ }).closest("section")!);
    const month = new Date(new Date().getFullYear(), new Date().getMonth() + 2, 1);
    fireEvent.click(brief.getByRole("button", { name: month.toLocaleDateString("en-IN", { month: "short", year: "numeric" }) }));
    fireEvent.click(brief.getByRole("link", { name: "Request an EMI callback" }));
    expect(where()).toBe("/for-travelers#emi-enquiry");
    const long = month.toLocaleDateString("en-US", { month: "long" });
    expect(box("month")).toHaveTextContent(long);
    expect(box("destination")).toHaveValue("Bali");
    expect(form().getByText(/planning this with your own travel agent/)).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
    type("mobile", "9000000001");
    fireEvent.click(send());
    await form().findByText("Enquiry received");
    expect(lastSave()._message).toContain("selected trip ₹96,000, booking with own travel agent");
    expect(lastSave()._metadata_json.enquiry_travel_month).toBe(long);
    expect(JSON.stringify(events)).not.toMatch(sensitive);
  }, 20000);

  it("offers the callback beside the guide's worked example and keeps the calculator link", () => {
    site("/holidays/goa");
    expect(screen.getByRole("link", { name: /Open this Goa example at 12 months/ })).toHaveAttribute("href", "/emi-calculator#plan=54000-12");
    fireEvent.click(screen.getByRole("link", { name: /Request an EMI callback for this Goa example/ }));
    expect(where()).toBe("/for-travelers#emi-enquiry");
    expect(box("destination")).toHaveValue("Goa");
    expect(form().getByText("Request an EMI callback for ₹54,000")).toBeInTheDocument();
    expect(events).toEqual([["trackHolidayHelpIntent", { action: "emi_callback", cta_location: "holiday_guide" }]]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("opens the same form on the same page for a typed quote total, again on a repeat, without an example or an upload", () => {
    phone = true;
    site({ pathname: "/for-travelers", hash: "#emi-enquiry", state: callbackState({ amount: 96000, example: "bali" }) });
    expect(scrolled.at(-1)).toBe("emi-form");
    expect(box("destination")).toHaveValue("Bali");
    const total = screen.getByRole("textbox", { name: /Whole-trip total/ });
    fireEvent.change(total, { target: { value: "150000" } });
    scrolled.length = 0;
    fireEvent.click(screen.getByRole("link", { name: "Request an EMI callback for ₹1,50,000" }));
    expect(where()).toBe("/for-travelers#emi-enquiry");
    expect(scrolled).toEqual(["emi-form"]);
    expect(form().getByText("Request an EMI callback for ₹1,50,000")).toBeInTheDocument();
    expect(box("destination")).toHaveValue("");
    expect(box("budget")).toHaveTextContent("₹1,00,000 – ₹2,00,000");
    type("destination", "Kyoto");
    fireEvent.change(total, { target: { value: "250000" } });
    fireEvent.click(screen.getByRole("link", { name: "Request an EMI callback for ₹2,50,000" }));
    expect(scrolled).toEqual(["emi-form", "emi-form"]);
    expect(form().getByText("Request an EMI callback for ₹2,50,000")).toBeInTheDocument();
    expect(box("destination")).toHaveValue("Kyoto");
    expect(box("budget")).toHaveTextContent("₹2,00,000 – ₹5,00,000");
    expect(screen.getByRole("link", { name: /Compare all tenures in the calculator/ })).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(JSON.stringify(events)).not.toMatch(sensitive);
    expect(events.filter(e => e[0] === "traveler_emi_enquiry")).toHaveLength(0);
  });

  it("shows no callback shortcut for an invalid total or a review that already has contact details", () => {
    const view = render(<MemoryRouter><QuoteEstimate /></MemoryRouter>);
    const total = screen.getByRole("textbox", { name: /Whole-trip total/ });
    fireEvent.change(total, { target: { value: "4000" } });
    expect(screen.queryByRole("link", { name: /Request an EMI callback/ })).toBeNull();
    fireEvent.change(total, { target: { value: "150000" } });
    expect(screen.getByRole("link", { name: "Request an EMI callback for ₹1,50,000" })).toBeInTheDocument();
    view.rerender(<MemoryRouter><QuoteEstimate captured /></MemoryRouter>);
    expect(screen.queryByRole("link", { name: /Request an EMI callback/ })).toBeNull();
    expect(screen.getByText(/already have your contact details for this review/)).toBeInTheDocument();
  });

  it("makes the calculator's callback obvious for travellers only", () => {
    const enquire = vi.fn();
    const view = render(<MemoryRouter><TravelCalculator kind="traveler" onEnquire={enquire} /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Request an EMI callback" }));
    expect(enquire).toHaveBeenCalledTimes(1);
    view.unmount();
    render(<MemoryRouter><TravelCalculator kind="agent" /></MemoryRouter>);
    expect(screen.queryByText(/Request an EMI callback/)).toBeNull();
  });

  it("offers a callback for the traveller's own trip when nothing matches, with no example or budget carried", () => {
    site("/holidays");
    fireEvent.change(screen.getByRole("textbox", { name: /Monthly budget/ }), { target: { value: "5000" } });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Maldives" } });
    fireEvent.click(screen.getByRole("link", { name: /Request an EMI callback for your own trip/ }));
    expect(where()).toBe("/for-travelers#emi-enquiry");
    expect(box("destination")).toHaveValue("");
    expect(box("budget")).toHaveTextContent("Select budget range");
    expect(form().getByText("Planning a holiday? Request an EMI callback.")).toBeInTheDocument();
    expect(events.at(-1)).toEqual(["trackHolidayHelpIntent", { action: "emi_callback", cta_location: "holidays_no_match" }]);
    expect(JSON.stringify(events)).not.toMatch(/5000|Maldives/);
  });

  it("opens empty from a direct link and ignores state it cannot verify", () => {
    const first = site("/for-travelers#emi-enquiry");
    expect(box("destination")).toHaveValue("");
    expect(form().getByText("Planning a holiday? Request an EMI callback.")).toBeInTheDocument();
    first.unmount();
    site({ pathname: "/for-travelers", hash: "#emi-enquiry", state: { estimateAmount: 9, example: "bali", destination: "Anywhere", ownAgent: true } });
    expect(box("destination")).toHaveValue("");
    expect(form().queryByText(/own travel agent/)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
});
