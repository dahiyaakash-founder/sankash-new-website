import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { runWake } from "../_shared/website-desk.ts";
import { deliverLead } from "../_shared/website-intake.ts";

const env=(name:string)=>Deno.env.get(name)?.trim()??"";
Deno.serve(req=>runWake(req,"card",env,async(name,args)=>{
  const db=createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),
    {auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await db.rpc(name,args);
  if(error) throw Error("database");
  return data;
},deliverLead));
