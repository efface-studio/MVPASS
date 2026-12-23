"use client";

import {useMemo,useState} from "react";
import {ChevronLeft,ChevronRight} from "lucide-react";
import {localDate} from "@/lib/api";
import type {EventItem} from "@/lib/forms";
import {requestTimes} from "@/lib/applications";
import {CatalogPhoto} from "../CatalogPhoto";

const days=["일","월","화","수","목","금","토"];
const kstDay=(seconds:number)=>localDate(seconds).slice(0,10);
const monthOf=(day:string)=>day.slice(0,7);
const dateAt=(y:number,m:number,d:number)=>new Date(Date.UTC(y,m,d)).toISOString().slice(0,10);

export function Programs({items,site,open,selected,onDay}:{
  items:EventItem[];site:string;open:(id:string)=>void;selected?:string;onDay:(day:string)=>void;
}){
  const [today]=useState(()=>kstDay(Date.now()/1000));
  const schedule=useMemo(()=>items.map(event=>({
    event,first:kstDay(event.starts),last:kstDay(event.ends-1),
  })).sort((a,b)=>a.event.starts-b.event.starts),[items]);
  const first=schedule[0]?.first;
  const current=selected||(first&&first>today?first:today);
  const y=Number(current.slice(0,4)),m=Number(current.slice(5,7))-1;
  const padding=new Date(Date.UTC(y,m,1)).getUTCDay();
  const length=new Date(Date.UTC(y,m+1,0)).getUTCDate();
  const month=monthOf(current);
  const on=(date:string)=>schedule.filter(slot=>slot.first<=date&&slot.last>=date);
  const events=on(current);
  const next=schedule.find(slot=>slot.first>current);
  const last=schedule.reduce((date,slot)=>slot.last>date?slot.last:date,today);
  function move(offset:number){
    const start=dateAt(y,m+offset,1),key=monthOf(start);
    const event=schedule.find(slot=>monthOf(slot.first)===key&&slot.first>=today);
    onDay(event?event.first:start<today?today:start);
  }
  return <section aria-label={site+" 프로그램 일정"} className="yc-calendar">
    <div className="yc-month">
      <h2 aria-live="polite">{y}년 {m+1}월</h2>
      <button type="button" className="link" onClick={()=>onDay(today)}>오늘</button>
      <button type="button" className="icon" aria-label="이전 달" disabled={month<=monthOf(today)} onClick={()=>move(-1)}><ChevronLeft/></button>
      <button type="button" className="icon" aria-label="다음 달" disabled={month>=monthOf(last)} onClick={()=>move(1)}><ChevronRight/></button>
    </div>
    <div className="yc-days" role="group" aria-label="프로그램 날짜 선택">
      {days.map(day=><span key={day}>{day}</span>)}
      {Array.from({length},(_,i)=>{
        const day=dateAt(y,m,i+1),n=on(day).length;
        return <button type="button" key={day} disabled={day<today}
          aria-current={today===day?"date":undefined} aria-pressed={current===day}
          aria-label={m+1+"월 "+(i+1)+"일, 프로그램 "+n+"건"}
          onClick={()=>onDay(day)} style={i===0?{gridColumnStart:padding+1}:undefined}>
          {i+1}{n>0&&<i aria-hidden/>}
        </button>;
      })}
    </div>
    <div className="yc-schedule" aria-live="polite">
      <p>{site}</p>
      <h3>{m+1}월 {Number(current.slice(8))}일 프로그램</h3>
      {events.length===0?<><p>이 날짜에는 등록된 프로그램이 없습니다.</p>
        {next&&<button className="link" type="button" onClick={()=>onDay(next.first)}>다음 일정 보기<ChevronRight size={16}/></button>}</>:
        events.map(({event})=><button key={event.id} type="button" className="yc-row" onClick={()=>open(event.id)}>
          <CatalogPhoto photo={event.photo} small/>
          <span><strong>{event.name}</strong><small>{requestTimes(event)}</small>
          <small>{event.location} · {event.registered<event.units?(event.units-event.registered)+"자리 남음":event.waiting<event.wait_limit?"대기 접수":"접수 마감"}</small></span>
          <span className="yc-more">자세히 보기</span><ChevronRight aria-hidden/>
        </button>)}
    </div>
  </section>;
}
