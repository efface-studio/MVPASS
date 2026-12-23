"use client";

import {sessionTime} from "@/lib/session";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { localDate } from "@/lib/api";
import { Layer } from "./Picker";

const pad = (n: number) => String(n).padStart(2,"0");
const iso = (date: Date) => date.toISOString().slice(0,10);
const dateOf = (value:string) => new Date(value+"T00:00:00Z");
const readable = (day: string) => day.split("-").join(". ");
const week = ["일","월","화","수","목","금","토"];

function jump(value:string, months:number) {
  const d=dateOf(value), count=d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth()+months);
  const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
  d.setUTCDate(Math.min(last,count));
  return iso(d);
}

export function calendarKey(day:string,event:KeyboardEvent<HTMLButtonElement>){
  if(event.altKey||event.ctrlKey||event.metaKey)return;
  const date=dateOf(day);
  const actions:Record<string,number>={
    ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7,Home:-date.getUTCDay(),End:6-date.getUTCDay(),
  };
  const delta=actions[event.key];
  if(delta!==undefined){
    event.preventDefault();
    return iso(new Date(date.getTime()+delta*86400000));
  }
  if(event.key==="PageUp"||event.key==="PageDown"){
    event.preventDefault();
    return jump(day,(event.shiftKey?12:1)*(event.key==="PageUp"?-1:1));
  }
}

function TimePart({label,raw,limit,change}:{label:string;raw:string;limit:number;change:(value:string)=>void}){
  return <input type="text" inputMode="numeric" maxLength={2} autoComplete="off" aria-label={label} value={raw}
    onFocus={e=>e.currentTarget.select()} onBlur={()=>change(pad(Number(raw)))}
    onChange={e=>{const next=e.target.value;if(/^[0-9]{0,2}$/.test(next) && Number(next)<limit)change(next);}}
    onKeyDown={e=>{if(e.key==="ArrowDown"||e.key==="ArrowUp"){
      e.preventDefault();
      change(pad((Number(raw)+(e.key==="ArrowUp"?1:-1)+limit)%limit));
    }}}/>;
}

type Availability=(day:string)=>boolean;
interface FieldProps {
  name:string; label:string; defaultValue?:string; onChange?:(value:string)=>void; timed?:boolean; required?:boolean;
  value?:string; available?:Availability;
}

export function CalendarField({name,label,defaultValue="",value:controlled,available,onChange,timed=false,required=false}:FieldProps){
  const id = useId();
  const [internal, set] = useState(defaultValue);
  const value=controlled??internal;
  const display=value?readable(value.slice(0,10))+(timed?" "+value.slice(11):""):timed?"날짜와 시간 선택":label;
  const [trigger,open] = useState<HTMLButtonElement|null>(null);
  return <>
    <input type="hidden" name={name} value={value}/>
    <button type="button" className="pick-trigger calendar-trigger" aria-label={display===label?label:label+" · "+display}
      aria-haspopup="dialog" aria-expanded={!!trigger} aria-controls={trigger ? id : undefined}
      data-empty={required && !value || undefined} onClick={e=>open(trigger ? null : e.currentTarget)}>
      <CalendarDays size={17} aria-hidden="true"/>
      <span className={!value ? "placeholder" : ""}>{display}</span>
      <ChevronDown size={15} aria-hidden="true"/>
    </button>
    {trigger && <Layer id={id} label={label} trigger={trigger} role="dialog" close={()=>open(null)}>
      <Calendar initial={value} available={available} timed={timed} required={required} finish={result=>{
        if(result!==undefined){set(result);onChange?.(result);}
        open(null);
        trigger.focus({preventScroll:true});
      }}/>
    </Layer>}
  </>;
}

function Calendar({initial,timed,required,finish,available}:{
  available?:Availability;
  initial:string;timed:boolean;required:boolean;finish:(value?:string)=>void
}) {
  const [now] = useState(()=>localDate(sessionTime()/1000));
  const today=now.slice(0,10);
  const [day,setDay]=useState(initial.slice(0,10) || today);
  const [cursor,move]=useState(day);
  const [hour,hours]=useState(initial.slice(11,13) || now.slice(11,13));
  const [minute,minutes]=useState(initial.slice(14,16) || now.slice(14,16));
  const [view,show]=useState<"day"|"month"|"year">("day");
  const body=useRef<HTMLDivElement>(null);
  const date=dateOf(cursor),year=date.getUTCFullYear(),month=date.getUTCMonth();
  const block=Math.floor(year/12)*12;
  const offset=new Date(Date.UTC(year,month,1)).getUTCDay();
  const first=Date.UTC(year,month,1-offset);
  const step=view==="year"?144:view==="month"?12:1;
  const fromKeyboard=useRef(false);
  useLayoutEffect(()=>{
    if(!fromKeyboard.current) return;
    fromKeyboard.current=false;
    body.current?.querySelector<HTMLButtonElement>("[data-focus]")?.focus({preventScroll:true});
  },[cursor]);
  const moveFocus=(target:string)=>{
    fromKeyboard.current=target!==cursor;
    move(target);
  };
  const keyboard=(e:KeyboardEvent<HTMLButtonElement>)=>{
    const next=calendarKey(cursor,e);
    if(next)moveFocus(next);
  };
  const choose=(key:string)=>{
    if (available&&!available(key))return;
    if (!timed) { finish(key);return; }
    setDay(key);move(key);show("day");
  };
  return <div className="calendar" ref={body}>
    <div className="calendar-head">
      <button type="button" className="period" onClick={()=>show(view==="day"?"month":view==="month"?"year":"day")}>
        {view==="year" ? block+" – "+(block+11) : year+"년"+(view==="day"?" "+(month+1)+"월":"")}<ChevronDown size={15}/>
      </button>
      <button type="button" className="icon" aria-label={view==="day"?"이전 달":"이전 연도"} onClick={()=>move(jump(cursor,-step))}><ChevronLeft/></button>
      <button type="button" className="icon" aria-label={view==="day"?"다음 달":"다음 연도"} onClick={()=>move(jump(cursor,step))}><ChevronRight/></button>
    </div>
    {view==="day" ? <>
      <div className="calendar-week" aria-hidden="true">{week.map(key=><span key={key}>{key}</span>)}</div>
      <div className="calendar-days">
        {Array.from({length:42},(_,i)=>{
          const d=new Date(first+i*86400000), key=iso(d);
          const chosen=key===day && (!!initial || timed);
          return <button key={key} type="button" onKeyDown={keyboard} tabIndex={key===cursor?0:-1}
            onFocus={()=>{ if (d.getUTCMonth()===month) move(key); }}
            aria-label={key+" "+week[d.getUTCDay()]+"요일"} aria-pressed={chosen}
            aria-disabled={available&&!available(key)||undefined}
            data-focus={key===cursor || undefined} data-outside={d.getUTCMonth()!==month || undefined}
            aria-current={key===today ? "date" : undefined}
            onClick={()=>choose(key)}>{d.getUTCDate()}</button>;
        })}
      </div>
      {timed && <div className="calendar-time">
        <Clock3 size={16}/> 한국 시간
        <div><TimePart raw={hour} label="시" limit={24} change={hours}/>:
          <TimePart raw={minute} label="분" limit={60} change={minutes}/></div>
      </div>}
    </> : <div className="calendar-months">
      {Array.from({length:12},(_,i)=><button key={i} type="button" aria-pressed={view==="month"?i===month:block+i===year}
        onClick={()=>{moveFocus(jump(cursor,view==="month"?i-month:(block+i-year)*12));show(view==="month"?"day":"month");}}>
        {view==="month"?i+1+"월":block+i+"년"}
      </button>)}
    </div>}
    <div className="calendar-actions">
      <button type="button" className="link" disabled={available&&!available(today)} onClick={()=>choose(today)}>오늘</button>
      {!required && <button type="button" className="link clear" onClick={()=>finish("")}>지우기</button>}
      {timed && <><button type="button" className="btn" onClick={()=>finish()}>취소</button>
        <button type="button" className="btn primary" onClick={()=>finish(day+"T"+pad(Number(hour))+":"+pad(Number(minute)))}>적용</button></>}
    </div>
  </div>;
}
