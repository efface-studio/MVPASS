"use client";

import {useMemo,useState} from "react";
import {ChevronLeft,ChevronRight} from "lucide-react";
import {localDate} from "@/lib/api";
import type {EventItem} from "@/lib/forms";
import {requestTimes} from "@/lib/applications";
import {CatalogPhoto} from "../CatalogPhoto";
import {EmptyResults, SearchBox, ServiceIcon} from "../member/Portal";

const days=["일","월","화","수","목","금","토"];
const kstDay=(seconds:number)=>localDate(seconds).slice(0,10);
const monthOf=(day:string)=>day.slice(0,7);
const dateAt=(y:number,m:number,d:number)=>new Date(Date.UTC(y,m,d)).toISOString().slice(0,10);

function Schedule({events,open}:{events:EventItem[];open:(id:string)=>void}){
  return <div className="yc-list">{events.map(event=>{
    const seats=event.units-event.registered;
    const waiting=event.waiting<event.wait_limit;
    return <button key={event.id} type="button" className="yc-row" onClick={()=>open(event.id)}>
      {event.photo?<CatalogPhoto photo={event.photo} small/>:<ServiceIcon service="visitor"/>}
      <span><small className="yc-availability" data-closed={seats<=0&&!waiting}>{seats>0?seats+"자리 남음":waiting?"대기 접수":"접수 마감"}</small>
        <strong>{event.name}</strong><small>{requestTimes(event)}</small>
        {event.location&&<small>{event.location}</small>}</span>
      <ChevronRight size={18} aria-hidden/>
    </button>;
  })}</div>;
}

export function Programs({items,site,open,selected,onDay,calendar,query,search,title}:{
  items:EventItem[];site:string;open:(id:string)=>void;selected?:string;onDay:(day:string)=>void;
  calendar:boolean;query:string;search:(q:string)=>void;title:string;
}){
  const [today]=useState(()=>kstDay(Date.now()/1000));
  const schedule=useMemo(()=>items.map(event=>({
    event,first:kstDay(event.starts),last:kstDay(event.ends-1),
  })).sort((a,b)=>a.event.starts-b.event.starts),[items]);
  const first=schedule.find(slot=>slot.last>=today)?.first;
  const current=selected||(first&&first>today?first:today);
  const y=Number(current.slice(0,4)),m=Number(current.slice(5,7))-1;
  const padding=new Date(Date.UTC(y,m,1)).getUTCDay();
  const length=new Date(Date.UTC(y,m+1,0)).getUTCDate();
  const month=monthOf(current);
  const totals=useMemo(()=>{
    const counts=Array<number>(length+2).fill(0);
    for(const slot of schedule){
      if(monthOf(slot.last)<month||monthOf(slot.first)>month)continue;
      const start=monthOf(slot.first)<month?1:Number(slot.first.slice(8));
      const end=monthOf(slot.last)>month?length:Number(slot.last.slice(8));
      counts[start]=(counts[start]??0)+1;counts[end+1]=(counts[end+1]??0)-1;
    }
    for(let i=1;i<=length;i++)counts[i]=(counts[i]??0)+(counts[i-1]??0);
    return counts;
  },[schedule,month,length]);
  const match=query.trim().toLowerCase();
  const all=!calendar||!!match;
  const events=schedule.filter(({first,last,event})=>all?
    (event.name+" "+(event.location??"")).toLowerCase().includes(match):
    first<=current&&last>=current).map(slot=>slot.event);
  const next=schedule.find(slot=>slot.first>current);
  const last=schedule.reduce((date,slot)=>slot.last>date?slot.last:date,today);
  function move(offset:number){
    const start=dateAt(y,m+offset,1),key=monthOf(start);
    const event=schedule.find(slot=>monthOf(slot.first)===key&&slot.first>=today);
    onDay(event?event.first:start<today?today:start);
  }
  if(!items.length)return <EmptyResults icon="visitor" title="등록된 일정이 없어요" description="새 일정이 등록되면 이곳에서 확인하실 수 있습니다."/>;
  return <section className="yc-programs" aria-label={site+" "+title}>
    <div className="portal-toolbar">
      <h2>{calendar?title+" 일정":title} <span>{items.length}</span></h2>
      <SearchBox value={query} update={search} placeholder="이름, 장소로 일정 검색"/>
    </div>
    {all?<section className="yc-results" aria-live="polite">
      {events.length?<Schedule events={events} open={open}/>:
        <EmptyResults icon="visitor" title="검색 결과가 없어요"><button className="link" type="button" onClick={()=>search("")}>전체 일정 보기</button></EmptyResults>}
    </section>:<div className="yc-calendar">
      <div>
        <div className="yc-month">
          <h3 aria-live="polite">{y}년 {m+1}월</h3>
          <button type="button" className="link" onClick={()=>onDay(today)}>오늘</button>
          <button type="button" className="icon" aria-label="이전 달" disabled={month<=monthOf(today)} onClick={()=>move(-1)}><ChevronLeft/></button>
          <button type="button" className="icon" aria-label="다음 달" disabled={month>=monthOf(last)} onClick={()=>move(1)}><ChevronRight/></button>
        </div>
        <div className="yc-days" role="group" aria-label={title+" 날짜 선택"}>
          {days.map(day=><span key={day}>{day}</span>)}
          {Array.from({length},(_,i)=>{
            const day=dateAt(y,m,i+1),n=totals[i+1]??0;
            return <button type="button" key={day} disabled={day<today}
              aria-current={today===day?"date":undefined} aria-pressed={current===day}
              aria-label={m+1+"월 "+(i+1)+"일, "+title+" "+n+"건"}
              onClick={()=>onDay(day)} style={i===0?{gridColumnStart:padding+1}:undefined}>
              {i+1}{n>0&&<i aria-hidden/>}
            </button>;
          })}
        </div>
      </div>
      <div className="yc-schedule" aria-live="polite">
        <h3>{m+1}월 {Number(current.slice(8))}일 {title}</h3>
        {events.length?<Schedule events={events} open={open}/>:<>
          <p>이 날짜에는 등록된 일정이 없어요.</p>
          {next&&<button className="link" type="button" onClick={()=>onDay(next.first)}>다음 일정 보기<ChevronRight size={16}/></button>}
        </>}
      </div>
    </div>}
  </section>;
}
