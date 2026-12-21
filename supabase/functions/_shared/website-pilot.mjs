/**
 * A one-recipient rehearsal on a verified ticket. An expired ticket needs
 * a template compose. Never reopen it manually or send a second message.
 * @param {object} p
 * @param {any} p.plan
 * @param {number} p.operator
 * @param {number} p.pin
 * @param {boolean} [p.closed]
 * @param {string} p.mobile
 * @param {() => Promise<boolean>} p.permitted
 * @param {(path:string, data:any, method:string) => Promise<any>} p.request
 * @param {(ms:number)=>Promise<void>} [p.delay]
 */
export async function dispatchPinnedPilot({plan,operator,pin,mobile,permitted,request,closed=false,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
  const {send,note,owner,ref,rendered}=plan;
  const team=[630633,630635];
  const digits=v=>String(v).replace(/^\+/,"");
  const norm=v=>String(v??"").replace(/<[^>]*>/g," ").replace(/&nbsp;|\*/g," ").replace(/\s+/g," ").trim();
  const review=reason=>({result:"review",reason});
  const pause=()=>({result:"suppressed",reason:"stop_received"});
  if (!Number.isSafeInteger(pin) || pin<1 || !Number.isSafeInteger(operator) || operator<1 || team.includes(operator) ||
    !team.includes(owner) || !/^SK-[0-9A-F]{12}$/.test(ref) || !/^[6-9]\d{9}$/.test(mobile) ||
    send?.type!=="whatsapp" || send.message_type!=="template" || send.chat_id!==pin ||
    send.integrated_number!=="919289306006" || norm(send.content?.[0]?.text)!==norm(rendered) ||
    !rendered || /SK-|WEBSITE LEAD|INTERNAL TEST/.test(rendered) || rendered.includes(mobile) ||
    send.payload?.template?.name!==(owner===630635?"sk_website_tnpl_v2":"sk_website_enquiry_v2") ||
    send.payload?.to!=="91"+mobile || send.payload.recipient_type!=="individual" || send.payload.template.to_and_components!=null ||
    note?.chat_id!==pin || note.type!=="note" || !note.content?.text.includes(ref) ||
    !note.content.text.includes("INTERNAL TEST") || !note.content.text.includes(mobile)) return review("invalid_job");
  let channel, stage="preflight";
  let target=pin;
  const path=()=>"/v3/pubnub-channels/"+target;
  const check=async(initial=false)=>{
    const t=await request(path(),{},"GET");
    const assignee=Number(t?.assignee_id);
    const unowned=closed && !initial && t?.assignee_id==null && t?.assignee_type==null;
    if (t?.id!==target || t.origin!=="whatsapp" || t.state!==(closed && initial?"close":"open") || t.is_blocked!==false ||
        t.is_deleted!==false || t.draft_exist || t.channel!==channel || t.inbox_ids?.length!==1 ||
        t.inbox_ids[0].inbox_id!==8102 || t.inbox_ids[0].origin!=="whatsapp" ||
        digits(t.whatsapp_number)!==send.integrated_number || ![mobile,"91"+mobile].includes(digits(t.customer_number)) ||
        (!unowned && (t.assignee_type!=="agent" || ![...team,operator].includes(assignee)))) throw Error("thread_changed");
    const h=await request("/v3/get-history/",{channel,origin:"whatsapp",start_from:1,page_size:30},"POST");
    const rows=h?.data?.data;
    if (h?.success!==true || typeof h.data?.window_expired!=="boolean" || (!closed && h.data.window_expired) || (closed && initial && !h.data.window_expired) || !Array.isArray(rows) || !rows.length ||
       !rows.every(r=>r.channel===channel && r.id && r.message)) throw Error("history_invalid");
    const stop=rows.some(({message:m})=>m.type==="whatsapp" && m.sender_id===null && !m.status && !m.is_echo_message &&
      /^(stop|unsubscribe|cancel|opt[\s-]?out|stop all|please stop|do not message me|stop messages)[.! ]*$/i.test(norm(m.content?.text)));
    return {assignee,rows,stop};
  };
  try {
    if (!await permitted()) return review("no_permission");
    const lookup=async type=>{
      const result=await request("/v3/pubnub-channels/",{type,queue:"91"+mobile,page_size:"5",start_from:"0"},"GET");
      if (!Array.isArray(result?.chat_channels) || result.total_chat_count!==result.chat_channels.length)
        throw Error("ambiguous_match");
      return result;
    };
    if (closed && ((await lookup("open")).total_chat_count || (await lookup("snooze")).total_chat_count))
      return review("ambiguous_match");
    const list=await lookup(closed?"close":"open");
    const first=list?.chat_channels?.[0];
    if (list?.total_chat_count!==1 || list.chat_channels.length!==1 || first?.id!==pin || !first.channel ||
        first.draft_exist) return review("ambiguous_match");
    channel=first.channel;
    const before=await check(true);
    if (closed && before.assignee!==owner) return review('protected_owner');
    if (before.stop) return pause();
    if (before.rows.some(r=>r.message.type==="note" && norm(r.message.content?.text).includes(ref)))
      return review("already_handled");
    const seen=new Set(before.rows.map(r=>r.id));
    if (!await permitted()) return review("no_permission");
    stage="send_unconfirmed";
    const outgoing={...send};
    if (closed) {
      // Hello routes a compose using the outer recipient. Use only the validated
      // template destination, never a separate value supplied by the caller.
      delete outgoing.chat_id;
      outgoing.to=send.payload.to;
    }
    const sentAt=Date.now();
    const sent=await request("/v2/send/",outgoing,"POST");
    if (!sent?.success) return review(stage);
    if (closed) {
      // A compose may reuse a previous channel or create a new open ticket.
      // Match its new delivery, phone, sender and ticket before attaching any private data.
      let open=await lookup("open");
      for(let i=0;i<3 && open.total_chat_count===0;i++) {
        await delay(1100);open=await lookup("open");
      }
      const linked=open.chat_channels[0];
      if(open.total_chat_count!==1 || !Number.isSafeInteger(linked?.id) || linked.id<1 ||
         linked.draft_exist || !linked.channel || (linked.id===pin && linked.channel!==channel))
        return review("thread_changed");
      target=linked.id;channel=linked.channel;
    }
    if(sent.data?.chat_id!=null && Number(sent.data.chat_id)!==target) return review("thread_changed");
    const inspect=async()=>{
      const state=await check();
      const fresh=state.rows.filter(r=>!seen.has(r.id) && !r.message.is_deleted &&
        (!closed || Number(r.timetoken)>=sentAt-10000));
      const out=fresh.filter(({message:m})=>m.type==="whatsapp" && m.message_type!=="activity" && (m.sender_id!=null || m.status));
      if (out.length>1 || (out.length && ((out[0].message.sender_id!==operator && !(out[0].message.sender_id==null && out[0].message.is_auto_response===true)) ||
        (out[0].message.message_type!=="template" && out[0].message.message_type!=="text")))) throw Error("thread_changed");
      const m=out[0]?.message;
      const body=m?.message_type==="template" && Array.isArray(m.content)
        ? m.content.find(c=>c.type==="BODY")?.text : m?.content?.text;
      if (m && (norm(body)!==norm(rendered) || m.status==="failed")) throw Error("delivery_failed");
      const delivered=m && ["delivered","read"].includes(m.status);
      const button=m?.message_type==="template" && Array.isArray(m.content) &&
        m.content.some(c=>c.type==="BUTTONS" && c.buttons?.some(b=>b.type==="QUICK_REPLY" && b.text==="Hi"));
      const notes=fresh.filter(({message:n})=>n.type==="note" && norm(n.content?.text).includes(ref));
      if (notes.length>1) throw Error("duplicate_note");
      const saved=notes.length===1 && norm(notes[0].message.content.text)===norm(note.content.text);
      return {...state,delivered,button,saved,provider:out[0]?.id,status:m?.status};
    };
    let proof=await inspect();
    for (let i=0;i<6 && !proof.stop && !proof.delivered;i++) {
      await delay(1800); proof=await inspect();
    }
    if (proof.stop) return pause();
    if (!proof.delivered || !proof.provider || ![before.assignee,operator,owner,...(closed?[0]:[])].includes(proof.assignee))
      return review("delivery_unconfirmed");
    const provider=proof.provider;
    stage="note_unconfirmed";
    if (!await permitted()) return review("no_permission");
    const saved=await request("/v2/send/",{...note,chat_id:target},"POST");
    if (!saved?.success) return review(stage);
    proof=await inspect();
    for(let i=0;i<2 && !proof.stop && !proof.saved;i++) {
      await delay(900);proof=await inspect();
    }
    if(proof.stop) return pause();
    if(!proof.saved || !proof.delivered || proof.provider!==provider) return review(stage);
    stage="owner_unconfirmed";
    if (proof.assignee!==owner) {
      if (![before.assignee,operator,...(closed?[0]:[])].includes(proof.assignee) || !await permitted()) return review("thread_changed");
      const assigned=await request(path(),{assignee_type:"agent",assignee_id:owner},"PUT");
      if (assigned?.success===false || assigned?.status==="Failure") return review(stage);
    }
    await delay(1300);
    proof=await inspect();
    if(proof.stop) return pause();
    if(proof.assignee!==owner || proof.provider!==provider || !proof.delivered || !proof.saved) return review(stage);
    return {result:"assigned",agent:owner,provider,channel:target,delivery:proof.status,button:proof.button===true,
      reason:proof.button?"pilot_verified":"pilot_no_button"};
  } catch {
    return review(stage);
  }
}
