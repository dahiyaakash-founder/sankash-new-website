// Gmail reader tests against an invented mailbox served by a fake gateway. No real mailbox, connection or network is used.
import { describe, it, expect } from "vitest";
import { allowed, reader, syncMailbox, normalise, GATEWAY, BATCH, type Http } from "../../supabase/functions/_shared/work/gmail";
import { ingest } from "../../supabase/functions/_shared/work/engine";
import { DEFAULT_HOURS as H } from "../../supabase/functions/_shared/work/sla";
import { MemoryStore } from "./work/memory-store";

const ACT = "2026-12-23T04:30:00Z", now = new Date("2026-12-23T06:00:00Z");
const msg = (id: string, minutes: number, headers: Record<string, string>, snippet = "Please issue policy for two adults") => ({ id, threadId: "t" + id, snippet,
  internalDate: String(Date.parse(ACT) + minutes * 60000), payload: { headers: Object.entries({ "Message-ID": `<${id}@mail.example>`, From: "Asha Nair <asha@agent.example>", Subject: "Policy request", ...headers }).map(([name, value]) => ({ name, value })) } });
function gateway(box: Record<string, any>, opts: { pages?: string[][]; history?: "expired" | string[]; failBatch?: boolean } = {}) {
  const calls: string[] = [];
  const http: Http = async (url, init) => {
    calls.push(init.method + " " + url.replace(GATEWAY, "").replace(BATCH, "/batch"));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes("/profile")) return json({ historyId: "9001", messagesTotal: 42 });
    if (url.includes("/history")) return opts.history === "expired" ? json({ error: "notFound" }, 404)
      : json({ historyId: "9100", history: (opts.history ?? []).map((id) => ({ messagesAdded: [{ message: { id } }] })) });
    if (url.includes("/messages?")) {
      const pages = opts.pages ?? [Object.keys(box)], token = /pageToken=(\d+)/.exec(url)?.[1], i = token ? Number(token) : 0;
      return json({ messages: pages[i].map((id) => ({ id })), ...(i + 1 < pages.length ? { nextPageToken: String(i + 1) } : {}) });
    }
    if (url === BATCH) {
      if (opts.failBatch) return json({}, 500);
      const ids = [...init.body!.matchAll(/messages\/([A-Za-z0-9_-]+)\?/g)].map((m) => m[1]);
      const body = ids.map((id) => `--resp\r\nContent-Type: application/http\r\n\r\nHTTP/1.1 ${box[id] ? "200 OK" : "404 Not Found"}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(box[id] ?? { error: {} })}\r\n`).join("") + "--resp--";
      return new Response(body, { status: 200, headers: { "content-type": "multipart/mixed; boundary=resp" } });
    }
    return json({}, 400);
  };
  return { r: reader(http, "test-lovable-key", "test-connection-key"), calls };
}
const src = (address: string, cursor: string | null = null) => ({ address, cursor, activation_at: ACT });

describe("read-only boundary", () => {
  it("can only read message lists, history, the profile and header batches", () => {
    expect(allowed("GET", `${GATEWAY}/users/me/messages?maxResults=10`)).toBe(true);
    expect(allowed("GET", `${GATEWAY}/users/me/profile`)).toBe(true);
    for (const [m, u, b] of [["POST", `${GATEWAY}/users/me/messages/send`, "{}"], ["POST", `${GATEWAY}/users/me/drafts`, "{}"], ["POST", `${GATEWAY}/users/me/messages/abc123/modify`, "{}"],
      ["GET", `${GATEWAY}/users/me/messages/abc123/attachments/a1`], ["GET", `${GATEWAY}/users/me/messages/abc123?format=full`], ["GET", `${GATEWAY}/users/me/settings/forwardingAddresses`],
      ["GET", `${GATEWAY}/users/me/labels`], ["DELETE", `${GATEWAY}/users/me/messages/abc123`], ["GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages"],
      ["POST", BATCH, "--b\r\n\r\nPOST /gmail/v1/users/me/messages/send HTTP/1.1\r\n\r\n--b--"], ["POST", BATCH, "--b\r\n\r\nGET /gmail/v1/users/me/messages/abc123?format=full HTTP/1.1\r\n\r\n--b--"]] as const)
      expect(allowed(m, u, b), `${m} ${u}`).toBe(false);
  });
  it("offers an aggregate-only health check", async () => {
    const { r, calls } = gateway({});
    expect(await r.health()).toEqual({ reachable: true, messages_total: 42 });
    expect(calls).toEqual(["GET /users/me/profile"]);
  });
});

describe("each mailbox", () => {
  for (const [address, queue] of [["insurance@sankash.in", "issuance"], ["support@sankash.in", "support"], ["insuranceclaims@sankash.in", "claims"]] as const)
    it(`${address}: reads new mail after activation into the ${queue} queue, paging and in time order`, async () => {
      const body = queue === "support" ? "Portal login is not working" : undefined;
      const subject = queue === "support" ? { Subject: "Help needed" } : {};
      const box = { aaaaaa01: msg("aaaaaa01", 20, { To: address, ...subject }, body), aaaaaa02: msg("aaaaaa02", 5, { To: `Team <${address}>`, ...subject }, body), aaaaaa03: msg("aaaaaa03", -30, { To: address }, body) };
      const { r, calls } = gateway(box, { pages: [["aaaaaa01"], ["aaaaaa02", "aaaaaa03"]] });
      const out = await syncMailbox(r, src(address), now);
      expect(out.events.map((e) => e.id)).toEqual(["mid:aaaaaa02@mail.example", "mid:aaaaaa01@mail.example"]); // out-of-order arrival, ordered by receipt time
      expect(out.excluded).toEqual([{ id: "mid:aaaaaa03@mail.example", reason: "before_activation" }]);
      expect(out.cursor).toBe("9001");
      expect(calls.filter((c) => c.startsWith("POST"))).toEqual(["POST /batch"]);
      expect(calls.some((c) => /send|modify|attachments|drafts|format=full/.test(c))).toBe(false);
      const s = new MemoryStore();
      for (const ev of out.events) await ingest(s, H, ev, now);
      expect(s.cases.every((c) => c.queue === queue)).toBe(true);
      expect(s.cases[0].classification).toBe(queue === "claims" ? "claims" : "standard");
    });
});

describe("filters, duplicates and recovery", () => {
  it("leaves out unrelated personal mail and accepts a verified list identity", () => {
    expect(normalise(msg("bbbbbb01", 5, { To: "akshay.personal@example.com" }), "support@sankash.in", new Date(ACT)).excluded?.reason).toBe("unrelated");
    expect(normalise(msg("bbbbbb02", 5, { To: "undisclosed-recipients:;", "List-Id": "Support <support.sankash.in>" }), "support@sankash.in", new Date(ACT)).event?.mailbox).toBe("support@sankash.in");
    expect(normalise(msg("bbbbbb03", 5, { To: "x@example.com", "Delivered-To": "insurance@sankash.in" }), "insurance@sankash.in", new Date(ACT)).event).toBeTruthy();
  });
  it("counts the same message sent to two groups once, and keeps thread replies on the case", async () => {
    const both = { To: "insurance@sankash.in, support@sankash.in" };
    const s = new MemoryStore();
    const a = await syncMailbox(gateway({ cccccc01: msg("cccccc01", 5, both) }).r, src("insurance@sankash.in"), now);
    const b = await syncMailbox(gateway({ zzzzzz09: { ...msg("cccccc01", 5, both), id: "zzzzzz09" } }).r, src("support@sankash.in"), now);
    const results = [];
    for (const ev of [...a.events, ...b.events]) results.push((await ingest(s, H, ev, now)).result);
    expect(results).toEqual(["created", "duplicate"]);
    const reply = await syncMailbox(gateway({ cccccc02: msg("cccccc02", 30, { To: "insurance@sankash.in", "In-Reply-To": "<cccccc01@mail.example>", References: "<cccccc01@mail.example>" }, "Adding passport copies\n> Please issue policy") }).r, src("insurance@sankash.in"), now);
    expect((await ingest(s, H, reply.events[0], now)).result).toBe("appended");
    expect(s.cases).toHaveLength(1);
  });
  it("continues from the saved position and does not move it when a read fails", async () => {
    const box = { dddddd01: msg("dddddd01", 40, { To: "support@sankash.in" }, "Portal login not working") };
    const ok = await syncMailbox(gateway(box, { history: ["dddddd01"] }).r, src("support@sankash.in", "9001"), now);
    expect(ok).toMatchObject({ cursor: "9100", rescanned: false, gap_from: null });
    expect(ok.events).toHaveLength(1);
    await expect(syncMailbox(gateway(box, { history: ["dddddd01"], failBatch: true }).r, src("support@sankash.in", "9001"), now)).rejects.toThrow("gmail_batch_500");
    const partial = await syncMailbox(gateway({}, { history: ["missing001"] }).r, src("support@sankash.in", "9001"), now);
    expect(partial).toMatchObject({ failed: 1, cursor: "9001" }); // one message unreadable: stay put and retry
  });
  it("rescans a bounded window and flags the gap when Gmail has expired the saved position", async () => {
    const out = await syncMailbox(gateway({ eeeeee01: msg("eeeeee01", 50, { To: "support@sankash.in" }) }, { history: "expired" }).r, src("support@sankash.in", "1"), now);
    expect(out).toMatchObject({ rescanned: true, gap_from: new Date(ACT).toISOString(), cursor: "9001" });
    expect(out.events).toHaveLength(1);
  });
  it("drops auto-replies and bounces but keeps a partner system's cancellation request", async () => {
    const s = new MemoryStore();
    const box = { ffffff01: msg("ffffff01", 5, { To: "support@sankash.in", Subject: "Automatic reply: Out of office", "Auto-Submitted": "auto-replied" }),
      ffffff02: msg("ffffff02", 6, { To: "insurance@sankash.in", From: "Partner Desk <noreply@partner.example>", Subject: "Policy cancellation request BKG-778812", "Auto-Submitted": "auto-generated" }, "Cancel booking BKG-778812") };
    const out = await syncMailbox(gateway(box).r, src("insurance@sankash.in"), now);
    const results = [];
    for (const ev of out.events) results.push(await ingest(s, H, ev, now));
    expect(results.map((r) => r.reason ?? r.result)).toEqual(["auto_response", "created"]);
    expect(s.cases[0]).toMatchObject({ intent: "cancellation", queue: "issuance", evidence_refs: [] }); // reference in message text alone is not checked evidence
    expect(s.events.find((e) => e.case_id)?.actor).toBe("partner_system");
  });
});

describe("durable pages and full text privacy",()=>{
  it("keeps a page position so a bounded read continues rather than rereading page one",async()=>{
    const box={pppppp01:msg("pppppp01",5,{To:"support@sankash.in"},"Login not working"),pppppp02:msg("pppppp02",10,{To:"support@sankash.in"},"Login not working")};
    const g=gateway(box,{pages:[["pppppp01"],["pppppp02"]]});
    const first=await syncMailbox(g.r,src("support@sankash.in"),now,1);
    expect(first.events).toHaveLength(1);expect(JSON.parse(first.cursor!).page).toBe("1");
    const second=await syncMailbox(g.r,src("support@sankash.in",first.cursor),now,1);
    expect(second.events[0].id).toBe("mid:pppppp02@mail.example");expect(second.cursor).toBe("9001");
  });
  it("classifies claims from the full text before storing anything, even when the preview looks ordinary",async()=>{
    const m=msg("kkkkkk01",5,{To:"support@sankash.in"},"Please help with my policy");
    (m.payload as any).parts=[{mimeType:"text/plain",body:{data:btoa("Please help with my policy.\nClaim form attached, hospitalisation in Phuket.")}}];
    const normal=normalise(m,"support@sankash.in",new Date(ACT));
    const s=new MemoryStore();await ingest(s,H,normal.event!,now);
    expect(s.cases[0]).toMatchObject({classification:"claims",summary:null,display_name:"Restricted case",owner_id:null});
    expect(s.events[0].snippet).toBeNull();
  });
});
