import { agents, copyFor, isStop, object, positive, processJob, sender, type Job, type Outcome, type Ticket } from "./website-hello.ts";
import { briefText, privateNote } from "./website-brief.ts";

type Receipt = {
  accepted_at?: string | null;
  provider_id?: string | null;
  delivery?: string | null;
  created_at: string;
  confirmedReply?: {kind:"button"|"reply";when:string} | null;
};
type Snapshot = Ticket & { note: boolean; replied: boolean };
const failure = (reason:string):Outcome => ({result:"review",reason});
const normalize = (s:unknown) => typeof s === "string" ? s.replace(/<br\s*\/?>/gi," ").replace(/\*/g,"").replace(/\s+/g," ").trim() : "";
const waId = (value:unknown) => typeof value === "string" ? value.replace(/^\+/,"") : String(value);

// A client reply can be a plain Hi. Prove the handoff with the delivered provider
// receipt, the exact rendered template and its send time on this one channel.
// Never rely on a bare Hi, latest message, contact display name or phone alone.
export function inspectHistory(job:Job, receipt:Receipt, channel:string, history:unknown) {
  if (!object(history) || history.success !== true || !object(history.data) ||
      !Array.isArray(history.data.data)) throw Error("lookup_invalid");
  let matches=0, note=false, stop=false, lastInbound=0, sent=0, submittedBy=0;
  const time = Date.parse(receipt.accepted_at ?? "");
  const created = Date.parse(receipt.created_at);
  if (!Number.isFinite(created)) throw Error("lookup_invalid");
  const expected=normalize(copyFor(job).text);
  const delivered = !!receipt.provider_id && ["delivered","read"].includes(receipt.delivery ?? "");
  const proof = receipt.confirmedReply;
  const replyTime = Date.parse(proof?.when ?? "");
  let quotedReplies = 0;
  for (const row of history.data.data) {
    if (!object(row) || row.channel !== channel || !object(row.message)) throw Error("thread_changed");
    const m=row.message;
    if (m.is_deleted) continue;
    const content=object(m.content) ? m.content : {};
    const text=typeof content.text === "string" ? content.text : "";
    // The reference is present only in a staff note. Do not count quoted messages.
    if (m.type === "note" && text.includes(job.reference) && text.includes("WEBSITE LEAD")) note=true;
    if (m.type !== "whatsapp") continue;
    const when=Number(row.timetoken);
    if (["text","button","quick_reply"].includes(String(m.message_type)) && m.sender_id === null && !m.is_echo_message && !m.status) {
      if (isStop(text)) stop=true;
      if (when >= created-5000) lastInbound=Math.max(lastInbound,when);
      // V5 outbound templates do not appear in Hello. This proof is returned
      // only by the leased RPC after matching the signed delivery and reply IDs.
      // Also require a unique customer event on this exact WhatsApp ticket.
      const sameKind = proof?.kind==="button"
        ? ["button","quick_reply"].includes(String(m.message_type)) && text.trim()==="Hi"
        : proof?.kind==="reply" && m.message_type==="text" && !!text.trim();
      if (delivered && sameKind && history.data.window_expired===false &&
          Number.isFinite(time) && time >= created && replyTime >= time-5000 &&
          replyTime <= time+86400000 && when >= created-5000 &&
          Math.abs(when-replyTime) <= 15000) quotedReplies++;
    }
    if (delivered && m.message_type==="template" && Array.isArray(m.content) &&
        ["delivered","read"].includes(String(m.status)) && Math.abs(when-time) < 120000 &&
        when >= created-5000 && m.content.some(c=>object(c) && c.type==="BODY" && normalize(c.text)===expected)) {
      sent=when;
      submittedBy=positive(m.sender_id) ? m.sender_id : 0;
      matches++;
    }
  }
  if (matches>1 || quotedReplies>1) throw Error("ambiguous_match");
  if (matches===0 && quotedReplies===1)
    return {stop,note,submittedBy:0,hasReference:true,replied:true};
  return {stop,note,submittedBy,hasReference:matches===1,replied:sent>0 && lastInbound>sent && history.data.window_expired===false};
}

export async function runThread(job:Job, lead:unknown, receipt:Receipt, key:string, agentToken:string,
  pilot:boolean, permitted:()=>Promise<boolean>, http:typeof fetch=fetch, serviceAgentId?:number):Promise<Outcome> {
  if (!agentToken || agentToken===key || !object(lead) || !object(lead.metadata_json) ||
      !Object.hasOwn(agents,job.route) || !await permitted()) return failure("no_permission");
  const rm=agents[job.route];
  const firstName=typeof lead.full_name === "string" ? lead.full_name : undefined;
  const destination=typeof lead.metadata_json.enquiry_destination === "string" ? lead.metadata_json.enquiry_destination : undefined;
  const onboarding=lead.lead_source_type==="contact_form" && lead.insurance_flag!==true &&
    lead.metadata_json.website_intent==="agent_onboarding";
  job={...job,firstName,destination,onboarding};
  if (receipt.delivery==="failed") return failure("delivery_failed");
  const hello=async(path:string, body?:unknown, method=body ? "POST":"GET")=>{
    const res=await http("https://api.phone91.com"+path,{
      redirect:"error",method,signal:AbortSignal.timeout(4500),
      headers:{"hello-session":agentToken,"Content-Type":"application/json"},
      body:body ? JSON.stringify(body):undefined,
    });
    if(!res.ok) throw Error([401,403].includes(res.status) ? "permission":"provider");
    const data:unknown=await res.json();
    if (!object(data) || data.status==="Failure" || data.success===false) throw Error("lookup_invalid");
    return data;
  };
  let pin=job.channel_id;
  const inspect=async():Promise<Snapshot|null>=>{
    const query=new URLSearchParams({type:"open",cc_inboxes:"65514",queue:"91"+job.phone,page_size:"5",start_from:"0"});
    const list=await hello("/v3/pubnub-channels/?"+query);
    const rows=list.chat_channels;
    if (!Array.isArray(rows) || rows.length>1 || list.total_chat_count!==rows.length) throw Error("ambiguous_match");
    if (rows.length===0 && pin==null) return null;
    const row=rows[0];
    if (!object(row) || !positive(row.id) || (pin!=null && row.id!==pin) || row.draft_exist) throw Error("thread_changed");
    const t=await hello("/v3/pubnub-channels/"+row.id);
    if (t.id!==row.id || !positive(t.id) || t.state!=="open" || t.origin!=="whatsapp" ||
        t.is_deleted!==false || t.is_blocked!==false || t.channel!==row.channel || typeof t.channel!=="string" ||
        !t.channel || !Array.isArray(t.inbox_ids) || t.inbox_ids.length!==1 || t.inbox_ids[0]?.origin!=="whatsapp" ||
        t.inbox_ids[0]?.inbox_id!==8102 || waId(t.whatsapp_number)!==sender ||
        ![job.phone,"91"+job.phone].includes(waId(t.customer_number))) throw Error("thread_changed");
    const owner=t.assignee_id===null && t.assignee_type==null ? null : Number(t.assignee_id);
    if (owner!==null && (!positive(owner) || t.assignee_type!=="agent")) throw Error("protected_owner");
    pin=t.id;
    const history=await hello("/v3/get-history/",{channel:t.channel,origin:"whatsapp",start_from:1,page_size:30});
    const proof=inspectHistory(job,receipt,t.channel,history);
    // A template can move ownership back to its composer. Only release a
    // dedicated, explicitly configured service identity after receipt matching.
    // The same conditions must still hold on the read immediately before PUT.
    const serviceOwned=job.action==="lookup" && proof.hasReference && positive(serviceAgentId) &&
      !Object.values(agents).some(agent=>agent.id===serviceAgentId) &&
      owner===serviceAgentId && proof.submittedBy===serviceAgentId;
    return {id:t.id,owner:serviceOwned ? null : owner,...proof};
  };
  try {
    // Validate the private data against the leased record before any send.
    briefText(job,lead,pilot);
    const result=await processJob(job,key,permitted,http,()=>false,inspect,async(id,agent)=>{
      if (pin!==id || agent!==rm.id) throw Error("thread_changed");
      const saved=await hello("/v3/pubnub-channels/"+id,
        {assignee_type:"agent",assignee_id:agent},"PUT");
      return {success:saved.success===true};
    });
    if (result.result!=="assigned" || !result.channel || result.agent!==rm.id) return result;
    const chat=await inspect();
    if (chat?.stop) return {result:"suppressed",reason:"stop_received"};
    if (!chat || chat.id!==result.channel || chat.owner!==rm.id || !chat.hasReference || !await permitted())
      return failure("thread_changed");
    if (!chat.note) {
      const body=privateNote(job,chat.id,lead,pilot);
      if (receipt.confirmedReply && chat.replied && !pilot) {
        body.content.text += "\nWhatsApp acknowledgement delivered. Customer replied to the website message.\n" +
          "Acknowledgement sent to customer\n" + copyFor(job).text;
      }
      if (pilot) body.content.mentioned_agent_id=[];
      // No customer-send fallback. A lost POST or missing readback is reviewed manually.
      const saved=await hello("/v2/send/",body);
      if (saved.success!==true) return failure("note_unconfirmed");
      const checked=await inspect();
      if (checked?.stop) return {result:"suppressed",reason:"stop_received"};
      if (!checked?.note || checked.id!==chat.id || checked.owner!==rm.id) return failure("note_unconfirmed");
    }
    return result;
  } catch {
    return failure("note_unconfirmed");
  }
}
