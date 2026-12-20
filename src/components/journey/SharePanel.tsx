import { useState } from "react";
import { ArrowUpRight, Copy, Download, Link2, MessageCircle, Share2 } from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { trackEvent } from "@/lib/analytics";

// Canvas is local. Callers supply only the exact fields visible in the preview.
// Files, contact data and account identifiers never enter the URL or an export service.
export function saveCard(title:string, lines:string[], filename:string) {
  const canvas = document.createElement("canvas");
  canvas.width=1080;
  canvas.height=345+lines.length*80;
  const ctx=canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle="#004657";
  ctx.fillRect(0,0,1080,canvas.height);
  ctx.fillStyle="#fff450";
  ctx.font="bold 45px Arial, sans-serif";
  ctx.fillText("SanKash",62,89);
  ctx.textAlign="right";
  ctx.font="28px Arial, sans-serif";
  ctx.fillText("www.sankash.in",1018,86);
  ctx.textAlign="left";
  ctx.fillStyle="#fff";
  ctx.font="bold 54px Arial, sans-serif";
  ctx.fillText(title,62,201,950);
  ctx.setLineDash([10,8]);
  ctx.strokeStyle="#a5dedf";
  ctx.beginPath();
  ctx.moveTo(62,255); ctx.lineTo(1018,255); ctx.stroke();
  lines.forEach((line,i)=>{
    ctx.font=(i===0?"bold 43":"35")+"px Arial, sans-serif";
    ctx.fillStyle=i===0?"#fff450":"#fff";
    ctx.fillText(line,62,343+i*80,950);
  });
  const save=document.createElement("a");
  save.href=canvas.toDataURL("image/png");
  save.download=filename+".png";
  save.click();
}

type Props = {title:string; lines:string[]; url?:string; name:string; label:string};
export function SharePanel({title,lines,url,name,label}:Props) {
  const [status,setStatus]=useState("");
  const message=["SanKash · "+title,...lines,url].filter(Boolean).join("\n");
  function action(method:string) { trackEvent("journey_share_action",{source_type:name,method}); }
  async function copy(text:string,method:string) {
    try {
      await navigator.clipboard.writeText(text); setStatus("Copied"); action(method);
    } catch { setStatus("Select the preview text to copy it."); }
  }
  return <Popover onOpenChange={o=>{if(o){setStatus("");action("preview");}}}>
    <PopoverTrigger type="button" className="sk-press inline-flex items-center justify-center gap-2 min-h-11 bg-primary-deep text-white rounded-full px-4 text-sm font-semibold">
      <Share2 size={15}/>{label}
    </PopoverTrigger>
    <PopoverContent aria-label={label} sideOffset={7} className="sk-share w-[min(22rem,90vw)] max-h-[min(76vh,var(--radix-popover-content-available-height))] overflow-y-auto space-y-2 rounded-2xl">
      <h4 className="font-heading font-bold text-primary-deep">Preview before sharing</h4>
      <div className="rounded-xl bg-accent text-xs leading-relaxed p-3 whitespace-pre-line break-words select-text">{message}</div>
      <a className="flex gap-2 items-center px-2 py-3 font-semibold text-sm text-emerald-800" href={"https://wa.me/?text="+encodeURIComponent(message)}
        onClick={()=>action("whatsapp_open")} target="_blank" rel="noopener noreferrer"><MessageCircle size={16}/>Open in WhatsApp<ArrowUpRight size={13}/></a>
      <button type="button" className="flex gap-2 items-center p-2 text-sm" onClick={()=>copy(message,"copy_text")}><Copy size={15}/>Copy text</button>
      {url && <button type="button" className="flex gap-2 items-center p-2 text-sm" onClick={()=>copy(url,"copy_link")}><Link2 size={15}/>Copy link</button>}
      <button type="button" className="flex gap-2 items-center p-2 text-sm" onClick={()=>{
        try {saveCard(title,lines,"SanKash-"+name);action("download");setStatus("Image ready");}
        catch {setStatus("Image unavailable. You can still copy the text.");}
      }}><Download size={15}/>Save image</button>
      <div role="status" className="text-xs text-primary-deep">{status}</div>
    </PopoverContent>
  </Popover>;
}
