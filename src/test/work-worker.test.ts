import { describe, it, expect, vi } from "vitest";
import { runWork, readHello } from "../../supabase/functions/_shared/work/worker";
import { DEFAULT_HOURS as H } from "../../supabase/functions/_shared/work/sla";
import { MemoryStore } from "./work/memory-store";
import { ingest } from "../../supabase/functions/_shared/work/engine";
const now = new Date("2026-12-23T04:30:00Z");
describe("disabled worker and read boundary", () => {
  it("returns off before it looks up credentials, reads any source or writes a record", async () => {
    const select = vi.fn().mockReturnThis(), eq = vi.fn().mockReturnThis(), single = vi.fn().mockResolvedValue({ data: { workers_enabled: false }, error: null });
    const from = vi.fn(() => ({ select, eq, single })), rpc = vi.fn();
    const http = vi.fn(), emailCredentials = vi.fn(), helloKey = vi.fn(), summarise = vi.fn();
    expect(await runWork({ from, rpc }, { http, emailCredentials, helloKey, summarise, now: () => now })).toEqual({ result: "off" });
    expect(from).toHaveBeenCalledExactlyOnceWith("work_settings");
    expect(rpc).not.toHaveBeenCalled(); expect(http).not.toHaveBeenCalled(); expect(emailCredentials).not.toHaveBeenCalled(); expect(helloKey).not.toHaveBeenCalled(); expect(summarise).not.toHaveBeenCalled();
  });
  it("reads only the existing WhatsApp ticket list and classifies full inbound conversations", async () => {
    const http = vi.fn(async (url: string, init: any) => {
      expect(init.method).toBe("GET"); expect(init.redirect).toBe("error");
      expect(url).toMatch(/^https:\/\/control.msg91.com\/api\/v5\/hello\/tickets\/tickets\/\?type=(open|snooze|close)&cc_inboxes=8102&page_size=50&start_from=0$/);
      if (!url.includes("type=open")) return Response.json({ chat_channels: [], total_ticket_count: 0 });
      return Response.json({ chat_channels: [{ id: 502, inbox_id: 8102, integrated_number: "919289306006", origin: "whatsapp", is_deleted: false, is_blocked: false, customer_number: "9000000009", customer_name: "Skyline Travels", messages: [
        { id: "w1", created_at: "2026-12-23T04:31:00Z", by: "client", text: "Hi" }, { id: "w2", created_at: "2026-12-23T04:33:00Z", by: "client", text: "Please call me for a holiday EMI plan" },
        { id: "w3", created_at: "2026-12-23T04:35:00Z", by: "client", text: "My commission payout is also pending" }] }], total_ticket_count: 1 });
    });
    const out = await readHello(http, "fixture-not-a-key", now);
    expect(out.events).toHaveLength(3); expect(http).toHaveBeenCalledTimes(3);
    const s = new MemoryStore(); for (const e of out.events) await ingest(s, H, e, now);
    expect(s.cases).toHaveLength(2); expect(s.cases.map(c => c.intent)).toEqual(["holiday_emi", "commission"]);
    expect(s.cases.every(c => c.first_human_response_at === null)).toBe(true);
  });
  it("fails closed if the provider only returns a last-message preview, rather than full conversations", async () => {
    const http = vi.fn(async () => Response.json({ chat_channels: [{ id: 502, inbox_id: 8102, integrated_number: "919289306006", origin: "whatsapp", last_message: { text: "Hi" } }] }));
    await expect(readHello(http, "fixture-not-a-key", now)).rejects.toThrow("hello_full_history_unavailable");
    expect(http).toHaveBeenCalledTimes(1);
  });
});

describe("verified owner, never inferred sender identity",()=>{
  it("keeps a verified existing owner and never overwrites a staff handover on later sync",async()=>{
    const body={chat_channels:[{id:502,inbox_id:8102,integrated_number:"919289306006",origin:"whatsapp",assignee_type:"agent",assignee_id:630633,messages:[{id:"w1",created_at:"2026-12-23T04:31:00Z",by:"client",text:"Need insurance"}]}]};
    const http=vi.fn(async(url:string)=>Response.json(url.includes("type=open")?body:{chat_channels:[]}));
    const ownerOf=vi.fn(async(agent:number)=>agent===630633?"owner-1":null);
    const out=await readHello(http,"fixture-not-a-key",now,ownerOf);
    expect(out.events[0].owner_id).toBe("owner-1");expect(ownerOf).toHaveBeenCalledExactlyOnceWith(630633);
    const s=new MemoryStore();await ingest(s,H,out.events[0],now);s.cases[0].owner_id="handover-owner";
    await ingest(s,H,{...out.events[0],id:"wa:w2",text:"Please call",at:"2026-12-23T04:35:00Z"},now);
    expect(s.cases).toHaveLength(1);expect(s.cases[0].owner_id).toBe("handover-owner");
  });
});
