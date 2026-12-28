"use client";

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

interface LayerProps {
  trigger: HTMLButtonElement;
  label: string;
  id: string;
  role: "dialog" | "listbox";
  close: () => void;
  children: ReactNode;
}

export function Layer({trigger, label, id, role, close, children}: LayerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const dismiss = useRef(close);
  useLayoutEffect(() => { dismiss.current = close; });
  useLayoutEffect(() => {
    const layer = ref.current;
    if (!layer) return;
    // Native top layer prevents clipping in scrollable tables and modal dialogs.
    layer.showPopover?.();
    const reposition = () => {
      const r = trigger.getBoundingClientRect();
      const screen = window.visualViewport;
      const width = screen?.width ?? window.innerWidth;
      const height = screen?.height ?? window.innerHeight;
      const left = screen?.offsetLeft ?? 0, top = screen?.offsetTop ?? 0;
      const edge = 12, gap = 7;
      const below = top + height - r.bottom - edge - gap;
      const above = r.top - top - edge - gap;
      const desired = role === "dialog" ? 328 : Math.max(190,r.width);
      layer.style.width = Math.min(width-2*edge, desired) + "px";
      const full = layer.scrollHeight+2;
      const up = below < full && above > below;
      layer.style.maxHeight = Math.min(role === "dialog" ? 560 : 300,height-24,Math.max(220,up ? above : below))+"px";
      layer.style.left = Math.max(left+edge, Math.min(r.left, left+width-layer.offsetWidth-edge))+"px";
      const pos = up ? r.top-layer.offsetHeight-gap : r.bottom+gap;
      layer.style.top = Math.max(top+edge, Math.min(pos,top+height-layer.offsetHeight-edge))+"px";
    };
    // On touch WebKit sends a compatibility mousedown after pointerup. Both
    // presses can focus the containing dialog before the option receives its click.
    let pressedInside = false;
    const outside = (e: Event) => {
      if (!(e.target instanceof Node)) return;
      const inside = layer.contains(e.target) || trigger.contains(e.target);
      if (e.type === "pointerdown" || e.type === "mousedown") pressedInside = inside;
      if (!inside && !pressedInside) dismiss.current();
    };
    const release = () => { pressedInside = false; };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismiss.current();
        trigger.focus({preventScroll:true});
      }
    };
    reposition();
    const observer = new ResizeObserver(reposition);
    observer.observe(layer);
    observer.observe(trigger);
    const initial = layer.querySelector<HTMLElement>("[data-focus]") ?? layer.querySelector<HTMLElement>("button:not(:disabled)");
    initial?.focus({preventScroll:true});
    if (role === "listbox") initial?.scrollIntoView({block:"nearest"});
    window.addEventListener("scroll",reposition,true);
    window.addEventListener("resize",reposition);
    window.visualViewport?.addEventListener("resize",reposition);
    document.addEventListener("pointerdown",outside,true);
    document.addEventListener("pointerup",release,true);
    document.addEventListener("mousedown",outside,true);
    document.addEventListener("mouseup",release,true);
    document.addEventListener("pointercancel",release,true);
    window.addEventListener("blur",release);
    document.addEventListener("focusin",outside,true);
    document.addEventListener("keydown",escape,true);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown",outside,true);
      document.removeEventListener("pointerup",release,true);
      document.removeEventListener("mousedown",outside,true);
      document.removeEventListener("mouseup",release,true);
      document.removeEventListener("pointercancel",release,true);
      window.removeEventListener("blur",release);
      document.removeEventListener("focusin",outside,true);
      document.removeEventListener("keydown",escape,true);
      window.removeEventListener("scroll",reposition,true);
      window.removeEventListener("resize",reposition);
      window.visualViewport?.removeEventListener("resize",reposition);
      if (layer.isConnected) layer.hidePopover?.();
    };
  }, [role,trigger]);
  return createPortal(<div ref={ref} popover="manual" className={"picker-layer "+role}
    role={role} id={id} aria-label={label}>{children}</div>,trigger.closest("dialog") ?? document.body);
}

type Choice = {value:string;label:string;disabled?:boolean;icon?:ReactNode;lang?:string};
type PickerProps = {
  options: Choice[];
  label:string;
  value?:string;
  defaultValue?:string;
  disabled?:boolean;
  triggerId?:string;
  name?:string;
  required?:boolean;
  errorId?:string;
  placeholder?:string;
  onChange?:(value:string)=>void;
  className?:string;
  prefix?:ReactNode;
};

export function Picker({name, disabled, triggerId, options, label, value, defaultValue, required, errorId, placeholder, onChange, className="", prefix}:PickerProps) {
  const id = useId();
  const [trigger, open] = useState<HTMLButtonElement|null>(null);
  const [picked, choose] = useState(defaultValue);
  const selected = value ?? picked ?? (placeholder ? "" : options.find(o=>!o.disabled)?.value ?? "");
  const item = options.find(o=>o.value === selected && !o.disabled);
  const buffer = useRef({at:0, term:""});
  function keys(event:KeyboardEvent<HTMLButtonElement>) {
    if(!trigger || disabled) return;
    const list = Array.from(document.getElementById(id)?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const index = list.indexOf(event.currentTarget);
    if (!list.length) return;
    const key = event.key;
    let next = -1;
    if (key === "ArrowUp") next = (index+list.length-1)%list.length;
    else if (key === "ArrowDown") next = (index+1)%list.length;
    else if (key === "Home") next = 0;
    else if (key === "End") next = list.length-1;
    else if (key === "Tab") { open(null); trigger.focus({preventScroll:true}); return; }
    else if (key.length === 1 && key !== " " && !event.metaKey && !event.ctrlKey) {
      const now=Date.now();
      const term=(now-buffer.current.at < 600 ? buffer.current.term : "")+key.toLocaleLowerCase();
      buffer.current={at:now,term};
      next=list.findIndex(x=>x.textContent?.toLocaleLowerCase().startsWith(term));
    }
    if(next >= 0){ event.preventDefault(); list[next]?.focus(); }
  }
  return <>
    {name && <input type="hidden" name={name} disabled={disabled} value={item?.value ?? ""}/>}
    <button type="button" id={triggerId} disabled={disabled} className={"pick-trigger "+className} aria-label={item?.icon || item?.lang ? label + " · " + item.label : label}
      aria-haspopup="listbox" aria-expanded={!!trigger} aria-controls={trigger ? id : undefined}
      aria-describedby={errorId} data-empty={required && !item?.value || undefined}
      onKeyDown={e=>{ if(["ArrowDown","ArrowUp"].includes(e.key)){e.preventDefault();open(e.currentTarget);} }}
      onClick={e=>open(trigger ? null : e.currentTarget)}>
      {prefix}<span className={item ? "" : "placeholder"}>{item?.label ?? placeholder ?? "선택"}</span>
      <ChevronDown size={16} aria-hidden="true"/>
    </button>
    {trigger && !disabled && <Layer id={id} label={label} trigger={trigger} role="listbox" close={()=>open(null)}>
      {options.map(o=><button key={o.value} type="button" role="option" lang={o.lang} aria-selected={o.value===selected}
        data-focus={o===item || undefined} disabled={o.disabled} onKeyDown={keys} onClick={()=>{
          open(null); trigger.focus({preventScroll:true}); choose(o.value); onChange?.(o.value);
        }}>{o.icon}<span>{o.label}</span>{o.value===selected && <Check size={16}/>}</button>)}
      {!options.length && <p className="muted">선택할 항목이 없습니다.</p>}
    </Layer>}
  </>;
}
