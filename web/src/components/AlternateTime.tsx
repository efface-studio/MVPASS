"use client";

import {sessionTime} from "@/lib/session";
import { useEffect, useRef, useState } from "react";
import { CalendarSearch } from "lucide-react";
import { errorText, localDate } from "@/lib/api";
import type { Booking, LoadSlots, SlotQuery, Slots } from "@/lib/booking";
import { Picker } from "./Picker";

type Props={day:string;query:SlotQuery;policy:Booking;load:LoadSlots;minutes:number;choose:(r:Slots)=>void};

export function AlternateTime({day,query,policy,load,minutes,choose}:Props){
  const min=policy.minimum||policy.interval;
  const [length,set]=useState(Math.max(min,minutes));
  const [active,open]=useState(false);
  const [busy,wait]=useState(false);
  const [suggestion,offer]=useState<Slots>();
  const [error,fail]=useState("");
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function findNext(duration:number){
    pending.current?.abort();
    const controller=new AbortController();
    pending.current=controller;
    wait(true);offer(undefined);fail("");
    try{
      const tomorrow=new Date(Date.parse(day+"T00:00:00Z")+86400000).toISOString().slice(0,10);
      const today=localDate(sessionTime()/1000).slice(0,10);
      const result=await load({...query,from_day:tomorrow<today?today:tomorrow,minutes:duration},controller.signal);
      if(!controller.signal.aborted){
        if(result.slots.length)offer(result);
        else fail("예약 기간 안에 같은 조건으로 이용할 수 있는 다음 날짜가 없습니다.");
      }
    }catch(err){
      if(!controller.signal.aborted)fail(errorText(err));
    }finally{if(!controller.signal.aborted)wait(false);}
  }
  const start=suggestion?.slots[0]?.[0];
  const duration=suggestion?.minimum??length;
  if(!active)return <button type="button" className="link booking-next" onClick={()=>{open(true);void findNext(length);}}>
    <CalendarSearch size={16}/>다음 가능 시간 찾기</button>;
  return <div className="booking-alternate">
    <label>희망 이용 시간
      <Picker label="희망 이용 시간" options={Array.from({length:Math.floor((policy.maximum-min)/policy.interval)+1},(_,i)=>{
        const n=min+i*policy.interval;
        return {value:String(n),label:n+"분"};
      })} value={String(length)} onChange={v=>{set(Number(v));void findNext(Number(v));}}/>
    </label>
    <div role="status">
      {busy?"다음 날짜부터 자리가 있는 시간을 찾고 있습니다.":error||
        (start&&<><strong>{localDate(start).replace("T"," ")}부터 {duration}분</strong>
          <p>현재 인원·수량 기준입니다. 실제 신청 시 이용 자격과 잔여 수량을 다시 확인합니다.</p></>)}
    </div>
    <div className="actions wrap">
      {suggestion&&<button type="button" className="btn primary" onClick={()=>choose(suggestion)}>이 시간 선택</button>}
      <button type="button" className="link" onClick={()=>{pending.current?.abort();open(false);}}>닫기</button>
    </div>
  </div>;
}
