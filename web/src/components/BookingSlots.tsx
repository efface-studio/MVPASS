"use client";

import { useCallback, useEffect, useState } from "react";
import { memberRead } from "@/lib/memberLoad";
import type { Channel } from "@/lib/conditions";
import { useServiceTime } from "./useServiceTime";
import { localDate, errorText } from "@/lib/api";
import { bookingDateAvailable, clock, type Booking, type LoadSlots, type Slots, type SlotQuery } from "@/lib/booking";
import { AlternateTime } from "./AlternateTime";
import { CalendarField } from "./CalendarField";
import { Picker } from "./Picker";
import { BookingDay, TimeChoices } from "./member/BookingChoices";

type Props={
  resource:string;policy?:Booking;load:LoadSlots;quantity?:number;kind?:SlotQuery["kind"];
  channel:Channel;linked?:string;cancelable?:boolean;review?:string;onMinutes?:(minutes:number)=>void;
};

export function BookingSlots({resource,policy,load,quantity=1,kind="room",linked,cancelable=true,onMinutes,channel,review}:Props){
  const [day,selectDay]=useState("");
  const [version,reload]=useState(0);
  const [result,set]=useState<Slots>();
  const [start,select]=useState("");
  const [selectedMinutes,remember]=useState(0);
  function duration(minutes:number){remember(minutes);onMinutes?.(minutes);}
  const [error,fail]=useState("");
  const availability=useCallback<LoadSlots>((query,signal)=>channel==="admin"
    ?load(query,signal)
    :memberRead(signal,s=>load(query,s)),[channel,load]);
  useEffect(()=>{
    if(!Number.isInteger(quantity)||quantity<=0)return;
    const controller=new AbortController();
    const delay=window.setTimeout(()=>{
      availability({resource_id:resource,kind,quantity,linked_id:linked||undefined,day:day||undefined},controller.signal).then(data=>{
        if(!controller.signal.aborted)set(data);
      },err=>{if(!controller.signal.aborted)fail(errorText(err));});
    },100);
    return ()=>{window.clearTimeout(delay);controller.abort();};
  },[resource,day,availability,version,quantity,kind,linked]);
  function refresh(next:string){
    selectDay(next);set(undefined);select("");fail("");reload(n=>n+1);duration(0);
  }
  const staff=channel==="admin";
  const lead=(policy?.notice??0)*60;
  const seconds=useServiceTime(staff?[]:result?.slots.map(([start])=>start-lead+1)??[],!staff);
  const now=localDate(seconds);
  const slots=staff?result?.slots:result&&bookingDateAvailable(result.day,now,policy)
    ?result.slots.filter(([a])=>a>=seconds+lead):[];
  const starts=slots?.map(([a])=>{const value=localDate(a);return {value,label:value.slice(11)};})??[];
  const picked=slots?.[starts.findIndex(o=>o.value===start)];
  const expired=!staff&&!!start&&!picked;
  const closed=expired&&<p className="notice" role="alert">선택한 시간이 마감됐어요. 다시 선택해 주세요.</p>;
  useEffect(()=>{
    if(expired)onMinutes?.(0);
  },[expired,onMinutes]);
  const unit=(result?.interval??policy?.interval??1)*60;
  const minimum=(result?.minimum||policy?.minimum||unit/60)*60;
  const ends=picked?Array.from({length:Math.floor((picked[1]-picked[0]-minimum)/unit)+1},(_,i)=>{
    const minutes=(minimum+i*unit)/60;
    const value=localDate(picked[0]+minutes*60);
    const time=value.endsWith("00:00")?"24:00":value.slice(11);
    return {value,minutes,label:time};
  }):[];
  const currentDay=result?.day||day;
  const chooseStart=(value:string)=>{select(value);duration(minimum/60);};
  const end=ends.find(o=>o.minutes===selectedMinutes)??ends[0];
  const notice=!starts.length&&<p role="status" className="notice">{quantity<1?"신청 인원·수량을 입력하세요.":error||result?.reason||
    (result?"이 날짜에는 예약할 수 있는 시간이 없어요.":"예약 가능한 시간을 확인하고 있습니다.")}</p>;
  const guidance=policy&&<p className="booking-guidance">
    <strong>{policy.automatic?(review??"즉시 확정"):"담당자 승인 후 확정"}</strong> · {policy.start_interval&&policy.start_interval!==policy.interval&&<>시작 {policy.start_interval}분 간격 · 이용 </>}{policy.interval}분 단위 · 최소 {policy.minimum||policy.interval}분 · 최대 {policy.maximum}분<br/>
    {policy.advance_days?policy.advance_days+"일 전 "+clock(policy.release_at??0)+"부터 신청":"당일만 신청"} · {policy.same_day?(policy.cutoff===1440?"당일 신청 가능":"당일 "+clock(policy.cutoff)+" 마감"):"당일 신청 불가"}<br/>
    {policy.notice>0&&"신청은 시작 "+policy.notice+"분 전까지 · "}{cancelable?"취소는 시작 "+(policy.cancel_notice>0?policy.cancel_notice+"분 ":"")+"전까지":"취소는 담당자에게 문의하세요."}
  </p>;
  const actions=<>
    {policy&&policy.advance_days>0&&result&&<AlternateTime key={[result.day,start,selectedMinutes].join(".")} day={result.day}
      query={{resource_id:resource,kind,quantity,linked_id:linked||undefined}} minutes={selectedMinutes}
      policy={policy} load={availability} choose={data=>{
        const first=data.slots[0];if(!first)return;
        set(data);select(localDate(first[0]));duration(data.minimum||data.interval||policy.interval);
      }}/>}
    {(error||result)&&<button type="button" className="link" onClick={()=>refresh(result?.day||day)}>가능 시간 다시 확인</button>}
  </>;
  if(channel==="member")return <div className="member-booking">
    <BookingDay now={now} value={currentDay} choose={refresh} policy={policy}/>
    {closed}
    {notice||<>
      <TimeChoices key={currentDay} name="starts" value={start} options={starts} choose={({value})=>chooseStart(value)}/>
      {end&&<TimeChoices key={start} name="ends" value={end.value} options={ends} choose={o=>duration(o.minutes??0)}/>}
    </>}
    <div className="booking-result" role="status">
      {end&&<strong>{start.slice(11)} – {end.label} · {end.minutes}분 이용</strong>}
    </div>
    {(error||result)&&<div className="booking-tools">{actions}</div>}
    {guidance}
  </div>;
  return <>
    {guidance}
    {closed}
    <label>이용 날짜 (한국 시간)
      <CalendarField key={currentDay} label="이용 날짜" name="booking-day" defaultValue={currentDay} available={staff?undefined:value=>bookingDateAvailable(value,now,policy)} onChange={refresh} required/>
    </label>
    {notice||<>
      <label>시작 시간<Picker label="시작 시간" name="starts" required value={expired?"":start} placeholder="예약 가능한 시간 선택"
        onChange={chooseStart} options={starts}/></label>
      {end&&<label>종료 시간<Picker key={start} name="ends" label="종료 시간" required
        options={ends.map(o=>({...o,label:o.label+" · "+o.minutes+"분 이용"}))} value={end.value}
        onChange={value=>duration(ends.find(o=>o.value===value)?.minutes??0)}/></label>}
    </>}
    {actions}
  </>;
}
