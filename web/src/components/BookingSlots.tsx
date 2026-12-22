"use client";

import { useEffect, useState } from "react";
import { localDate, errorText } from "@/lib/api";
import { clock, type Booking, type LoadSlots, type Slots, type SlotQuery } from "@/lib/booking";
import { AlternateTime } from "./AlternateTime";
import { CalendarField } from "./CalendarField";
import { Picker } from "./Picker";

type Props={
  resource:string;policy?:Booking;load:LoadSlots;quantity?:number;kind?:SlotQuery["kind"];
  linked?:string;cancelable?:boolean;onMinutes?:(minutes:number)=>void;
};

export function BookingSlots({resource,policy,load,quantity=1,kind="room",linked,cancelable=true,onMinutes}:Props){
  const [day,selectDay]=useState("");
  const [version,reload]=useState(0);
  const [result,set]=useState<Slots>();
  const [start,select]=useState("");
  const [selectedMinutes,remember]=useState(0);
  function duration(minutes:number){remember(minutes);onMinutes?.(minutes);}
  const [error,fail]=useState("");
  useEffect(()=>{
    if(!Number.isInteger(quantity)||quantity<=0)return;
    const controller=new AbortController();
    const delay=window.setTimeout(()=>{
      load({resource_id:resource,kind,quantity,linked_id:linked||undefined,day:day||undefined},controller.signal).then(data=>{
        if(!controller.signal.aborted)set(data);
      },err=>{if(!controller.signal.aborted)fail(errorText(err));});
    },100);
    return ()=>{window.clearTimeout(delay);controller.abort();};
  },[resource,day,load,version,quantity,kind,linked]);
  function refresh(next:string){
    selectDay(next);set(undefined);select("");fail("");reload(n=>n+1);duration(0);
  }
  const picked=result?.slots.find(([a])=>localDate(a)===start);
  const unit=(result?.interval??policy?.interval??1)*60;
  const minimum=(result?.minimum||policy?.minimum||unit/60)*60;
  const ends=picked?Array.from({length:Math.floor((picked[1]-picked[0]-minimum)/unit)+1},(_,i)=>{
    const minutes=(minimum+i*unit)/60;
    const value=localDate(picked[0]+minutes*60);
    return {value,minutes,label:(value.endsWith("00:00")?"24:00":value.slice(11))+" · "+minutes+"분 이용"};
  }):[];
  return <>
    {policy&&<p className="booking-guidance">
      <strong>{policy.automatic?"즉시 확정":"담당자 승인 후 확정"}</strong> · {policy.interval}분 단위 · 최소 {policy.minimum||policy.interval}분 · 최대 {policy.maximum}분<br/>
      {policy.advance_days?policy.advance_days+"일 전 "+clock(policy.release_at??0)+"부터 신청":"당일만 신청"} · {policy.same_day?(policy.cutoff===1440?"당일 신청 가능":"당일 "+clock(policy.cutoff)+" 마감"):"당일 신청 불가"}<br/>
      {policy.notice>0&&"신청은 시작 "+policy.notice+"분 전까지 · "}{cancelable?"취소는 시작 "+(policy.cancel_notice>0?policy.cancel_notice+"분 ":"")+"전까지":"취소는 담당자에게 문의하세요."}
    </p>}
    <label>이용 날짜 (한국 시간)
      <CalendarField key={result?.day||day||""} label="이용 날짜" name="booking-day" defaultValue={result?.day||day} onChange={refresh} required/>
    </label>
    {result?.slots.length?<>
      <label>시작 시간<Picker label="시작 시간" name="starts" required value={start} placeholder="예약 가능한 시간 선택"
        onChange={value=>{select(value);duration(minimum/60);}} options={result.slots.map(([a])=>({label:localDate(a).slice(11),value:localDate(a)}))}/></label>
      {picked&&<label>종료 시간<Picker key={start} name="ends" label="종료 시간" required options={ends} defaultValue={ends[0]?.value}
        onChange={value=>duration(ends.find(o=>o.value===value)?.minutes??0)}/></label>}
    </>:<p role="status" className="notice">{quantity<1?"신청 인원·수량을 입력하세요.":error||result?.reason||"예약 가능한 시간을 확인하고 있습니다."}</p>}
    {policy&&policy.advance_days>0&&result&&<AlternateTime key={[result.day,start,selectedMinutes].join(".")} day={result.day}
      query={{resource_id:resource,kind,quantity,linked_id:linked||undefined}} minutes={selectedMinutes}
      policy={policy} load={load} choose={data=>{
        const first=data.slots[0];if(!first)return;
        set(data);select(localDate(first[0]));duration(data.minimum||data.interval||policy.interval);
      }}/>}
    {(error||result)&&<button type="button" className="link" onClick={()=>refresh(result?.day||day)}>가능 시간 다시 확인</button>}
  </>;
}
