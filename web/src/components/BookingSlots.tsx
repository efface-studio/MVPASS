"use client";

import { useEffect, useState } from "react";
import { localDate, errorText } from "@/lib/api";
import { clock, type Booking, type LoadSlots, type Slots } from "@/lib/booking";
import { CalendarField } from "./CalendarField";
import { Picker } from "./Picker";

export function BookingSlots({resource,policy,load}:{resource:string;policy:Booking;load:LoadSlots}){
  const [day,selectDay]=useState("");
  const [version,reload]=useState(0);
  const [result,set]=useState<Slots>();
  const [start,select]=useState("");
  const [error,fail]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    load({resource_id:resource,day:day||undefined},controller.signal).then(data=>{
      if(!controller.signal.aborted)set(data);
    },err=>{if(!controller.signal.aborted)fail(errorText(err));});
    return ()=>controller.abort();
  },[resource,day,load,version]);
  function refresh(next:string){
    selectDay(next);set(undefined);select("");fail("");reload(n=>n+1);
  }
  const picked=result?.slots.find(([a])=>localDate(a)===start);
  const unit=(result?.interval??policy.interval)*60;
  const ends=picked?Array.from({length:(picked[1]-picked[0])/unit},(_,i)=>{
    const value=localDate(picked[0]+(i+1)*unit);
    return {value,label:(value.endsWith("00:00")?"24:00":value.slice(11))+" · "+((i+1)*unit/60)+"분 이용"};
  }):[];
  return <>
    <p className="booking-guidance">
      <strong>{policy.automatic?"즉시 확정":"담당자 승인 후 확정"}</strong> · {policy.interval}분 단위 · 최대 {policy.maximum}분<br/>
      {policy.advance_days?policy.advance_days+"일 전부터 신청":"당일만 신청"} · {policy.same_day?(policy.cutoff===1440?"당일 신청 가능":"당일 "+clock(policy.cutoff)+" 마감"):"당일 신청 불가"}<br/>
      {policy.notice>0&&"신청은 시작 "+policy.notice+"분 전까지 · "}취소는 시작 {policy.cancel_notice>0?policy.cancel_notice+"분 ":""}전까지
    </p>
    <label>이용 날짜 (한국 시간)
      <CalendarField key={day||result?.day||""} label="이용 날짜" name="booking-day" defaultValue={day||result?.day} onChange={refresh} required/>
    </label>
    {result?.slots.length?<>
      <label>시작 시간<Picker label="시작 시간" name="starts" required value={start} placeholder="예약 가능한 시간 선택"
        onChange={select} options={result.slots.map(([a])=>({label:localDate(a).slice(11),value:localDate(a)}))}/></label>
      {picked&&<label>종료 시간<Picker key={start} name="ends" label="종료 시간" required options={ends} defaultValue={ends[0]?.value}/></label>}
    </>:<p role="status" className="notice">{error||result?.reason||"예약 가능한 시간을 확인하고 있습니다."}</p>}
    {(error||result)&&<button type="button" className="link" onClick={()=>refresh(day)}>가능 시간 다시 확인</button>}
  </>;
}
