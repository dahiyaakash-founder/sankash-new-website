// The only customer-facing message is the approved acknowledgement for a new,
// opted-in website submission. Never accept a recipient, owner or template from HTTP.
export const sender = "919289306006";
export const template = "sk_website_tnpl_v2";
export const generalTemplate = "sk_website_enquiry_v2";
export const chosenTemplate = (job: Job) => job.route === "jaya" ? template : generalTemplate;
export const agents = {
  jaya: { id: 630635, name: "Jaya" },
  shibani: { id: 630640, name: "Shibani" },
  nanci: { id: 630633, name: "Nanci" },
} as const;
const integration = 8102;
const contactCenter = 65514;
export const base = "https://control.msg91.com/api/v5/";

export type Job = {
  lead_id: string;
  lease: string;
  action: "send" | "lookup";
  phone: string;
  route: keyof typeof agents;
  reference: string;
  channel_id: number | null;
  firstName?: string;
  onboarding?: boolean;
  namespace?: string;
  destination?: string;
};
export type Outcome = {
  result: "accepted" | "waiting" | "assigned" | "existing" | "review" | "suppressed";
  reason: string;
  provider?: string;
  channel?: number;
  agent?: number;
};

export function object(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}
export const positive = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0;
export type Ticket = { id: number; owner: number | null; hasReference: boolean; stop: boolean };
export const isStop = (s: string) => /^(stop|unsubscribe|cancel|opt[\s-]?out|stop all|please stop|do not message me|stop messages)[.! ]*$/i.test(s.trim());

function inboxMatches(item: Record<string, unknown>) {
  // MSG91 has both a WhatsApp integration id and a distinct CC inbox id.
  const ids = Array.isArray(item.inbox_ids) ? item.inbox_ids : [];
  const origins = ids.filter(x => object(x) && x.origin === "whatsapp");
  if (item.inbox_id == null && !origins.length) return false;
  return (item.inbox_id == null || [integration, contactCenter].includes(Number(item.inbox_id)))
    && ids.length === origins.length && origins.every(x => [integration, contactCenter].includes(Number(x.inbox_id)));
}

function selectTicket(list: unknown, job: Job): Ticket | null {
  if (!object(list) || !Array.isArray(list.chat_channels) || list.success === false ||
      list.status === "Failure" || Number(list.total_ticket_count) > list.chat_channels.length) {
    throw Error("lookup_invalid");
  }
  if (!list.chat_channels.length) return null;
  // A fuzzy search hit, an omitted owner or mixed inboxes cannot authorize a write.
  const row = list.chat_channels[0];
  if (list.chat_channels.length !== 1 || !object(row) || !positive(row.id) ||
      row.origin !== "whatsapp" || !inboxMatches(row) || row.is_deleted !== false || row.is_blocked !== false ||
      ![job.phone, "91"+job.phone, "+91"+job.phone].includes(String(row.customer_number))) {
    throw Error("ambiguous_match");
  }
  if (job.channel_id != null && row.id !== job.channel_id) throw Error("thread_changed");
  const unassigned = row.assignee_id === null && row.assignee_type == null;
  if (!unassigned && (row.assignee_type !== "agent" || !positive(row.assignee_id))) throw Error("protected_owner");
  const last = object(row.last_message) ? row.last_message : {};
  const message = object(last.message) ? last.message : last;
  const text = [message.text, message.message, message.content, object(message.content) && message.content.text, last.message]
    .filter((x): x is string => typeof x === "string");
  return {
    id: row.id,
    owner: unassigned ? null : Number(row.assignee_id),
    hasReference: row.last_message_by === "client" && text.some(line => {
      const refs = line.match(/\bSK-[A-F0-9]{12}\b/g);
      return refs?.length === 1 && refs[0] === job.reference;
    }),
    stop: row.last_message_by === "client" && text.some(isStop),
  };
}

// Only allow short, single-line names and destinations. Never send form prose,
// loan amounts, URLs, mobile numbers, reference codes or CRM identifiers.
function words(value:unknown, fallback:string) {
  if (typeof value !== "string") return fallback;
  const normalized = value.trim().replace(/ +/g, " ");
  return /^[\p{L}\p{M}][\p{L}\p{M} ’'-]{0,39}$/u.test(normalized) &&
    !/\b(?:stop|unsubscribe|https?|www)\b/i.test(normalized) ? normalized : fallback;
}
// The public holiday EMI form has no name field and saves this placeholder. Never greet with it.
export const unnamed = "Traveler Enquiry";
export function copyFor(job:Job) {
  const name = words(job.firstName === unnamed ? undefined : job.firstName, "there").split(" ")[0];
  const place = words(job.destination, "your trip");
  const trip = /^maldives$/i.test(place) ? "the Maldives" : place;
  const tnpl = job.route === "jaya";
  const topic = job.route === "nanci"
    ? job.onboarding ? "agent onboarding enquiry" : "travel insurance enquiry"
    : "website enquiry";
  const fields = tnpl ? [name, trip] : [name, topic, agents[job.route].name];
  const body = tnpl
    ? "Hi {{1}} 👋\n\nWe’ve received your holiday EMI enquiry for {{2}}.\n\n*Reply Hi* to discuss your EMI options with Jaya right here.\n\nReply STOP to opt out."
    : "Hi {{1}} 👋\n\nWe’ve received your {{2}}.\n\n*Reply Hi* to discuss your enquiry with {{3}} right here.\n\nReply STOP to opt out.";
  return { fields, body, text:body.replace(/\{\{(\d)\}\}/g,(_,i)=>fields[Number(i)-1]) };
}

export function acknowledgement(job: Job) {
  const {fields} = copyFor(job);
  return {
    integrated_number: sender, content_type: "template",
    payload: { messaging_product: "whatsapp", type: "template", template: {
      ...(job.namespace ? {namespace:job.namespace} : {}),
      name: chosenTemplate(job), language: { code: "en", policy: "deterministic" },
      to_and_components: [{
        to: ["91" + job.phone],
        components: Object.fromEntries(fields.map((value,i)=>["body_"+(i+1),{type:"text",value}])),
      }],
    } },
  };
}

const review = (reason: string): Outcome => ({ result: "review", reason });

// A provider acceptance is neither a delivery receipt nor a Hello ticket.
// Database leases ensure that a second run can only look up, never resend.
export async function processJob(job: Job, key: string, permitted: () => Promise<boolean>,
  http: typeof fetch = fetch, matchesInbound: () => boolean = () => false,
  inspect?: () => Promise<Ticket | null>,
  assignOne?: (id:number,agent:number) => Promise<unknown>): Promise<Outcome> {
  if (!key || !/^[6-9]\d{9}$/.test(job.phone) || !/^SK-[A-F0-9]{12}$/.test(job.reference)
    || !Object.hasOwn(agents, job.route) || !["lookup","send"].includes(job.action)) return review("invalid_job");
  const rm = agents[job.route];
  const request = async (path: string, method: string, data?: unknown) => {
    const host = path === "whatsapp/whatsapp-outbound-message/bulk/" ? "https://api.msg91.com/api/v5/" : base;
    const response = await http(host + path, {
      method, redirect: "error", signal: AbortSignal.timeout(5500),
      headers: { authkey: key, "Content-Type": "application/json", Accept: "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    if (!response.ok) throw Error(response.status === 401 || response.status === 403 ? "permission" : "provider");
    return await response.json() as unknown;
  };
  async function lookup() {
    if (inspect) return await inspect();
    const query = new URLSearchParams({
      type: "open", cc_inboxes: String(contactCenter), queue: "91"+job.phone, page_size: "5",
    });
    return selectTicket(await request("hello/tickets/tickets?" + query, "GET"), job);
  }
  let phase = "lookup";
  try {
    const ticket = await lookup();
    if (ticket?.stop) return { result: "suppressed", reason: "stop_received" };
    const reusable = inspect && ticket?.owner === rm.id && !ticket.hasReference && job.action === "send";
    if (ticket?.owner && !reusable) {
      if (inspect && job.action === "lookup" && ticket.owner === rm.id && !ticket.hasReference) {
        return {result:"waiting",reason:"await_receipt",channel:ticket.id};
      }
      if (ticket.owner === rm.id && (ticket.hasReference || matchesInbound())) {
        return { result: "assigned", channel: ticket.id, agent: ticket.owner, reason: job.action === "send" ? "inbound_verified" : "owner_verified" };
      }
      return { result: "existing", channel: ticket.id, agent: ticket.owner,
        reason: ticket.owner === rm.id ? "active_chat" : "keep_owner" };
    }
    if (job.action === "send" && (!ticket || reusable)) {
      if (ticket) {
        const live=await lookup();
        if (!live || live.stop || live.id!==ticket.id || live.owner!==rm.id || live.hasReference)
          return review("thread_changed");
      }
      if (!await permitted()) return review("no_permission");
      if (matchesInbound()) return review("inbound_pending");
      phase = "send";
      const ack = await request("whatsapp/whatsapp-outbound-message/bulk/", "POST", acknowledgement(job));
      if (!object(ack) || ack.status !== "success" || ack.success === false || ack.hasError === true || ack.errors != null ||
          typeof ack.request_id !== "string" || !/^[A-Za-z0-9_.:-]{6,64}$/.test(ack.request_id)) {
        return review("send_unconfirmed");
      }
      return { result: "accepted", provider: ack.request_id, reason: "await_ticket", ...(ticket && {channel:ticket.id}) };
    }
    if (!ticket) return { result: "waiting", reason: "await_ticket" };
    if (!ticket.hasReference && !matchesInbound()) {
      return job.action === "send"
        ? { result: "existing", channel: ticket.id, reason: "active_chat" }
        : { result: "waiting", channel: ticket.id, reason: "await_reference" };
    }

    // Don't take over an existing conversation. Pin the exact channel and recheck
    // before PUT. Include no saved-filter id, bulk target or alternate inbox.
    const check = await lookup();
    if (check?.stop) return { result:"suppressed", reason:"stop_received" };
    if (!check || check.id !== ticket.id || (!check.hasReference && !matchesInbound()) || check.owner !== null) {
      return review("thread_changed");
    }
    if (!await permitted()) return review("no_permission");
    phase = "assign";
    const saved = assignOne ? await assignOne(ticket.id,rm.id) : await request("hello/ticket-assign", "PUT", {
      channel: ticket.id, type: "chat", assignee_id: rm.id, assignee_type: "agent",
    });
    if (!object(saved) || saved.success === false || saved.status === "Failure" || /permission|denied|failed|invalid/i.test(String(saved.message))) return review("assignment_rejected");
    const verified = await lookup();
    return verified?.id === ticket.id && verified.owner === rm.id
      ? { result: "assigned", agent: rm.id, channel: ticket.id,
        reason: job.action === "send" ? "inbound_verified" : "owner_verified" }
      : review("owner_unconfirmed");
  } catch (error) {
    // Never echo raw provider bodies. Never automatically replay any uncertain write.
    const key = error instanceof Error ? error.message : "";
    if (["ambiguous_match","thread_changed","permission","protected_owner","lookup_invalid"].includes(key)) return review(key);
    if (phase === "lookup" && job.action === "lookup") return { result: "waiting", reason: "retry_lookup" };
    return review(phase + "_unconfirmed");
  }
}
