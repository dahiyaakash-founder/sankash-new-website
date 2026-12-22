import type { StaffCard } from "./website-staff-brief.ts";
import { agents, base, object, positive, type Job } from "./website-hello.ts";
import { assignTicket, ownerReadBack } from "./website-assign.ts";

// These are a dedicated web chat integration and its contact-centre inbox.
// They are distinct from the WhatsApp integration and its conversations.
export const widgetId = 56619;
export const inboxId = 65737;
const widgetHost = "https://api.phone91.com";
const admin = { id: 628583, name: "Akash" };
// This exact text is the only trigger for the private MSG91 assignment rule.
const pilotLabel = "INTERNAL TEST · Dummy form · No follow-up";
const topics: Record<string, string> = {
  traveler_emi_enquiry: "a customer is looking for Travel Now Pay Later (Holiday EMI)",
  agent_quote_review: "a travel agent has requested a quote review",
  traveler_quote_unlock: "a traveller wants help with a trip or quote",
  insurance_query: "a customer needs help with travel insurance",
  agent_onboarding: "a travel agent requested onboarding help",
  demo_request: "a business has requested a demo",
  support_request: "a customer has requested support",
  contact_form: "a visitor has a general enquiry",
  sandbox_access_request: "a developer has requested sandbox access",
  production_access_request: "a developer has requested production access",
  integration_query: "a developer needs help with an integration",
};
export type InboxJob = Pick<Job, "lead_id" | "lease" | "reference" | "channel_id" | "route"> & {
  source: string;
  action: "create" | "verify";
  phone_tail: string | null;
  tenure: string | null;
  month?: string;
  destination?: string;
  mode: "pilot" | "live";
};
type Result = {
  result: "assigned" | "existing" | "review" | "waiting";
  reason: string;
  channel?: number;
  agent?: number;
};
const review = (reason: string): Result => ({ result: "review", reason });
const clientName = (job: Pick<Job,"reference">) => "SanKash Web " + job.reference.replace("-", "");
const owner = (job: InboxJob) => job.mode === "pilot" ? admin : agents[job.route];

// Only server-generated words and narrowly validated facts reach Hello. Never
// provide a customer phone or email to widget identity resolution, which can
// merge records. The web ticket is an internal brief, not a WhatsApp message.
export function brief(job: InboxJob) {
  if (!/^SK-[A-F0-9]{12}$/.test(job.reference) || !Object.hasOwn(topics, job.source) ||
      !Object.hasOwn(agents, job.route)) throw Error("invalid_job");
  const trial = job.mode === "pilot";
  const topic = job.route === "nanci" && job.source !== "agent_onboarding" ? topics.insurance_query : topics[job.source];
  const months = job.source === "traveler_emi_enquiry"
    ? /^(3|6|9|12|18|24)(?: months?)?$/i.exec(String(job.tenure))?.[1] : null;
  const emi = !trial && job.source === "traveler_emi_enquiry";
  const destination = typeof job.destination === "string" && /^[\p{L}\p{M} ]{2,42}$/u.test(job.destination)
    ? job.destination.trim() : "";
  const month = typeof job.month === "string" && /^(January|February|March|April|May|June|July|August|September|October|November|December)$/.test(job.month)
    ? job.month : "";
  return [
    trial ? pilotLabel : "SanKash website · Internal handoff",
    "Hi " + owner(job).name + ", " + topic + ".",
    "Reference " + job.reference,
    emi && destination && "Trip to " + destination,
    emi && month && "Travel in " + month,
    emi && months && "Requested tenure " + months + " months",
    !trial && (/^\d{4}$/.test(job.phone_tail ?? "")
      ? "Mobile ending " + job.phone_tail : "No eligible mobile supplied"),
    !trial && "Check the contact preference and follow up in the customer channel. Replies here stay internal.",
    !trial && "https://www.sankash.in/ops/hello/" + job.reference,
  ].filter(Boolean).join("\n");
}

export async function processInbox(job: InboxJob, auth: string, widget: string,
  permitted: () => Promise<boolean>, http: typeof fetch = fetch, card?: StaffCard): Promise<Result> {
  const pilot = job.mode === "pilot";
  if ((!pilot && !auth) || !widget || auth === widget || !["pilot", "live"].includes(job.mode) ||
      !["create","verify"].includes(job.action) || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.lead_id) ||
      !/^SK-[A-F0-9]{12}$/.test(job.reference) || !Object.hasOwn(agents, job.route) ||
      !Object.hasOwn(topics, job.source)) return review("invalid_job");
  // The old admin-only rehearsal never accepts a brief. The new path uses a
  // separately leased job and must prove its synthetic identity and owner first.
  if (card && (pilot || job.action !== "create" || !card.text || !card.title)) return review("invalid_job");
  let identityProof: { name:string; uuid:string; unique:string } | undefined;
  const target = owner(job);
  let pinned = job.channel_id ?? undefined;
  if (job.action === "verify" && !positive(pinned)) return review("invalid_job");
  if (job.action === "create" && pinned != null) return review("invalid_job");
  // No admin lookup, cross-inbox search or assignment API in a synthetic run.
  // The workflow in Website Enquiries assigns the marked message to Akash.
  if (pilot && job.action !== "create") return review("pilot_manual_check");
  const waiting = (reason: string): Result => pinned ? {result:"waiting",reason,channel:pinned} : review("create_unconfirmed");
  const call = async (path: string, method: string, body?: unknown, client?: string) => {
    const isWidget = path.startsWith("/");
    if (pilot && !isWidget) throw Error("permission");
    const response = await http((isWidget ? widgetHost : base) + path, {
      method, redirect: "error", signal: AbortSignal.timeout(4500),
      headers: { "Content-Type": "application/json", Accept:"application/json",
        ...(isWidget ? { Authorization: client ? widget + ":" + client : widget } : { authkey: auth }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw Error([401,403].includes(response.status) ? "permission" : "unavailable");
    const data: unknown = await response.json();
    if (!object(data) || data.status === "Failure" || data.success === false ||
      /permission|denied|failed|invalid/i.test(String(data.message))) throw Error("rejected");
    return data;
  };
  const label = card ? "Website " + card.title.split(" · ")[1] + " " + job.reference.replace("-","") : clientName(job);
  const lookup = async () => {
    return findTicket(job, pinned, path=>call(path,"GET"), !!card, label);
  };
  let phase = "search";
  try {
    let ticket = pilot ? null : await lookup();
    if (!ticket && job.action === "create" && pinned == null) {
      phase = "widget";
      const info = await call("/widget-info/", "GET");
      if (Number(info.inbox_id) !== widgetId || info.chat_status !== 1 ||
          info.bot_id != null || info.chatbot_enable !== false ||
          ((pilot || card) && (info.bot_id !== null || info.name !== "Website Enquiries" ||
            !Array.isArray(info.teams) || info.teams.length !== 0))) {
        return review("widget_mismatch");
      }
      if (!await permitted()) return review("no_permission");
      // A second attempt for the same test lead must see any existing chat.
      // No lead UUID, contact data or token is part of the visible identity.
      const unique = pilot ? await pilotIdentity(job.lead_id) : "sanweb-" + crypto.randomUUID();
      const identity = { name:label, unique_id:unique };
      const client = await call("/v2/pubnub-channels/list/", "POST", identity);
      if (!Array.isArray(client.channels) || client.channels.length !== 0 ||
          client.unique_id !== identity.unique_id || client.customer_name !== identity.name ||
          client.customer_number || client.customer_mail || client.is_blocked ||
          typeof client.presence_channel !== "string" || !/^[A-Za-z0-9._:-]{4,200}$/.test(client.presence_channel) ||
          typeof client.uuid !== "string" || !/^[a-f\d]{24}$/i.test(client.uuid)) return review("identity_mismatch");
      if (!await permitted()) return review("no_permission");
      phase = "submit";
      const reply = await call("/v2/send/", "POST", {
        // A new widget conversation needs the identified client's channel details.
        // Only the pseudonymous identity and provider fields belong in this payload.
        type:"widget", message_type:"text", widget_msg_id:job.reference,
        chat_id:null, session_id:null, user_data:{}, sessionVariables:{},
        channelDetail:{
          uuid:client.uuid, unique_id:identity.unique_id, presence_channel:client.presence_channel,
          customer_name:identity.name, customer_number:null, customer_mail:null, team_id:null,
          new:true, chatInputSubmitted:false, call_enabled:null, country:null, country_iso2:null,
          pseudo_name:null, is_blocked:null,
        },
        content:{text:card ? "WEBSITE LEAD · Internal routing · " + job.reference + " · Do not reply" : brief(job), attachment:[]},
      }, client.uuid).catch(() => null);
      if (reply?.success === true && object(reply.data)) {
        // The widget returned data.id in the pilot. Accept the documented
        // chat_id as well, but never substitute a ticket ID or pick between two chats.
        const { id, chat_id } = reply.data;
        if (id != null && chat_id != null && id !== chat_id) return review("conflicting_chat_ids");
        const chatId = chat_id ?? id;
        if (positive(chatId)) pinned = chatId;
      }
      if (pilot) {
        if (!pinned) return review("create_unconfirmed");
        // Re-read only this synthetic client's chat. A successful send alone
        // never proves assignment. On lag or uncertainty, stop without replay.
        const check: Result = { ...review("pilot_check_owner"), channel:pinned };
        if (!await permitted()) return check;
        const current = await call("/v2/pubnub-channels/list/", "POST", {}, client.uuid).catch(() => null);
        if (!current || current.uuid !== client.uuid || current.unique_id !== unique ||
            current.customer_name !== identity.name || current.customer_number || current.customer_mail ||
            !Array.isArray(current.channels) || current.channels.length !== 1) return check;
        const chat = current.channels[0];
        if (!object(chat) || chat.id !== pinned || chat.is_closed !== false || chat.assigned_type !== "agent" ||
            (chat.assigned_id !== admin.id && chat.assigned_id !== String(admin.id))) return check;
        return {result:"existing",channel:pinned,agent:admin.id,reason:"pilot_admin"};
      }
      if (card) {
        if (!pinned || !reply || !object(reply.data) || reply.success !== true) return review("create_unconfirmed");
        identityProof = {name:identity.name, uuid:client.uuid, unique};
      }
      phase = "verify";
      ticket = await lookup();
      if (ticket && !pinned) return {result:"review", reason:"check_identity", channel:ticket.id};
      if (!ticket && !pinned) return review("create_unconfirmed");
    } else if (ticket && job.action === "create") {
      // A new lease cannot prove who created a pre-existing chat.
      return review("duplicate_reference");
    }
    if (!ticket) return waiting("await_inbox");
    pinned = ticket.id;
    if (!ticket.owner) {
      const fresh = await lookup();
      if (!fresh || fresh.id !== pinned || fresh.owner !== null) return review("thread_changed");
      if (!await permitted()) return review("no_permission");
      phase = "assign";
      if (card) {
        // Staff-first path: one strict PUT, then read-only confirmation.
        const failed = await assignTicket(pinned, target.id, auth, http);
        if (failed) return review(failed);
        const id = pinned;
        let seen: Awaited<ReturnType<typeof lookup>> = null;
        let back: string;
        try {
          back = await ownerReadBack(async () => seen = await lookup(), id, target.id);
        } catch (error) {
          back = error instanceof Error && error.message === "protected_owner"
            ? "assign_readback_conflict" : "assign_readback_failed";
        }
        if (back || !seen) return review(back || "assign_readback_failed");
        ticket = seen;
      } else {
        await call("hello/ticket-assign", "PUT", { channel:pinned, type:"chat",
          assignee_id:target.id, assignee_type:"agent" });
        const verified = await lookup();
        if (verified?.id !== pinned || verified.owner !== target.id) return review("owner_unconfirmed");
        ticket = verified;
      }
    }
    const confirmed = ticket.owner === target.id;
    if (card && confirmed) {
      // There is never a phone or email on the synthetic widget identity.
      // The second message must be bound to this exact synthetic chat.
      if (!identityProof || !await permitted()) return review("no_permission");
      const { name, uuid, unique } = identityProof;
      const current = await call("/v2/pubnub-channels/list/", "POST", {}, uuid);
      const chat = Array.isArray(current.channels) && current.channels.length === 1 ? current.channels[0] : null;
      if (current.uuid !== uuid || current.unique_id !== unique || current.customer_name !== name ||
          current.customer_number || current.customer_mail || current.is_blocked || !object(chat) ||
          chat.id !== pinned || chat.is_closed !== false || chat.assigned_type !== "agent" ||
          String(chat.assigned_id) !== String(target.id)) return review("identity_mismatch");
      const check = await lookup();
      if (check?.id !== pinned || check.owner !== target.id || !await permitted()) return review("thread_changed");
      phase = "brief";
      // One POST, never repeated. Its answer is only a receipt, never proof.
      let receipt: Record<string, unknown>;
      try {
        receipt = await call("/v2/send/", "POST", {
          type:"widget", message_type:"text", chat_id:pinned, widget_msg_id:job.reference+"-staff",
          content:{text:card.text, attachment:[]},
        }, uuid);
      } catch (error) {
        // An explicit refusal has its own code. A timeout, redirect, bad status
        // or unreadable answer stays "brief_unconfirmed" through the handler below.
        if (error instanceof Error && error.message === "rejected") return review("brief_receipt_rejected");
        throw error;
      }
      const refused = briefReceipt(receipt, pinned);
      if (refused) return review(refused);
      // A positive receipt without a ticket ID is tied to the already pinned
      // chat and nothing else. Acceptance needs the independent strict read
      // below. Read-only checks may repeat; the send and the assignment never do.
      for (const ms of [0, 350, 900]) {
        if (ms) await new Promise(resolve => setTimeout(resolve, ms));
        let current: Awaited<ReturnType<typeof lookup>>;
        try {
          current = await lookup();
        } catch (error) {
          const code = error instanceof Error ? error.message : "";
          if (["permission","rejected","ambiguous_match","wrong_ticket","protected_owner"].includes(code)) throw error;
          return review("brief_readback_failed");
        }
        if (current?.id !== pinned || current.owner !== target.id) return review("brief_readback_thread");
        if (current.latest === card.text && card.text.includes(job.reference))
          return {result:"assigned", channel:pinned, agent:target.id, reason:"brief_verified"};
      }
      return review("brief_readback_mismatch");
    }
    return {result:confirmed ? "assigned" : "existing", channel:ticket.id, agent:ticket.owner!,
      reason:confirmed ? "owner_verified" : "keep_owner"};
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (["permission","rejected","ambiguous_match","wrong_ticket","protected_owner"].includes(code)) return review(code);
    // A lost response after a write must never lead to another ticket or PUT.
    if (pilot && pinned) return {...review("pilot_check_owner"),channel:pinned};
    if (phase === "submit" || phase === "verify") return waiting("verify_create");
    return review(phase + "_unconfirmed");
  }
}

// The answer to the second widget post on an already verified ticket. It may
// omit the ticket ID, but success must be explicit and nothing in it may point
// anywhere else. Returns "" or a short code; nothing from the answer is kept.
function briefReceipt(receipt: Record<string, unknown>, pinned: number): string {
  const data = receipt.data;
  if (data != null && !object(data)) return "brief_receipt_malformed";
  const parts = data == null ? [receipt] : [receipt, data];
  const clear = (x: unknown) => x == null || x === false || (Array.isArray(x) && !x.length) ||
    (object(x) && !Object.keys(x).length);
  const bad = (x: unknown) => x != null && /fail|error|reject|denied|invalid/i.test(String(x));
  if (receipt.success !== true || parts.some(part => part.success === false || bad(part.status) ||
      !clear(part.hasError) || !clear(part.errors) || !clear(part.error))) return "brief_receipt_rejected";
  // Any ticket ID that is supplied must be this exact pinned chat.
  if (parts.some(part => [part.chat_id, part.id].some(x => x != null && x !== pinned)))
    return "brief_receipt_conflict";
  return "";
}

async function pilotIdentity(lead: string) {
  const bytes = new TextEncoder().encode("sankash-website-pilot:" + widgetId + ":" + lead);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "sanpilot-" + Array.from(digest.slice(0,16), b => b.toString(16).padStart(2,"0")).join("");
}

async function findTicket(job: Pick<Job,"reference">, pinned:number|undefined,
  get:(path:string)=>Promise<Record<string,unknown>>, strict = false, label = clientName(job)) {
  const query = new URLSearchParams({ type:"open", cc_inboxes:String(inboxId),
      queue: job.reference.replace("-", ""), page_size:"5" });
  const result = await get((strict ? "hello/tickets/tickets/?" : "hello/tickets/tickets?") + query);
  const rows = result.chat_channels;
  if (!Array.isArray(rows) || rows.length > 1 || Number(result.total_ticket_count) > rows.length) {
    throw Error("ambiguous_match");
  }
  const counts = [result.total_ticket_count,result.total_chat_count].filter(x=>x!=null);
  if (strict && (result.hasError || result.errors != null || (result.status != null && String(result.status).toLowerCase() !== 'success') || !counts.length || counts.some(x=>x!==rows.length))) throw Error("ambiguous_match");
  if (!rows.length) return null;
  const row = rows[0];
  if (!object(row) || !positive(row.id) || (pinned && row.id !== pinned) ||
    (strict && (row.customer_mail || row.customer_number || row.team_id != null || row.draft_exist ||
      row.is_spam || row.is_closed || (row.state != null && row.state !== "open"))) ||
    row.customer_name !== label || row.is_blocked !== false || row.is_deleted !== false ||
    !["chat","widget"].includes(String(row.origin)) || !Array.isArray(row.inbox_ids) ||
    row.inbox_ids.length !== 1 || !row.inbox_ids.every(x => object(x) &&
      ["chat","widget"].includes(String(x.origin)) && [widgetId,inboxId].includes(Number(x.inbox_id))) ||
    (row.inbox_id != null && ![widgetId,inboxId].includes(Number(row.inbox_id)))) throw Error("wrong_ticket");
  const free = row.assignee_id === null && row.assignee_type == null;
  if (!free && (!positive(row.assignee_id) || row.assignee_type !== "agent")) throw Error("protected_owner");
  const last = object(row.last_message) ? row.last_message : {};
  const m = object(last.message) ? last.message : last;
  const content = object(m.content) ? m.content : m;
  const text = content.text ?? (typeof m.message === 'string' ? m.message : null) ?? (typeof last.message === "string" ? last.message : null);
  // On the strict path a shortened or deleted message, or one that names
  // another chat, is never the brief.
  const partial = strict && ([last, m, content].some(x => x.show_more || x.deleted || x.is_deleted) ||
    [last.chat_id, m.chat_id].some(x => x != null && x !== row.id));
  const latest = !partial && row.last_message_by === "client" && typeof text === "string" && !m.deleted && !m.is_deleted
    ? text.replace(/<br\s*\/?>/gi, "\n").replace(/\r\n/g, "\n") : null;
  return { id:row.id, owner:free ? null : Number(row.assignee_id), latest };
}

// Do not promise a named RM until a separate provider read confirms that the
// website ticket exists for this reference and that the intended RM owns it.
export async function confirmedOwner(job:Pick<Job,"reference"|"route">, auth:string, http:typeof fetch=fetch, pin?:number) {
  try {
    const ticket = await findTicket(job,pin,async path=>{
      const response=await http(base+path,{method:"GET",redirect:"error",
        signal:AbortSignal.timeout(4500),headers:{authkey:auth,"Content-Type":"application/json"}});
      if(!response.ok) throw Error();
      const data:unknown=await response.json();
      if(!object(data) || data.status==="Failure" || data.success===false) throw Error();
      return data;
    });
    return ticket?.owner===agents[job.route].id;
  } catch { return false; }
}
