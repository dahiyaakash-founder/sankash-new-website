// Gmail reader tests against an invented mailbox served by a fake gateway. No real mailbox, connection or network is used.
import { describe, it, expect } from "vitest";
import { allowed, credentials, reader, syncMailbox, normalise, GATEWAY, BATCH, type Http } from "../../supabase/functions/_shared/work/gmail";
import { ingest, tick } from "../../supabase/functions/_shared/work/engine";
import { DEFAULT_HOURS as H } from "../../supabase/functions/_shared/work/sla";
import { MemoryStore } from "./work/memory-store";

const ACT = "2026-12-23T04:30:00Z", now = new Date("2026-12-23T06:00:00Z");
// A copy delivered through a group carries that group's list identity. Fixtures addressed to a group get it unless the test sets List-Id itself.
const viaGroup = (h: Record<string, string>) => { const g = /(insuranceclaims|insurance|support)@sankash\.in/.exec(h.To ?? "")?.[0]; return g && !("List-Id" in h) ? { "List-Id": `<${g.replace("@", ".")}>` } : {}; };
const msg = (id: string, minutes: number, headers: Record<string, string>, snippet = "Please issue policy for two adults") => ({ id, threadId: "t" + id, snippet: "PREVIEW " + snippet,
  internalDate: String(Date.parse(ACT) + minutes * 60000), payload: { mimeType: "text/plain", body: { data: btoa(snippet) }, headers: Object.entries({ "Message-ID": `<${id}@mail.example>`, From: "Asha Nair <asha@agent.example>", Subject: "Policy request", ...viaGroup(headers), ...headers }).map(([name, value]) => ({ name, value })) } });
const OWNER = "akash@sankash.in", Q = (call: string) => new URL(call.replace("GET ", GATEWAY)).searchParams.get("q")!;
type Opts = { pages?: string[][]; account?: unknown; failBatch?: boolean; failPage?: number; badToken?: boolean; drop?: string[]; extra?: any; swap?: Record<string, any> };
function gateway(box: Record<string, any>, opts: Opts = {}) {
  const calls: string[] = [], proofs: string[] = [], bodies: string[] = [];
  const http: Http = async (url, init) => {
    calls.push(init.method + " " + url.replace(GATEWAY, "").replace(BATCH, "/batch"));
    expect(init.redirect).toBe("error");
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes("/profile")) return json("account" in opts ? opts.account : { emailAddress: OWNER });
    if (url.includes("/messages?")) {
      const pages = opts.pages ?? [Object.keys(box)], token = new URL(url).searchParams.get("pageToken"), i = token ? Number(token) : 0;
      if (opts.badToken && token) return json({}, 400);
      if (opts.failPage === i) return json({}, 503);
      return json({ messages: pages[i].map((id) => ({ id })), ...(i + 1 < pages.length ? { nextPageToken: String(i + 1) } : {}) });
    }
    if (url === BATCH) {
      if (opts.failBatch) return json({}, 500);
      const full = init.body!.includes("format=full"), ids = [...init.body!.matchAll(/messages\/([A-Za-z0-9_-]+)\?/g)].map((m) => m[1]);
      (full ? bodies : proofs).push(...ids);
      // The proof step gets only what was asked for: the id and the list header.
      const view = (id: string) => { const m = full ? opts.swap?.[id] ?? box[id] : box[id]; return !m || full ? m : { id: m.id, payload: { headers: m.payload.headers.filter((h: any) => h.name === "List-Id") } }; };
      const parts = ids.filter((id) => !opts.drop?.includes(id)).map((id) => [!!box[id], view(id)]); if (full && opts.extra) parts.push([true, opts.extra]);
      return new Response(parts.map(([ok, m]) => `--resp\r\nContent-Type: application/http\r\n\r\nHTTP/1.1 ${ok ? "200 OK" : "404 Not Found"}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(m ?? { error: {} })}\r\n`).join("") + "--resp--",
        { status: 200, headers: { "content-type": "multipart/mixed; boundary=resp" } });
    }
    return json({}, 400);
  };
  return { r: reader(http, "test-lovable-key", "test-connection-key"), calls, proofs, bodies };
}
const src = (address: string, cursor: string | null = null) => ({ address, cursor, activation_at: ACT });
const sec = (d: string | Date) => Math.floor(new Date(d).getTime() / 1000), done = JSON.stringify({ v: 1, through: sec(now) });

describe("read-only boundary", () => {
  const list = (q: string, x = "") => `${GATEWAY}/users/me/messages?${new URLSearchParams({ q, fields: "messages(id),nextPageToken", maxResults: "100" })}${x}`, W = " after:1766464199 before:1766469600";
  it("allows only the account check and searches fixed to one of the three groups", () => {
    expect(allowed("GET", `${GATEWAY}/users/me/profile?fields=emailAddress`)).toBe(true);
    for (const g of ["insurance", "support", "insuranceclaims"]) expect(allowed("GET", list(`list:${g}@sankash.in${W}`))).toBe(true);
    for (const q of ["", W.trim(), "from:x@example.com" + W, "list:sales@sankash.in" + W, "list:support@sankash.in.evil.example" + W, `list:support@sankash.in OR in:anywhere${W}`, "list:support@sankash.in"]) expect(allowed("GET", list(q)), q).toBe(false);
    for (const [m, u, b] of [["GET", `${GATEWAY}/users/me/profile`], ["GET", `${GATEWAY}/users/me/messages?maxResults=100`], ["GET", list("list:support@sankash.in" + W, "&q=in:anywhere")], ["GET", list("list:support@sankash.in" + W, "&includeSpamTrash=true")],
      ["GET", `${GATEWAY}/users/me/history?startHistoryId=1`], ["GET", `${GATEWAY}/users/me/threads/abc123`], ["GET", `${GATEWAY}/users/me/labels`], ["GET", `${GATEWAY}/users/me/messages/abc123?format=full`],
      ["GET", `${GATEWAY}/users/me/messages/abc123/attachments/a1`], ["POST", `${GATEWAY}/users/me/messages/send`, "{}"], ["POST", `${GATEWAY}/users/me/messages/abc123/modify`, "{}"], ["DELETE", `${GATEWAY}/users/me/messages/abc123`],
      ["GET", "https://gmail.googleapis.com/gmail/v1/users/me/messages"], ["POST", BATCH, "--b\r\n\r\nPOST /gmail/v1/users/me/messages/send HTTP/1.1\r\n\r\n--b--"],
      ["POST", BATCH, "--b\r\n\r\nGET /gmail/v1/users/me/messages/abc123?format=full HTTP/1.1\r\n\r\n--b--"], ["POST", BATCH, "--b\r\n\r\nGET /gmail/v1/users/me/threads/abc123?format=full HTTP/1.1\r\n\r\n--b--"]] as const)
      expect(allowed(m, u, b), `${m} ${u}`).toBe(false);
  });
  it("stops before any search when the connected account is wrong or missing, without naming it", async () => {
    for (const account of [{ emailAddress: "someone.else@sankash.in" }, { emailAddress: "akash@sankash.in.evil.example" }, { emailAddress: "" }, {}, null]) {
      const { r, calls } = gateway({ aaaaaa01: msg("aaaaaa01", 5, { To: "support@sankash.in" }) }, { account });
      await expect(syncMailbox(r, src("support@sankash.in"), now)).rejects.toThrow(/^connection_unverified$/);
      expect(calls).toEqual(["GET /users/me/profile?fields=emailAddress"]);
      await expect(r.list("support@sankash.in", 1766464199, 1766469600, "")).rejects.toThrow("blocked_request");
    }
  });
  it("checks the account again on every sync", async () => {
    const { r, calls } = gateway({});
    await syncMailbox(r, src("support@sankash.in"), now); await syncMailbox(r, src("insurance@sankash.in"), now);
    expect(calls.map((c) => c.includes("/profile"))).toEqual([true, false, true, false]);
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
      expect(out).toMatchObject({ cursor: done, complete: true, failed: 0, review: 0 });
      expect(calls.filter((c) => c.startsWith("POST"))).toEqual(["POST /batch", "POST /batch"]);
      for (const c of calls.filter((c) => c.includes("/messages?"))) expect(Q(c)).toBe(`list:${address} after:${sec(ACT) - 1} before:${sec(now)}`);
      expect(calls.some((c) => /send|modify|attachments|drafts|threads|history/.test(c))).toBe(false);
      const s = new MemoryStore();
      for (const ev of out.events) await ingest(s, H, ev, now);
      expect(s.cases.every((c) => c.queue === queue)).toBe(true);
      expect(s.cases[0].classification).toBe(queue === "claims" ? "claims" : "standard");
    });
});

describe("filters, duplicates and recovery", () => {
  it("accepts only a proven delivery through one of the three groups, never an employee, shared or personal mailbox copy", () => {
    const n = (h: Record<string, string>) => normalise(msg("bbbbbb01", 5, h), "support@sankash.in", new Date(ACT));
    expect(n({ To: "undisclosed-recipients:;", "List-Id": "Support <support.sankash.in>" })?.event).toMatchObject({ mailbox: "support@sankash.in", scope: "gmail_support" });
    // Addressed or copied to a group but with no proof it came through the group: left out.
    for (const h of [{ To: "support@sankash.in", "List-Id": "" }, { To: "x@example.com", "Delivered-To": "insurance@sankash.in" }, { To: "x@example.com", Cc: "insuranceclaims@sankash.in" },
      { To: "priya.staff@sankash.in" }, { To: "ceo@sankash.in", "Delivered-To": "ceo@sankash.in" }, { To: "someone.personal@gmail.com" },
      { To: "sales@sankash.in", "List-Id": "<sales.sankash.in>" }, { To: "support@sankash.in", "List-Id": "<support.sankash.in.evil.example>" }, { To: "support@sankash.in", "List-Id": "<notsupport.sankash.in>" },
      { To: "support@sankash.in", "List-Id": "<insurance.sankash.in>" }, { To: "support@sankash.in", "List-Id": "<insurance.sankash.in> <support.sankash.in>" }, { To: "support@sankash.in", "List-Id": "support@sankash.in" }])
      expect(n(h), JSON.stringify(h)).toBeNull(); // nothing kept, not even an id
  });
  it("shows a private reply as coverage unknown, and counts a captured reply only with trusted evidence and a thread link", async () => {
    const s = new MemoryStore(), to = { To: "support@sankash.in" }, thread = { "In-Reply-To": "<gggggg01@mail.example>", References: "<gggggg01@mail.example>" };
    const put = async (m: any) => { const x = normalise(m, "support@sankash.in", new Date(ACT))!; return x.event ? await ingest(s, H, x.event, now) : { result: "excluded", reason: x.excluded!.reason }; };
    await put(msg("gggggg01", 0, to, "Portal login is not working"));
    await s.patchCase(s.cases[0].id, { owner_id: "owner-1" });
    // Staff answered the customer directly, outside the group. Nothing arrives: this is unknown, not a confirmed miss.
    await tick(s, H, new Date(Date.parse(ACT) + 70 * 60000));
    expect(s.cases[0].first_human_response_at).toBeNull();
    expect(s.alerts.find((a) => a.audience === "supervisor")?.body).toContain("coverage unknown");
    expect(s.alerts.some((a) => /missed|no first response/i.test(a.body))).toBe(false);
    // A sender address alone proves nothing, an automatic reply is not a human reply, and a reply with no thread link starts nothing.
    expect(await put(msg("gggggg02", 80, { ...to, ...thread, From: "Priya <priya.staff@sankash.in>" }, "Reset link sent"))).toMatchObject({ reason: "reply_unverified" });
    expect((await put(msg("gggggg03", 81, { ...to, ...thread, From: "Support <priya.staff@sankash.in>", Subject: "Automatic reply: away", "Auto-Submitted": "auto-replied", "Authentication-Results": "mx; dmarc=pass header.from=sankash.in" }))).reason).toBe("auto_response");
    expect(s.cases[0].first_human_response_at).toBeNull();
    const ok = { "Authentication-Results": "mx.google.com; dkim=pass; dmarc=pass (p=REJECT) header.from=sankash.in" }, staff = { From: "Priya <priya.staff@sankash.in>", ...ok };
    // Same evidence, but written to colleagues or a partner, sent by a machine, or on a copy whose sender the group rewrote: not a reply to the customer.
    expect((await put(msg("gggggg06", 82, { ...to, ...thread, ...staff }, "Can someone check this?"))).reason).toBe("internal_note");
    expect((await put(msg("gggggg07", 83, { To: "desk@insurer.example, support@sankash.in", ...thread, ...staff }, "Please check this case"))).reason).toBe("internal_note");
    const auto = msg("gggggg08", 84, { To: "asha@agent.example, support@sankash.in", ...thread, ...staff }, "This is an automated message. We have received your request");
    expect(normalise(auto, "support@sankash.in", new Date(ACT))!.event!.kind).toBe("auto_message"); await put(auto);
    expect((await put(msg("gggggg09", 85, { To: "asha@agent.example", "List-Id": "<support.sankash.in>", ...thread, ...ok, From: "'Priya' via Support <support@sankash.in>", "X-Original-Sender": "priya.staff@sankash.in" }, "Done"))).reason).toBe("reply_unverified");
    expect(s.cases[0].first_human_response_at).toBeNull();
    // Trusted evidence, a thread link and addressed to the requester: a human reply by the team, not a resolution, and not pinned on a person.
    expect((await put(msg("gggggg04", 90, { To: "Asha <asha@agent.example>", Cc: "support@sankash.in", "List-Id": "<support.sankash.in>", ...thread, ...staff }, "We have reset your portal access"))).result).toBe("updated");
    expect(s.cases).toHaveLength(1);
    expect(s.cases[0]).toMatchObject({ state: "in_progress", owner_id: "owner-1" });
    expect(s.cases[0].first_human_response_at).not.toBeNull();
    const reply = s.events.find((e) => e.kind === "staff_message")!;
    expect(reply.staff_id ?? null).toBeNull(); expect(JSON.stringify(reply)).not.toContain("priya");
    // A group's own address in From (a rewritten customer message) is never treated as a member of staff.
    expect(normalise(msg("gggggg05", 95, { ...to, ...thread, From: "'Asha' via Support <support@sankash.in>", "Authentication-Results": "mx; dmarc=pass header.from=sankash.in" }), "support@sankash.in", new Date(ACT))?.event?.kind).toBe("message");
  });
  it("keeps a claims copy restricted when the group it was copied to is only in CC, in either arrival order", async () => {
    for (const order of [[0, 1], [1, 0]]) {
      const s = new MemoryStore();
      const copies = [msg("hhhhhh01", 5, { To: "support@sankash.in", Cc: "insuranceclaims@sankash.in", "List-Id": "<support.sankash.in>" }, "Please help with my trip"),
        { ...msg("hhhhhh01", 5, { To: "support@sankash.in", Cc: "insuranceclaims@sankash.in", "List-Id": "<insuranceclaims.sankash.in>" }, "Please help with my trip"), id: "hhhhhh09" }];
      const results = [];
      for (const i of order) results.push((await ingest(s, H, normalise(copies[i], ["support@sankash.in", "insuranceclaims@sankash.in"][i], new Date(ACT))!.event!, now)).result);
      expect(results).toEqual(["created", "duplicate"]); expect(s.cases).toHaveLength(1);
      expect(s.cases[0]).toMatchObject({ classification: "claims", queue: "claims", owner_id: null, summary: null, display_name: "Restricted case" });
      expect(s.events.every((e) => e.snippet === null)).toBe(true);
    }
  });
  it("counts the same message sent to two groups once, and keeps thread replies on the case", async () => {
    const both = { To: "insurance@sankash.in, support@sankash.in" };
    const s = new MemoryStore();
    const a = await syncMailbox(gateway({ cccccc01: msg("cccccc01", 5, both) }).r, src("insurance@sankash.in"), now);
    const b = await syncMailbox(gateway({ zzzzzz09: { ...msg("cccccc01", 5, { ...both, "List-Id": "<support.sankash.in>" }), id: "zzzzzz09" } }).r, src("support@sankash.in"), now);
    const results = [];
    for (const ev of [...a.events, ...b.events]) results.push((await ingest(s, H, ev, now)).result);
    expect(results).toEqual(["created", "duplicate"]);
    const reply = await syncMailbox(gateway({ cccccc02: msg("cccccc02", 30, { To: "insurance@sankash.in", "In-Reply-To": "<cccccc01@mail.example>", References: "<cccccc01@mail.example>" }, "Adding passport copies\n> Please issue policy") }).r, src("insurance@sankash.in"), now);
    expect((await ingest(s, H, reply.events[0], now)).result).toBe("appended");
    expect(s.cases).toHaveLength(1);
  });
  it("re-reads an overlap for late mail, never reaching before activation, and captures it once", async () => {
    const later = new Date("2026-12-25T06:00:00Z"), at = (iso: string) => (Date.parse(iso) - Date.parse(ACT)) / 60000;
    const box: Record<string, any> = { dddddd01: msg("dddddd01", at("2026-12-25T02:00:00Z"), { To: "support@sankash.in" }, "Portal login not working") }, s = new MemoryStore();
    const one = await syncMailbox(gateway(box).r, src("support@sankash.in"), later);
    for (const e of one.events) await ingest(s, H, e, later);
    box.dddddd02 = msg("dddddd02", at("2026-12-25T03:00:00Z"), { To: "support@sankash.in" }, "Commission payout pending"); // received earlier, visible only now
    const g = gateway(box), two = await syncMailbox(g.r, src("support@sankash.in", one.cursor), new Date("2026-12-25T06:01:00Z")), results = [];
    expect(Q(g.calls[1])).toBe(`list:support@sankash.in after:${sec(later) - 6 * 3600} before:${sec(later) + 60}`);
    for (const e of two.events) results.push((await ingest(s, H, e, later)).result);
    expect(results).toEqual(["duplicate", "created"]);
    const early = gateway({}); await syncMailbox(early.r, src("support@sankash.in", done), now);
    expect(Q(early.calls[1])).toContain(`after:${sec(ACT) - 1} `);
  });
  it("catches up after a long outage in bounded windows and says it is incomplete until it is done", async () => {
    const late = new Date(Date.parse(ACT) + 10 * 86400000), g = gateway({}), out = await syncMailbox(g.r, src("support@sankash.in"), late, 1);
    expect(out).toMatchObject({ complete: false, cursor: JSON.stringify({ v: 1, through: sec(ACT) - 1 + 7 * 86400 }) });
    expect(await syncMailbox(g.r, src("support@sankash.in", out.cursor), late, 1)).toMatchObject({ complete: true, cursor: JSON.stringify({ v: 1, through: sec(late) }) });
  });
  it("does not move its position when a page, a batch or one message fails, and the retry captures each message once", async () => {
    const box = { dddddd01: msg("dddddd01", 40, { To: "support@sankash.in" }, "Portal login not working"), dddddd02: msg("dddddd02", 41, { To: "support@sankash.in" }, "Commission payout pending") };
    const pages = [["dddddd01"], ["dddddd02"]], cursor = JSON.stringify({ v: 1, through: sec(ACT) });
    await expect(syncMailbox(gateway(box, { pages, failPage: 1 }).r, src("support@sankash.in", cursor), now)).rejects.toThrow("gmail_503");
    await expect(syncMailbox(gateway(box, { failBatch: true }).r, src("support@sankash.in", cursor), now)).rejects.toThrow("gmail_batch_500");
    expect(await syncMailbox(gateway(box, { drop: ["dddddd02"] }).r, src("support@sankash.in", cursor), now)).toMatchObject({ failed: 1, cursor });
    const s = new MemoryStore(), out = await syncMailbox(gateway(box, { pages }).r, src("support@sankash.in", cursor), now);
    for (const e of [...out.events, ...out.events]) await ingest(s, H, e, now);
    expect(out.cursor).toBe(done); expect(s.events).toHaveLength(2);
    // A message deleted after the search does not block the queue, but coverage is no longer claimed as complete.
    expect(await syncMailbox(gateway({}, { pages: [["missing001"]] }).r, src("support@sankash.in", cursor), now)).toMatchObject({ failed: 0, review: 1, cursor: done });
  });
  it("drops auto-replies and bounces but keeps a partner system's cancellation request", async () => {
    const s = new MemoryStore();
    const box = { ffffff01: msg("ffffff01", 5, { To: "insurance@sankash.in", Subject: "Automatic reply: Out of office", "Auto-Submitted": "auto-replied" }),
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
    expect(first.events).toHaveLength(1);expect(first.complete).toBe(false);expect(JSON.parse(first.cursor!).page).toBe("1");
    const second=await syncMailbox(g.r,src("support@sankash.in",first.cursor),now,1);
    expect(second.events[0].id).toBe("mid:pppppp02@mail.example");expect(second.cursor).toBe(done);
    const lists=g.calls.filter(c=>c.includes("/messages?"));expect(Q(lists[1])).toBe(Q(lists[0]));
    // A page position Gmail no longer accepts restarts the same window rather than skipping it.
    const again=await syncMailbox(gateway(box,{badToken:true}).r,src("support@sankash.in",first.cursor),now);
    expect(again.events.map(e=>e.id)).toEqual(["mid:pppppp01@mail.example","mid:pppppp02@mail.example"]);
  });
  it("classifies claims from the full text before storing anything, even when the preview looks ordinary",async()=>{
    const m=msg("kkkkkk01",5,{To:"support@sankash.in"},"Please help with my policy");
    (m.payload as any).mimeType="multipart/mixed";(m.payload as any).parts=[{mimeType:"text/plain",body:{data:btoa("Please help with my policy.\nClaim form attached, hospitalisation in Phuket.")}}];
    const normal=normalise(m,"support@sankash.in",new Date(ACT));
    const s=new MemoryStore();await ingest(s,H,normal!.event!,now);
    expect(s.cases[0]).toMatchObject({classification:"claims",summary:null,display_name:"Restricted case",owner_id:null});
    expect(s.events[0].snippet).toBeNull();
  });
});

describe("a mailbox that also holds personal mail", () => {
  const personal = { To: "akash@sankash.in", From: "Friend <friend@personal.example>", Subject: "Family dinner" };
  it("drops everything that is not proven group mail before its text is requested, and keeps nothing about it", async () => {
    const box = { group001: msg("group001", 5, { To: "support@sankash.in" }, "Portal login is not working"),
      private01: { ...msg("private01", 6, { ...personal, "In-Reply-To": "<group001@mail.example>", References: "<group001@mail.example>" }, "Private reply in the same conversation"), threadId: "tgroup001" },
      private02: msg("private02", 7, { ...personal, Cc: "support@sankash.in" }, "Fwd: List-Id: <support.sankash.in> insurance claim"),
      private03: msg("private03", 8, { ...personal, "List-Id": "<support.sankash.in.evil.example>" }), private04: msg("private04", 9, { ...personal, "List-Id": "<insurance.sankash.in>" }) };
    const g = gateway(box), out = await syncMailbox(g.r, src("support@sankash.in"), now);
    expect(g.proofs).toHaveLength(5); expect(g.bodies).toEqual(["group001"]);
    expect(out.events.map((e) => e.id)).toEqual(["mid:group001@mail.example"]); expect(out).toMatchObject({ excluded: [], review: 0, failed: 0, cursor: done });
    expect(JSON.stringify(out)).not.toMatch(/private0|friend|dinner|PREVIEW|akash@/i);
  });
  it("rejects two different group stamps on one copy and marks coverage for review by count only", async () => {
    const m = msg("group002", 5, { To: "support@sankash.in" }); m.payload.headers.push({ name: "List-Id", value: "<insurance.sankash.in>" });
    const g = gateway({ group002: m }), out = await syncMailbox(g.r, src("support@sankash.in"), now);
    expect(g.bodies).toEqual([]); expect(out).toMatchObject({ events: [], excluded: [], seen: [], review: 1 });
  });
  it("checks the id and the proof again on the full message", async () => {
    const ok = msg("group003", 5, { To: "support@sankash.in" }), other = msg("private05", 5, personal), go = (o: Opts) => syncMailbox(gateway({ group003: ok }, o).r, src("support@sankash.in"), now);
    const extra = await go({ extra: other }); expect(extra.seen.map((x) => x.id)).toEqual(["mid:group003@mail.example"]); expect(extra.failed).toBe(0);
    expect(await go({ swap: { group003: other } })).toMatchObject({ events: [], seen: [], failed: 1, cursor: null });
    expect(await go({ swap: { group003: { ...other, id: "group003" } } })).toMatchObject({ events: [], excluded: [], seen: [] });
  });
  it("reads the text beside photos and never requests or uses photos, files or an attached email", async () => {
    const part = (mimeType: string, text: string, filename = "") => ({ mimeType, filename, body: { data: btoa(text) } });
    const m: any = msg("group004", 5, { To: "insurance@sankash.in" });
    m.payload.mimeType = "multipart/mixed"; delete m.payload.body;
    m.payload.parts = [{ mimeType: "multipart/related", parts: [{ mimeType: "multipart/alternative", parts: [part("text/plain", "Please issue policy, photo attached")] }, { mimeType: "image/jpeg", filename: "passport.jpg", body: { attachmentId: "att1" } }] },
      part("text/plain", "FILE CONTENT", "notes.txt"), { mimeType: "message/rfc822", filename: "", parts: [part("text/plain", "ATTACHED EMAIL")] }];
    const g = gateway({ group004: m }), out = await syncMailbox(g.r, src("insurance@sankash.in"), now);
    expect(out.events[0].text).toBe("Please issue policy, photo attached");
    expect(g.calls.some((c) => /attachment|thread/i.test(c))).toBe(false);
  });
  it("never shows the connected account to staff, even when its owner writes to a group", async () => {
    const s = new MemoryStore(), out = await syncMailbox(gateway({ group005: msg("group005", 5, { To: "support@sankash.in", From: "Akash <akash@sankash.in>" }, "Portal login is not working") }).r, src("support@sankash.in"), now);
    await ingest(s, H, out.events[0], now);
    expect(s.cases[0].display_name).toBe("Unknown"); expect(JSON.stringify([s.cases, s.events, [...s.contacts.values()]])).not.toMatch(/akash/i);
  });
});

describe("the one approved connection", () => {
  it("uses only the fixed connection and never falls back to another one", () => {
    const env = (vars: Record<string, string>) => credentials((name) => vars[name]);
    expect(env({ LOVABLE_API_KEY: "a", GOOGLE_MAIL_API_KEY: "b", GOOGLE_MAIL_API_KEY_1: "c", OPS_EMAIL_CONNECTION_KEY_NAME: "GOOGLE_MAIL_API_KEY_1" })).toEqual({ lovableKey: "a", connectionKey: "b" });
    expect(env({ LOVABLE_API_KEY: "a", GOOGLE_MAIL_API_KEY_1: "c", OPS_EMAIL_CONNECTION_KEY_NAME: "GOOGLE_MAIL_API_KEY_1" })).toBeNull();
    expect(env({ GOOGLE_MAIL_API_KEY: "b" })).toBeNull();
  });
});
