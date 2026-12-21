import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, invoke, getSession } = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn(), getSession: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc, functions: { invoke }, auth: { getSession } },
}));

import { createLeadWithDedup } from "@/lib/leads-service";

// Synthetic values only.
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const granted = { version: "website_enquiry_v1", granted: true };
const insurance = (over: Record<string, unknown> = {}) => ({
  full_name: "Synthetic Tester", email: "tester@example.invalid", mobile_number: "9000000002",
  company_name: null, message: null, audience_type: "traveler", insurance_flag: true,
  lead_source_page: "contact", lead_source_type: "contact_form",
  metadata_json: { website_whatsapp: granted }, ...over,
}) as never;
const pilot = () => window.history.replaceState(null, "", "/contact?intent=insurance#website-pilot");

describe("pilot insurance enquiry route", () => {
  beforeEach(() => {
    pilot();
    getSession.mockResolvedValue({ data: { session: null } });
    rpc.mockResolvedValue({ data: { id, is_duplicate: false, assigned_to: null }, error: null });
    invoke.mockResolvedValue({ data: { id, is_duplicate: false, assigned_to: null }, error: null });
  });
  afterEach(() => { window.history.replaceState(null, "", "/"); vi.clearAllMocks(); });

  it("sends the consented pilot insurance enquiry once through the server handler with the normal arguments", async () => {
    const out = await createLeadWithDedup(insurance());
    expect(rpc).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledTimes(1);
    const [name, options] = invoke.mock.calls[0];
    expect(name).toBe("website-enquiry");
    expect(Object.keys(options)).toEqual(["body"]);
    expect(options.body).toMatchObject({
      _full_name: "Synthetic Tester", _mobile_number: "9000000002", _insurance_flag: true,
      _lead_source_page: "contact", _lead_source_type: "contact_form", _detected_trip_type: "unknown",
      _emi_flag: false, _pg_flag: false, _quote_amount: null,
    });
    expect(Object.keys(options.body)).toHaveLength(19);
    expect(options.body._metadata_json.website_whatsapp).toEqual(granted);
    expect(typeof options.body._metadata_json.__submission_scope).toBe("string");
    expect(JSON.stringify(options.body)).not.toMatch(/lead_id|"id"|route|template|assigned/);
    expect(out).toEqual({ lead: expect.objectContaining({ id, assigned_to: null }), isDuplicate: false });
  });

  it("returns the same result shape for a repeated submission", async () => {
    invoke.mockResolvedValueOnce({ data: { id, is_duplicate: true, assigned_to: null }, error: null });
    expect(await createLeadWithDedup(insurance())).toEqual({ lead: expect.objectContaining({ id }), isDuplicate: true });
  });

  it.each([
    ["the general public form", () => window.history.replaceState(null, "", "/contact"), insurance()],
    ["no WhatsApp consent", pilot, insurance({ metadata_json: { website_whatsapp: { ...granted, granted: false } } })],
    ["a non-insurance topic", pilot, insurance({ insurance_flag: false })],
    ["a demo request", pilot, insurance({ lead_source_type: "demo_request" })],
    ["the holiday EMI form", pilot, insurance({ lead_source_type: "traveler_emi_enquiry", lead_source_page: "/for-travelers" })],
    ["a signed-in save", () => { pilot(); getSession.mockResolvedValue({ data: { session: { user: { id } } } }); }, insurance()],
    ["an unusually long message", pilot, insurance({ message: "x".repeat(6000) })],
  ])("keeps the original direct call for %s", async (_label, arrange, lead) => {
    arrange();
    const out = await createLeadWithDedup(lead);
    expect(invoke).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("upsert_lead_with_dedup", expect.objectContaining({ _full_name: "Synthetic Tester" }));
    expect(out.lead.id).toBe(id);
  });

  it("surfaces the database's own validation message and error, and never falls back to a second save", async () => {
    invoke.mockResolvedValueOnce({ data: { error: "Invalid mobile number: must be 10 digits", id: null, is_duplicate: false }, error: null });
    await expect(createLeadWithDedup(insurance())).rejects.toThrow("Invalid mobile number: must be 10 digits");
    const detail = { code: "42501", message: "permission denied for function", details: null, hint: null };
    invoke.mockResolvedValueOnce({ data: null, error: Object.assign(new Error("non-2xx"), { context: Response.json(detail, { status: 403 }) }) });
    await expect(createLeadWithDedup(insurance())).rejects.toEqual(detail);
    const refused = Object.assign(new Error("non-2xx"), { context: Response.json({ error: "invalid_request" }, { status: 400 }) });
    invoke.mockResolvedValueOnce({ data: null, error: refused });
    await expect(createLeadWithDedup(insurance())).rejects.toBe(refused);
    const offline = new Error("failed to fetch");
    invoke.mockResolvedValueOnce({ data: null, error: offline });
    await expect(createLeadWithDedup(insurance())).rejects.toBe(offline);
    expect(invoke).toHaveBeenCalledTimes(4);
    expect(rpc).not.toHaveBeenCalled();
  });
});
