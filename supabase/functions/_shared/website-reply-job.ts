import {type DeskContext} from "./website-desk.ts";
import {observeReply} from "./website-replies.ts";

export async function routeReply(ctx:DeskContext, http:typeof fetch=fetch, now:()=>number=Date.now):Promise<boolean> {
  const {task,step,rendered,key,suppress}=ctx;
  const reply=await observeReply({...task,rendered},key,{
    permitted:()=>step("check"),
    delivered:receipt=>step("delivered",{kind:receipt.kind,meta:receipt.meta}),
    reserve:(ticket,proof,at)=>step("reserve_owner",{ticket,proof,at:new Date(at).toISOString()}),
    suppress,
  },http,now);
  return step(reply.state,{...reply,at:reply.at?new Date(reply.at).toISOString():null});
}
