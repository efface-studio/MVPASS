import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";

export function Section({title,status,children}:{title:string;status?:string;children:ReactNode}){
  return <details className="policy-section">
    <summary><span>{title}</span><small>{status}</small><ChevronDown size={17} aria-hidden/></summary>
    <div className="policy-editor">{children}</div>
  </details>;
}

type NumericProps={label:string;value?:number;change:(next:number)=>void;max?:number;min?:number};
export function Numeric({label,value=0,change,max=100000,min=0}:NumericProps){
  return <label>{label}<input type="number" inputMode="numeric" min={min} max={max} step={1} required
    defaultValue={value} onChange={e=>change(Number(e.target.value))}/></label>;
}

export function Toggle({children,value,change,disabled=false}:{
  children:ReactNode;value?:boolean;change:(next:boolean)=>void;disabled?:boolean;
}){
  return <label className="check"><input type="checkbox" checked={!!value} disabled={disabled}
    onChange={e=>change(e.target.checked)}/>{children}</label>;
}

export function include<T>(list:T[],item:T,add:boolean) {
  return add?[...list,item]:list.filter(v=>v!==item);
}
