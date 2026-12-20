import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Check, Plane, Trash2 } from "lucide-react";
import { formatINR } from "@/lib/emi-calculator";
import "./controls.css";

export function magnetic(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const node = event.currentTarget;
  const bounds = node.getBoundingClientRect();
  const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
  node.style.setProperty("--pull", (x / bounds.width - .5) * 9 + "px");
  node.style.setProperty("--rise", (y / bounds.height - .5) * 7 + "px");
  node.style.setProperty("--lit", x + "px " + y + "px");
}

export function Glide<T extends string | number>({ options, current, label, select }:{
  options: ReadonlyArray<readonly [T, string]>; current: T; label: string; select: (val:T) => void;
}) {
  const i = options.findIndex(([v]) => v === current);
  return <div role="group" aria-label={label} className="sk-glide" style={{
    "--count": options.length, "--at": i,
  } as CSSProperties}>
    <i aria-hidden="true" />
    {options.map(([v, title]) => <button key={v} type="button" aria-pressed={v === current}
      aria-label={typeof v === "number" ? v + " months" : title}
      onClick={() => select(v)}>{title}</button>)}
  </div>;
}

export function Squash({ label, active, change }: { label:string; active:boolean; change:(v:boolean)=>void }) {
  return <button type="button" role="switch" aria-checked={active} className="sk-toggle" onClick={() => change(!active)}>
    <i aria-hidden="true"><b/></i>{label}
  </button>;
}

export function Money({amount}:{amount:number}) {
  const value = formatINR(amount);
  return <span className="sk-money"><span className="sr-only">{value}</span>
    <span aria-hidden="true">{Array.from(value, (c, i) => <span key={value.length-i}><b key={c}>{c}</b></span>)}</span>
  </span>;
}

export function Range({ value, min, max, step, onChange, label }: {
  value:number; min:number; max:number; step:number; onChange:(v:number)=>void; label:string;
}) {
  const last = useRef<[number,number]>();
  const [tilt, setTilt] = useState(0);
  const [dragging, setDragging] = useState(false);
  const x = Math.max(0, Math.min(1,(value - min) / (max - min)));
  function release() { setTilt(0); last.current = undefined; setDragging(false); }
  return <div className="sk-range" style={{ "--progress": (100*x)+"%", "--offset": (14-28*x)+"px", "--tilt": tilt+"deg" } as CSSProperties}>
    <div aria-hidden="true" className="sk-rail"><div/><span><Plane size={16}/></span></div>
    {dragging && <output aria-hidden="true">{formatINR(value)}</output>}
    <input type="range" aria-label={label} aria-valuetext={formatINR(value)} min={min} max={max}
      step={step} value={Math.round((value-min)/step)*step+min}
      onChange={e=>onChange(e.currentTarget.valueAsNumber)}
      onPointerDown={e=>{setDragging(true);last.current=[e.clientX,e.timeStamp];}}
      onPointerMove={e=>{
        if(!last.current) return;
        const [pos,t] = last.current;
        setTilt(Math.max(-14,Math.min(14, (e.clientX-pos)*12/Math.max(8,e.timeStamp-t))));
        last.current = [e.clientX,e.timeStamp];
      }} onPointerUp={release} onLostPointerCapture={release} onPointerCancel={release} onBlur={release}/>
    <div aria-hidden="true" className="flex justify-between text-xs text-muted-foreground"><span>{formatINR(min)}</span><span>{formatINR(max)}</span></div>
  </div>;
}

export function JourneyProgress({label, done, total}:{label:string;done?:number;total?:number}) {
  const counted = done !== undefined && total !== undefined;
  return <div className="sk-progress" role="status">
    <p className="font-heading text-sm font-bold">{label}</p>
    <div className={counted ? "sk-track" : "sk-track sk-moving"} aria-hidden="true">
      <div style={counted ? {width: 100 * done / total + "%"} : undefined}><Plane size={18}/></div>
    </div>
    {counted && <small>{done} of {total} files ready</small>}
    <div className="sk-skeleton" aria-hidden="true"><i/><i/><i/></div>
  </div>;
}

// A quick press reveals an explicit keyboard/switch-accessible confirmation.
// Pointer capture and cancellation ensure going off the control never deletes.
export function HoldReset({ onReset, children }: {onReset:()=>void;children:ReactNode}) {
  const [holding, setHolding] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const start = useRef<number>();
  const confirmId = useId();
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(()=>{ if(confirm) yes.current?.focus(); }, [confirm]);
  function cancel() { start.current=undefined; setHolding(false); }
  if (confirm) return <div role="group" aria-labelledby={confirmId} className="flex items-center gap-3 text-xs flex-wrap">
    <span id={confirmId}>Clear this draft?</span>
    <button ref={yes} type="button" className="font-bold text-destructive py-2" onClick={()=>{setConfirm(false);onReset();}}>Clear</button>
    <button type="button" className="underline py-2" onClick={()=>setConfirm(false)}>Keep</button>
  </div>;
  return <button type="button" className="sk-hold" data-hold={holding} title="Hold and release to clear, or tap to confirm"
    onPointerDown={e=>{if(e.button===0){start.current=performance.now();setHolding(true);}}}
    onPointerLeave={cancel} onPointerCancel={cancel} onBlur={cancel}
    onClick={e=>{const held = e.detail>0 && start.current!==undefined && performance.now()-start.current>=1100;
      cancel(); if(held) onReset(); else setConfirm(true);}}>
    <Trash2 size={13}/>{holding?"Release when full":children}
  </button>;
}

export function Choice({selected, onSelect, children}:{selected:boolean;onSelect:()=>void;children:ReactNode}){
  return <button className="sk-choice" type="button" aria-pressed={selected} onClick={onSelect}>
    {selected && <Check size={13} aria-hidden="true"/>}{children}
  </button>;
}
