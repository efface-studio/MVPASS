"use client";

import {useEffect,useId,useRef,useState} from "react";
import {ChevronDown,ChevronLeft,ChevronRight} from "lucide-react";
import {localDate} from "@/lib/api";
import {bookingDateAvailable,type Booking} from "@/lib/booking";
import {CalendarField} from "../CalendarField";

function adjacent(day:string,step:number){
  return new Date(Date.parse(day)+step*86400000).toISOString().slice(0,10);
}

export function useBookingClock(active:boolean){
  const [now,update]=useState(()=>localDate(Date.now()/1000));
  useEffect(()=>{
    if(!active)return;
    let timer:number;
    const refresh=()=>{
      window.clearTimeout(timer);
      const at=Date.now();
      update(localDate(at/1000));
      timer=window.setTimeout(refresh,60000-at%60000);
    };
    refresh();
    window.addEventListener("focus",refresh);
    return ()=>{window.clearTimeout(timer);window.removeEventListener("focus",refresh);};
  },[active]);
  return now;
}

export function BookingDay({value,policy,choose,now}:{value:string;policy?:Booking;choose:(day:string)=>void;now:string}){
  const previous=value&&adjacent(value,-1);
  const next=value&&adjacent(value,1);
  const weekday=value&&"일월화수목금토"[new Date(value).getUTCDay()]+"요일";
  const available=(day:string)=>bookingDateAvailable(day,now,policy);
  return <div className="booking-day">
    <div className="booking-caption">
      <strong>이용 날짜</strong>
      <span>{weekday&&weekday+" · "}한국 시간</span>
    </div>
    <div className="booking-switch">
      <button type="button" aria-label="이전 날짜" disabled={!previous||!available(previous)} onClick={()=>choose(previous)}>
        <ChevronLeft size={20} aria-hidden/>
      </button>
      <CalendarField label="이용 날짜" name="booking-day" value={value} available={available} onChange={choose} required/>
      <button type="button" aria-label="다음 날짜" disabled={!next||!available(next)} onClick={()=>choose(next)}>
        <ChevronRight size={20} aria-hidden/>
      </button>
    </div>
  </div>;
}

interface TimeOption {value:string;label:string;minutes?:number}
interface Props {
  options:TimeOption[];
  name:"starts"|"ends";
  value:string;
  choose:(option:TimeOption)=>void;
}

export function TimeChoices({options,name,value,choose}:Props){
  const [expanded,expand]=useState(false);
  const id=useId();
  const grid=useRef<HTMLDivElement>(null);
  const title=name==="starts"?"시작 시간":"종료 시간";
  const long=options.length>12;
  useEffect(()=>{
    const list=grid.current;
    if(!list||!long||expanded)return;
    // Keep the selected time visible on collapse without moving the whole page.
    const option=list.querySelector<HTMLInputElement>("input:checked");
    if(!option){list.scrollTop=0;return;}
    const y=option.getBoundingClientRect().bottom-list.getBoundingClientRect().bottom;
    if(y>0)list.scrollTop+=y+4;
  },[expanded,long]);
  return <div className="booking-options" role="group" aria-label={title}>
    <div className="booking-caption">
      <strong>{title}</strong>
      {long?<button type="button" className="link" aria-controls={id} aria-expanded={expanded} onClick={()=>expand(!expanded)}>
        {expanded?"접기":"전체 "+options.length+"개 보기"}<ChevronDown size={16} aria-hidden/>
      </button>:<span>{name==="starts"?options.length+"개 가능":options.length===1?"종료 시간 고정":"이용 시간 선택"}</span>}
    </div>
    <div id={id} ref={grid} className="booking-grid" data-compact={long&&!expanded||undefined} data-duration={name==="ends"||undefined}>
      {options.map(option=><label key={option.value}>
        <input type="radio" required name={name} value={option.value} checked={option.value===value} onChange={()=>choose(option)}/>
        <span>{option.label}{option.minutes&&<small>{option.minutes}분</small>}</span>
      </label>)}
    </div>
  </div>;
}
