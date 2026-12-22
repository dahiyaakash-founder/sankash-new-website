// TEMPORARY, private, single-use internal test. Remove with the function.
// A locked transport for one synthetic Website Enquiries ticket. Every request
// must match an exact origin, path, method and body. Nothing is followed,
// repeated or logged. Only numeric statuses and counts are kept.
const widgetHost = "https://api.phone91.com";
const ticketsUrl = "https://control.msg91.com/api/v5/hello/tickets/tickets/";
const assignUrl = "https://control.msg91.com/api/v5/hello/ticket-assign/";
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const positive = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0;

export type Stage = "widget_info" | "identity" | "identity_recheck" | "placeholder" | "ticket_read" | "assign" | "brief";
export type Tally = Record<Stage, { count: number; statuses: number[]; redirected: number; timed_out: number; network: number }>
  & { blocked: number };
export type Lock = {
  key: string; widget: string; reference: string; label: string; placeholder: string; brief: string;
  inbox: number; agent: number; deadline: number;
};

export function lockedTransport(lock: Lock, upstream: typeof fetch = fetch) {
  const stages: Stage[] = ["widget_info", "identity", "identity_recheck", "placeholder", "ticket_read", "assign", "brief"];
  const tally = { blocked: 0 } as Tally;
  for (const s of stages) tally[s] = { count: 0, statuses: [], redirected: 0, timed_out: 0, network: 0 };
  const limit: Record<Stage, number> = { widget_info: 1, identity: 1, identity_recheck: 1, placeholder: 1,
    ticket_read: 10, assign: 1, brief: 1 };
  const queue = lock.reference.replace("-", "");
  let unique = "", uuid = "", presence = "", channel = 0, assigned = false, owned = false;
  const refuse = (): never => { tally.blocked++; throw Error("blocked"); };

  const http = async (input: unknown, init?: RequestInit): Promise<Response> => {
    if (typeof input !== "string" || !init || Date.now() >= lock.deadline) return refuse();
    const method = init.method, redirect = init.redirect, body = init.body;
    const h = init.headers;
    if ((redirect !== "error" && redirect !== "manual") || !(init.signal instanceof AbortSignal) ||
        !isObject(h) || (body !== undefined && typeof body !== "string")) return refuse();
    const names = Object.keys(h).map(k => k.toLowerCase()).sort().join(",");
    let url: URL;
    try { url = new URL(input); } catch { return refuse(); }
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash || url.href !== input) return refuse();
    const control = names === "accept,authkey,content-type" && h.authkey === lock.key;
    const asWidget = (client: string) => names === "accept,authorization,content-type" &&
      h.Authorization === (client ? lock.widget + ":" + client : lock.widget);
    let stage: Stage | undefined;

    if (input === widgetHost + "/widget-info/" && method === "GET" && body === undefined && asWidget("")) {
      stage = "widget_info";
    } else if (input === widgetHost + "/v2/pubnub-channels/list/" && method === "POST" && typeof body === "string") {
      if (!unique && asWidget("")) {
        let sent: unknown;
        try { sent = JSON.parse(body); } catch { return refuse(); }
        if (!isObject(sent) || Object.keys(sent).join(",") !== "name,unique_id" || sent.name !== lock.label ||
            typeof sent.unique_id !== "string" ||
            !/^sanweb-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(sent.unique_id)) return refuse();
        unique = sent.unique_id; stage = "identity";
      } else if (uuid && channel && owned && body === "{}" && asWidget(uuid)) stage = "identity_recheck";
    } else if (input === widgetHost + "/v2/send/" && method === "POST" && typeof body === "string" && uuid && asWidget(uuid)) {
      const first = JSON.stringify({
        type: "widget", message_type: "text", widget_msg_id: lock.reference,
        chat_id: null, session_id: null, user_data: {}, sessionVariables: {},
        channelDetail: {
          uuid, unique_id: unique, presence_channel: presence,
          customer_name: lock.label, customer_number: null, customer_mail: null, team_id: null,
          new: true, chatInputSubmitted: false, call_enabled: null, country: null, country_iso2: null,
          pseudo_name: null, is_blocked: null,
        },
        content: { text: lock.placeholder, attachment: [] },
      });
      const second = JSON.stringify({ type: "widget", message_type: "text", chat_id: channel,
        widget_msg_id: lock.reference + "-staff", content: { text: lock.brief, attachment: [] } });
      if (!channel && presence && body === first) stage = "placeholder";
      else if (channel && owned && tally.identity_recheck.count === 1 && body === second) stage = "brief";
    } else if (method === "GET" && body === undefined && control && url.origin + url.pathname === ticketsUrl) {
      const q = [...url.searchParams.entries()].map(([k, v]) => k + "=" + v).sort().join("&");
      if (q === "cc_inboxes=" + lock.inbox + "&page_size=5&queue=" + queue + "&type=open") stage = "ticket_read";
    } else if (input === assignUrl && method === "PUT" && control && channel && !assigned && redirect === "manual" &&
        body === JSON.stringify({ channel, type: "chat", assignee_type: "agent", assignee_id: lock.agent })) {
      stage = "assign";
    }
    if (!stage || tally[stage].count >= limit[stage]) return refuse();
    const t = tally[stage];
    t.count++; // counted before sending: a write is never offered twice
    let res: Response;
    try {
      res = await upstream(input, { method, headers: h as HeadersInit, body, signal: init.signal, redirect: "manual" });
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      if (name === "TimeoutError" || name === "AbortError") t.timed_out++; else t.network++;
      throw e;
    }
    t.statuses.push(Number.isInteger(res.status) ? res.status : 0);
    if (res.type === "opaqueredirect" || res.status === 0 || (res.status >= 300 && res.status < 400)) {
      t.redirected++;
      if (redirect === "manual") return res; // the assignment step classifies this itself
      try { await res.body?.cancel(); } catch { /* nothing to release */ }
      throw new TypeError("redirect");
    }
    if (stage === "assign") { assigned = res.status === 200; return res; }
    if (stage === "ticket_read" && res.ok && channel) {
      // The second step opens only after a read shows this one ticket with the intended owner.
      let seen: unknown = null;
      try { seen = await res.clone().json(); } catch { /* the caller rejects it too */ }
      const rows = isObject(seen) ? seen.chat_channels : null;
      const row = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
      owned = isObject(row) && row.id === channel && row.assignee_id === lock.agent && row.assignee_type === "agent";
    }
    if ((stage === "identity" || stage === "placeholder") && res.ok) {
      let seen: unknown = null;
      try { seen = await res.clone().json(); } catch { /* the caller rejects it too */ }
      if (stage === "identity" && isObject(seen) && typeof seen.uuid === "string" && /^[a-f\d]{24}$/i.test(seen.uuid) &&
          typeof seen.presence_channel === "string" && /^[A-Za-z0-9._:-]{4,200}$/.test(seen.presence_channel)) {
        uuid = seen.uuid; presence = seen.presence_channel;
      }
      if (stage === "placeholder" && isObject(seen) && seen.success === true && isObject(seen.data)) {
        const { id, chat_id } = seen.data;
        const one = chat_id ?? id;
        if (!(id != null && chat_id != null && id !== chat_id) && positive(one)) channel = one;
      }
    }
    return res;
  };
  return { http: http as typeof fetch, tally };
}
