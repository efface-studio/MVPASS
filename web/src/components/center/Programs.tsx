"use client";

import {useLayoutEffect,useMemo,useRef} from "react";
import {CalendarDays,ChevronLeft,ChevronRight,List} from "lucide-react";
import {localDate} from "@/lib/api";
import type {EventItem} from "@/lib/forms";
import {requestTimes} from "@/lib/applications";
import {calendarKey} from "../CalendarField";
import {CatalogPhoto} from "../CatalogPhoto";
import {EmptyResults, SearchBox, ServiceIcon} from "../member/Portal";

const days=["일","월","화","수","목","금","토"];
const kstDay=(seconds:number)=>localDate(seconds).slice(0,10);
const monthOf=(day:string)=>day.slice(0,7);
const dateAt=(y:number,m:number,d:number)=>new Date(Date.UTC(y,m,d)).toISOString().slice(0,10);

export type ProgramView={day?:string;list:boolean;openOnly:boolean};
type Slot={event:EventItem;first:string;last:string;closed:boolean};
type Open=(id:string)=>void;

export function programClosed(event:EventItem,now:number){
  return event.ends<=now||(event.registered>=event.units&&event.waiting>=event.wait_limit);
}

function Schedule({slots,open}:{slots:Slot[];open:Open}){
  return <div className="yc-list">{slots.map(({event,closed})=>{
    const seats=event.units-event.registered;
    return <button key={event.id} data-choice={event.id} type="button" className="yc-row" onClick={()=>open(event.id)}>
      {event.photo?<CatalogPhoto photo={event.photo} small/>:<ServiceIcon service="visitor"/>}
      <span><small className="yc-availability" data-closed={closed}>{closed?"접수 마감":seats>0?seats+"자리 남음":"대기 접수"}</small>
        <strong>{event.name}</strong><small>{requestTimes(event)}</small>
        {event.location&&<small>{event.location}</small>}</span>
      <ChevronRight size={18} aria-hidden/>
    </button>;
  })}</div>;
}

function Calendar({schedule,today,selected,onDay,title,open}:{
  schedule:Slot[];today:string;selected?:string;onDay:(day:string)=>void;title:string;open:Open;
}){
  const first=schedule[0]?.first;
  const current=selected&&selected>=today?selected:first&&first>today?first:today;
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
  const events=schedule.filter(({first,last})=>first<=current&&last>=current);
  const next=schedule.find(slot=>slot.first>current);
  const last=schedule.reduce((date,slot)=>slot.last>date?slot.last:date,today);
  const grid=useRef<HTMLDivElement>(null);
  const details=useRef<HTMLDivElement>(null);
  const focusDay=useRef(false);
  useLayoutEffect(()=>{
    if(!focusDay.current)return;
    focusDay.current=false;
    grid.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  },[current]);
  function choose(day:string){
    onDay(day);
    // Reveal the first result below a stacked calendar. Arrow keys keep focus on the grid.
    requestAnimationFrame(()=>{
      const result=details.current?.querySelector(".yc-row, .link, p");
      if(result&&result.getBoundingClientRect().bottom>window.innerHeight){
        result.scrollIntoView({block:"nearest"});
      }
    });
  }
  function move(offset:number){
    const start=dateAt(y,m+offset,1);
    const from=start<today?today:start;
    const event=schedule.find(slot=>slot.last>=from&&monthOf(slot.first)<=monthOf(start));
    onDay(event&&event.first>from?event.first:from);
  }
  return <div className="yc-calendar">
    <div>
      <div className="yc-month">
        <h3 aria-live="polite">{y}년 {m+1}월</h3>
        <button type="button" className="link" onClick={()=>onDay(today)}>오늘</button>
        <button type="button" className="icon" aria-label="이전 달" disabled={month<=monthOf(today)} onClick={()=>move(-1)}><ChevronLeft/></button>
        <button type="button" className="icon" aria-label="다음 달" disabled={month>=monthOf(last)} onClick={()=>move(1)}><ChevronRight/></button>
      </div>
      <div ref={grid} className="yc-days" role="group" aria-label={title+" 날짜 선택"}>
        {days.map(day=><span aria-hidden key={day}>{day}</span>)}
        {Array.from({length},(_,i)=>{
          const day=dateAt(y,m,i+1),n=totals[i+1]??0;
          return <button type="button" key={day} disabled={day<today} tabIndex={current===day?0:-1}
            aria-current={today===day?"date":undefined} aria-pressed={current===day}
            aria-label={y+". "+(m+1)+". "+(i+1)+". "+days[(padding+i)%7]+"요일, "+title+" "+n+"건"}
            onKeyDown={event=>{
              const target=calendarKey(day,event);
              if(!target||monthOf(target)>monthOf(last))return;
              const date=target<today?today:target;
              focusDay.current=date!==current;
              onDay(date);
            }}
            onClick={()=>choose(day)} style={i===0?{gridColumnStart:padding+1}:undefined}>
            {i+1}{n>0&&<i aria-hidden/>}
          </button>;
        })}
      </div>
    </div>
    <div ref={details} className="yc-schedule" aria-live="polite">
      <h3>{m+1}월 {Number(current.slice(8))}일 {title}</h3>
      {events.length?<Schedule slots={events} open={open}/>:<>
        <p>이 날짜에는 등록된 일정이 없어요.</p>
        {next&&<button className="link" type="button" onClick={()=>choose(next.first)}>다음 일정 보기<ChevronRight size={16}/></button>}
      </>}
    </div>
  </div>;
}

export function Programs({items,site,open,view,change,clock,calendar,query,search,title}:{
  items:EventItem[];site:string;open:Open;view:ProgramView;change:(view:ProgramView)=>void;
  clock:number;calendar:boolean;query:string;search:(q:string)=>void;title:string;
}){
  const today=kstDay(clock);
  const match=query.trim().toLowerCase();
  const slots=useMemo(()=>items.map(event=>({
    event,first:kstDay(event.starts),last:kstDay(event.ends-1),closed:programClosed(event,clock),
  })).filter(slot=>slot.last>=today).sort((a,b)=>a.event.starts-b.event.starts),[items,today,clock]);
  const schedule=useMemo(()=>slots.filter(({event,closed})=>
    (!view.openOnly||!closed)&&(!match||(event.name+" "+(event.location??"")).toLowerCase().includes(match))
  ),[slots,match,view.openOnly]);
  if(!slots.length)return <EmptyResults icon="visitor" title="등록된 일정이 없어요" description="새 일정이 등록되면 이곳에서 확인하실 수 있습니다."/>;
  const list=!calendar||view.list||!!match;
  return <section className="yc-programs" aria-label={site+" "+title}>
    <div className="portal-toolbar">
      <div className="yc-program-heading">
        <h2>{calendar?title+" 일정":title} <span>{schedule.length}</span></h2>
        {calendar&&!match&&<button type="button" className="link" onClick={()=>change({...view,list:!view.list})}>
          {view.list?<><CalendarDays size={17} aria-hidden/>달력 보기</>:<><List size={18} aria-hidden/>목록 보기</>}
        </button>}
      </div>
      <div className="yc-program-search">
        <SearchBox value={query} update={search} placeholder="이름, 장소로 일정 검색"/>
        {(view.openOnly||slots.some(slot=>slot.closed))&&<label className="check">
          <input type="checkbox" checked={view.openOnly} onChange={e=>change({list:view.list,openOnly:e.target.checked})}/>
          마감 제외
        </label>}
      </div>
    </div>
    {!schedule.length?<EmptyResults icon="visitor" title={match?"검색 결과가 없어요":"접수 가능한 일정이 없어요"}>
      <button className="link" type="button" onClick={()=>{search("");change({list:view.list,openOnly:false});}}>전체 일정 보기</button>
    </EmptyResults>:list?<section className="yc-results" aria-live="polite">
      <Schedule slots={schedule} open={open}/>
    </section>:<Calendar schedule={schedule} today={today} selected={view.day} title={title} open={open}
      onDay={day=>change({...view,day})}/>}
  </section>;
}
