import { agents, base, positive } from "./website-hello.ts";
import { assignTicket, ownerReadBack } from "./website-assign.ts";
import { listed, readReport, readTicket, reportUrl, type HandoffInput, type Receipt, type DeskProof } from "./website-handoff.ts";

export type ReplyTask = HandoffInput & { route: keyof typeof agents; staffTicket: number };
export type ReplyControls = {
  permitted: () => Promise<boolean>;
  delivered: (receipt: Receipt) => Promise<boolean>;
  suppress: () => Promise<void>;
  reserve: (channel:number, proof:DeskProof, at:number) => Promise<boolean>;
};
export type ReplyResult = { state:"waiting"|"review"|"assigned"|"existing"; reason:string; ticket?:number; proof?:DeskProof; at?:number };

// One finite observation per database wake. No timer, template, note, chat
// creation or fallback send. A restart after an ambiguous PUT can never repeat it.
export async function observeReply(task: ReplyTask, key:string, db:ReplyControls,
  http:typeof fetch=fetch, now:()=>number=Date.now):Promise<ReplyResult> {
  const review = (reason:string):ReplyResult => ({state:"review",reason});
  const waiting = (reason:string):ReplyResult => ({state:"waiting",reason});
  if (!key || !positive(task.staffTicket) || !Object.hasOwn(agents,task.route) ||
      !/^[6-9]\d{9}$/.test(task.phone) || !Number.isFinite(task.acceptedAt) ||
      now()<task.acceptedAt-5000 || now()-task.acceptedAt>=86400000 || !task.rendered) return review("bad_task");
  const target=agents[task.route].id;
  const headers={authkey:key,Accept:"application/json","Content-Type":"application/json"};
  const get=async(url:string)=>{
    const r=await http(url,{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(5000)});
    if (!r.ok) throw Error("read_failed");
    return await r.json();
  };
  const tickets=(type:string)=>get(base+"hello/tickets/tickets/?"+new URLSearchParams({
    type,cc_inboxes:"65514",queue:"91"+task.phone,page_size:"2",start_from:"0"}));
  let reserved=false, reservedReplyAt:number|undefined, stage="check";
  try {
    if (!await db.permitted()) return review("withdrawn");
    const receipt=readReport(await get(reportUrl(task.provider,task.acceptedAt)),task,now());
    if (receipt.state==="pending") return waiting("await_delivery");
    if (!await db.delivered(receipt)) return review("receipt_changed");
    const read=async()=>{
      const t=readTicket(await tickets("open"),task,receipt,now(),true,reserved,reservedReplyAt);
      if (t?.stop) {
        await db.suppress();
        throw Error("stop_received");
      }
      return t;
    };
    const ticket=await read();
    if (!ticket || ticket.why==="await_reply") return waiting("await_reply");
    const {id,owner,at,proof}=ticket;
    if (id===task.staffTicket || !proof || !at) return review("unverified_reply");
    for (const type of ["snooze","close"]) if (listed(await tickets(type)).length) return review("multiple_threads");
    if (owner!==null && owner!==target) return review("protected_owner");
    if (!await db.permitted()) return review("withdrawn");
    const again=await read();
    if (again?.id!==id || again.owner!==owner || again.proof!==proof || again.at!==at)
      return review("thread_changed");
    if (owner===target) return {state:"existing",reason:"already_owned",ticket:id,proof,at};
    if (!await db.reserve(id,proof,at)) return review("write_not_reserved");
    reservedReplyAt=at;
    reserved=true;
    const failed=await assignTicket(id,target,key,http);
    if (failed) return review(failed);
    stage="readback";
    // Later Hello system activity may replace the last message. The ticket, the
    // owner and any customer proof still shown must be exactly the ones reserved.
    const back=await ownerReadBack(read,id,target,seen=>seen.assignmentActivity === true || (seen.proof===proof && seen.at===at));
    if (back) return review(back);
    return {state:"assigned",reason:"owner_verified",ticket:id,proof,at};
  } catch(e) {
    const reason=e instanceof Error ? e.message : "";
    if (reason==="stop_received" || reason==="delivery_failed") return review(reason);
    if (reserved) return review(stage!=="readback" ? "assignment_uncertain"
      : reason==="protected_owner" ? "assign_readback_conflict" : "assign_readback_failed");
    if (reason==="read_failed" || e instanceof TypeError || (e instanceof Error && e.name==="TimeoutError"))
      return waiting("read_pending");
    return review("ambiguous_evidence");
  }
}
