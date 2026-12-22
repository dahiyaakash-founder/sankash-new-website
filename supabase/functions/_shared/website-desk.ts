import {agents, chosenTemplate, copyFor, object, type Job} from "./website-hello.ts";

export type DeskTask = Job & { agent:number; opted:boolean; pilot:boolean; lead:unknown; provider:string; acceptedAt:number; staffTicket:number };
export type Rpc = (name:string, args:Record<string,unknown>)=>Promise<unknown>;
export type Step = (step:string,info?:Record<string,unknown>)=>Promise<boolean>;
type Env = (k:string)=>string;
export type DeskContext = {
  task:DeskTask; step:Step; key:string; env:Env; rendered:string; suppress:()=>Promise<void>;
};
const digest = async (value:string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
  new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,"0")).join("");

// Distinct Edge endpoints. The fixed handler, not the requester, selects the
// kind of work. Both reject a wrong nonce, stale activation or mismatched pin.
export async function runWake(req:Request, kind:"card"|"waiting", env:Env, rpc:Rpc,
  perform:(ctx:DeskContext)=>Promise<boolean>):Promise<Response> {
  const out=(status:number)=>new Response(null,{status,headers:{"Cache-Control":"no-store"}});
  if (req.method!=="POST") return out(405);
  const nonce=req.headers.get("x-desk-wake")??"";
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(nonce) ||
      req.headers.has("x-website-dispatch") || new URL(req.url).search) return out(403);
  const scope=env("WEBSITE_DESK_MODE"), key=env("MSG91_AUTHKEY");
  const pilot=scope==="pilot", pin=env("WEBSITE_HELLO_PILOT_HASH");
  if (!key || (scope!=="live" && !pilot) || env("WEBSITE_HELLO_MODE")!==scope ||
      env("WEBSITE_INBOX_MODE")!=="off" || env("WEBSITE_HELLO_PILOT_CHAT") ||
      (pilot ? !/^[0-9a-f]{64}$/.test(pin) : Boolean(pin))) return out(503);
  let step:Step|undefined;
  try {
    const task=await rpc("take_website_desk",{_nonce:nonce,_kind:kind,_scope:scope,_pin:pilot?pin:null}) as DeskTask|null;
    if (!task) return out(403);
    step=async(_step,_info={})=>(await rpc("website_desk_step",{_id:task.lead_id,_lease:task.lease,_step,_info}))===true;
    if (!object(task) || !task.lease || !task.lead_id || !Object.hasOwn(agents,task.route) ||
        task.agent!==agents[task.route].id || task.pilot!==pilot || typeof task.opted!=="boolean" ||
        (pilot && (task.route!=="nanci" || !task.opted || task.onboarding || await digest(task.phone)!==pin))) {
      await step("review",{reason:"binding_mismatch"}); return out(403);
    }
    const context={task,step,key,env,rendered:copyFor(task).text,
      suppress:async()=>{await rpc("suppress_website_hello",{_phone:task.phone});}};
    return out(await perform(context)?204:503);
  } catch {
    if (step) try { await step("review",{reason:"operation_uncertain"}); } catch { /* lease expires */ }
    return out(503);
  }
}

export function templateEnabled({env,task}:DeskContext) {
  const setting=task.route==="jaya"?"WEBSITE_HELLO_APPROVED_TEMPLATE":"WEBSITE_HELLO_APPROVED_GENERAL";
  return env(setting)===chosenTemplate(task) && task.opted && ["nanci","jaya"].includes(task.route);
}
