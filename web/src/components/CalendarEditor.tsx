"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { localDate } from "@/lib/api";
import { clock, type Calendar, type Hours, type WeeklyBreak } from "@/lib/booking";
import { CalendarField } from "./CalendarField";
import { Picker } from "./Picker";
import { Numeric, Section, Toggle } from "./PolicyControls";

const days=["월","화","수","목","금","토","일"];
const hours=(start=540,end=1080)=>({start,end});
function Time({label,value,set,end=false}:{label:string;value:number;set:(min:number)=>void;end?:boolean}){
  const [raw,change]=useState(clock(value));
  return <input type="text" aria-label={label} inputMode="numeric" maxLength={5} required placeholder="09:00"
    value={raw} pattern={end?"([01][0-9]|2[0-3]):[0-5][0-9]|24:00":"([01][0-9]|2[0-3]):[0-5][0-9]"}
    onFocus={event=>event.target.select()} onChange={event=>{
      let v=event.target.value;
      if(/^\d{3,4}$/.test(v))v=v.slice(0,2)+":"+v.slice(2);
      if(!/^[\d:]*$/.test(v))return;
      change(v);
      if(/^\d\d:\d\d$/.test(v))set(Number(v.slice(0,2))*60+Number(v.slice(3)));
    }}/>;
}

function Range({label,row,change}:{label:string;row:Hours;change:(h:Hours)=>void}){
  return <span className="policy-range">
    <Time label={label+" 시작"} value={row.start} set={start=>change({...row,start})}/>
    <span aria-hidden>–</span>
    <Time label={label+" 종료"} value={row.end} set={end=>change({...row,end})} end/>
  </span>;
}


function weekday(day:string){
  return (new Date(day+"T00:00:00Z").getUTCDay()+6)%7;
}
function matches(row:WeeklyBreak,day:string){
  return weekday(day)===row.weekday&&(!row.first||row.first<=day)&&(!row.last||day<=row.last);
}
function repeatError(row:WeeklyBreak){
  const {first,last,exceptions=[]}=row;
  if(first&&last){
    const offset=(row.weekday-weekday(first)+7)%7;
    if(Date.parse(last)-Date.parse(first)<offset*86400000)return "반복 기간에 "+days[row.weekday]+"요일이 포함되어야 합니다.";
  }
  if(exceptions.some(day=>!matches(row,day)))return "기간과 요일에 맞지 않는 예외일을 삭제하거나 반복 설정을 변경해 주세요.";
}

export function validateCalendar(policy:Calendar,limit:number){
  if(!policy.weekly.some(Boolean)&&!policy.special?.some(d=>d.hours))throw Error("운영하는 요일이나 특별 운영일을 선택하세요.");
  if(policy.weekly.some(h=>h&&h.end-h.start<(policy.minimum||policy.interval)))throw Error("요일별 운영 시간이 최소 이용 시간보다 짧습니다.");
  if([...policy.blocks,...(policy.breaks??[])].some(b=>b.start>=b.end))throw Error("휴관·점검 종료 시간은 시작 시간 이후로 입력하세요.");
  for(const [i,row] of (policy.breaks??[]).entries()){
    const error=repeatError(row);
    if(error)throw Error("휴게 시간 "+(i+1)+" · "+error);
  }
  if(policy.maximum<policy.interval||policy.maximum%policy.interval)throw Error("최대 이용 시간은 예약 단위의 배수로 입력하세요.");
  if((policy.minimum??0)>policy.maximum||(policy.minimum??0)%policy.interval)throw Error("최소 이용 시간은 최대 시간 이내의 예약 단위 배수로 입력하세요.");
  if(policy.advance_days>limit)throw Error("기관의 사전 예약 한도는 "+limit+"일입니다.");
  if(!policy.same_day&&!policy.advance_days)throw Error("당일 예약을 제외하려면 사전 예약 기간을 1일 이상으로 설정하세요.");
  if(policy.same_day&&!policy.cutoff)throw Error("당일 예약 마감을 00:00 이후로 설정하세요.");
  if(policy.notice>=(policy.advance_days+1)*1440-(policy.release_at??0))throw Error("신청 마감이 사전 예약 기간보다 깁니다.");
  if(policy.first_day&&policy.last_day&&policy.first_day>policy.last_day)throw Error("운영 시작일과 종료일을 확인하세요.");
  if(policy.closures?.some(c=>c.first>c.last))throw Error("연속 휴관 기간의 날짜를 확인하세요.");
  if(new Set(policy.special?.map(s=>s.day)).size!==(policy.special??[]).length)throw Error("같은 날짜는 특별 운영일로 한 번만 지정하세요.");
}

function Remove({label,remove}:{label:string;remove:()=>void}){
  return <button type="button" className="icon" aria-label={label+" 삭제"} onClick={remove}><Trash2 size={17}/></button>;
}
function OptionalDay({label,value,change}:{label:string;value?:string|null;change:(day:string|null)=>void}){
  return <div className="policy-block">{label}
    <CalendarField key={value??""} name={label} label={label} defaultValue={value??""} onChange={day=>change(day||null)}/>
    {value&&<button type="button" className="link" onClick={()=>change(null)}>{label} 해제</button>}
  </div>;
}

function RepeatPeriod({row,label,patch}:{row:WeeklyBreak;label:string;patch:(change:Partial<WeeklyBreak>)=>void}){
  const {first,last,exceptions=[]}=row;
  const error=repeatError(row);
  const status=first||last?(first||"시작일 제한 없음")+" ~ "+(last||"계속"):"매주 적용";
  return <Section title="반복 기간과 예외일" status={exceptions.length?"예외 "+exceptions.length+"일":first||last?"기간 지정":"매주"}>
    <p>{status} · 예외일에는 이 시간의 제한만 해제합니다.</p>
    <div className="policy-grid">
      <OptionalDay label={label+" 시작일"} value={first} change={first=>patch({first})}/>
      <OptionalDay label={label+" 종료일"} value={last} change={last=>patch({last})}/>
    </div>
    {exceptions.length<100&&<CalendarField name={label+" 예외일"} label={label+" 예외일 추가"} value=""
      available={day=>matches(row,day)&&!exceptions.includes(day)}
      onChange={day=>{if(day)patch({exceptions:[...exceptions,day].sort()});}}/>}
    {exceptions.map(day=><div key={day} className="actions">
      <span className={!matches(row,day)?"error":undefined}>{day} ({days[weekday(day)]})</span>
      <Remove label={label+" 예외일 "+day} remove={()=>patch({exceptions:exceptions.filter(d=>d!==day)})}/>
    </div>)}
    {error&&<p role="alert" className="notice error">{error}</p>}
  </Section>;
}

interface Props { draft:Calendar;limit:number;update:(patch:Partial<Calendar>)=>void;hoursOnly?:boolean }
const intervals=[5,10,15,20,30,45,60,90,120,180,240].map(n=>({value:String(n),label:n+"분"}));
export function CalendarEditor({draft,limit,update,hoursOnly=false}:Props){
  const [epoch,rekey]=useState(0);
  const {breaks=[],closures=[],special=[]}=draft;
  const today=()=>localDate(Date.now()/1000).slice(0,10);
  return <>
      <h3>요일별 운영 시간 <small>한국 시간 · 24시간제</small></h3>
      <p>휴관하는 요일은 선택을 해제하세요. 자정에 닫으면 종료 시간에 24:00을 입력하세요.</p>
      <div className="policy-week">{draft.weekly.map((row,i)=>{
        function replace(h:Hours|null){update({weekly:draft.weekly.map((v,j)=>j===i?h:v)});}
        return <div key={days[i]}>
          <label className="check"><input type="checkbox" checked={!!row} onChange={e=>replace(e.target.checked?hours():null)}/>{days[i]}요일</label>
          {row?<Range label={days[i]+"요일"} row={row} change={replace}/>:<small>휴관</small>}
        </div>;
      })}</div>

    {!hoursOnly&&<>
      <h3>이용 시간과 신청 마감</h3>
      <div className="policy-grid">
        <label>예약 단위<Picker label="예약 단위" value={String(draft.interval)}
          options={intervals} onChange={v=>update({interval:Number(v)})}/></label>
        <label>예약 시작 간격<Picker label="예약 시작 간격" value={String(draft.start_interval??"follow")}
          options={[{value:"follow",label:"예약 단위와 동일"},...intervals]}
          onChange={v=>update({start_interval:v==="follow"?null:Number(v)})}/></label>
        <Numeric label="최소 이용 시간 (분)" max={1440} value={draft.minimum} change={minimum=>update({minimum})}/>
        <Numeric label="최대 이용 시간 (분)" min={1} max={1440} value={draft.maximum} change={maximum=>update({maximum})}/>
        <Numeric label="사전 예약 기간 (일)" max={limit} value={draft.advance_days} change={advance_days=>update({advance_days})}/>
        <label>예약 시작일 접수 시각<Time label="예약 시작일 접수 시각" value={draft.release_at??0} set={release_at=>update({release_at})}/></label>
        <Numeric label="신청 마감 (시작 몇 분 전)" max={525600} value={draft.notice} change={notice=>update({notice})}/>
        <Numeric label="취소 마감 (시작 몇 분 전)" max={525600} value={draft.cancel_notice} change={cancel_notice=>update({cancel_notice})}/>
        {draft.same_day&&<label>당일 예약 마감<Time label="당일 예약 마감" value={draft.cutoff} set={cutoff=>update({cutoff})} end/></label>}
      </div>
      <p>운영 시작부터 {draft.start_interval??draft.interval}분마다 예약을 시작할 수 있고, 이용 시간은 {draft.interval}분씩 늘어납니다.
        {" "}최소 시간이 0이면 예약 단위를 따릅니다. 최대 {limit}일 전부터 신청할 수 있습니다. 마감이 0분이면 시작 전까지 가능합니다.</p>
      <Toggle value={draft.same_day} change={same_day=>update({same_day})}>당일 예약 허용</Toggle>
      <Toggle value={draft.automatic} change={automatic=>update({automatic})}>담당자 승인 없이 즉시 확정</Toggle>
    </>}
      <h3>휴관일과 이용 제한 시간</h3>
      <p>하루 전체를 막으려면 00:00부터 24:00까지로 설정하세요. 사유는 관리자만 볼 수 있습니다.</p>
      {draft.blocks.map((block,i)=>{
        function patch(data:Partial<typeof block>){update({blocks:draft.blocks.map((v,j)=>i===j?{...v,...data}:v)});}
        const label="제한 "+(i+1);
        return <div className="policy-block" key={epoch+"-"+i}>
          <div className="policy-grid">
            <label>제한 날짜<CalendarField name={"block-"+i} label={label+" 날짜"} required defaultValue={block.day} onChange={day=>patch({day})}/></label>
            <label>제한 시간<Range label={label} row={block} change={patch}/></label>
          </div>
          <div className="actions"><input aria-label={label+" 사유"} placeholder="사유 (선택)" value={block.reason} maxLength={80} onChange={e=>patch({reason:e.target.value})}/>
            <button type="button" className="icon" aria-label={label+" 삭제"} onClick={()=>{
              rekey(epoch+1);update({blocks:draft.blocks.filter((_,j)=>i!==j)});
            }}><Trash2 size={17}/></button></div>
        </div>;
      })}
      <button className="btn" type="button" disabled={draft.blocks.length>=240} onClick={()=>{
        update({blocks:[...draft.blocks,{day:localDate(Date.now()/1000).slice(0,10),start:0,end:1440,reason:""}]});
      }}><Plus/>휴관·점검 추가</button>

    <Section title="매주 반복하는 휴게·점검 시간" status={breaks.length+"개"}>
      {breaks.map((row,i)=>{
        function patch(data:Partial<typeof row>){update({breaks:breaks.map((v,j)=>i===j?{...v,...data}:v)});}
        const label="휴게 시간 "+(i+1);
        return <div key={epoch+"-"+i} className="policy-editor"><div className="policy-break">
          <Picker label={label+" 요일"} value={String(row.weekday)} onChange={value=>patch({weekday:Number(value)})}
            options={days.map((v,j)=>({value:String(j),label:v+"요일"}))}/>
          <Range label={label} row={row} change={patch}/>
          <Remove label={label} remove={()=>{rekey(epoch+1);update({breaks:breaks.filter((_,j)=>i!==j)});}}/>
          </div>
          <RepeatPeriod label={label} row={row} patch={patch}/>
        </div>;
      })}
      <button type="button" className="btn" disabled={breaks.length>=56} onClick={()=>update({breaks:[...breaks,{weekday:0,...hours(720,780)}]})}><Plus/>휴게 시간 추가</button>
    </Section>
    <Section title="운영 기간과 연속 휴관" status={closures.length+"개 휴관 기간"}>
      <p>운영 기간을 지정하지 않으면 요일별 시간표가 계속 적용됩니다. 연속 휴관이 특별 운영일보다 우선합니다.</p>
      <div className="policy-grid">
        <OptionalDay label="운영 시작일" value={draft.first_day} change={first_day=>update({first_day})}/>
        <OptionalDay label="운영 종료일" value={draft.last_day} change={last_day=>update({last_day})}/>
      </div>
      {closures.map((row,i)=>{
        const label="연속 휴관 "+(i+1);
        function patch(data:Partial<typeof row>){update({closures:closures.map((v,j)=>i===j?{...v,...data}:v)});}
        return <div key={epoch+"-"+i} className="policy-block">
          <div className="policy-grid">
            <label>휴관 시작일<CalendarField name={"closure-from-"+i} label={label+" 시작일"} required defaultValue={row.first} onChange={first=>patch({first})}/></label>
            <label>휴관 종료일<CalendarField name={"closure-to-"+i} label={label+" 종료일"} required defaultValue={row.last} onChange={last=>patch({last})}/></label>
          </div>
          <div className="actions"><input aria-label={label+" 사유"} placeholder="사유 (관리자만 열람)" value={row.reason??""} maxLength={80} onChange={e=>patch({reason:e.target.value})}/>
          <Remove label={label} remove={()=>{rekey(epoch+1);update({closures:closures.filter((_,j)=>i!==j)});}}/></div>
        </div>;
      })}
      <button type="button" className="btn" disabled={closures.length>=100} onClick={()=>update({closures:[...closures,{first:today(),last:today()}]})}><Plus/>휴관 기간 추가</button>
    </Section>
    <Section title="특정 날짜의 운영 시간" status={special.length+"일"}>
      <p>평소 휴관하는 날을 열거나 다른 시간으로 운영할 수 있습니다. 개별 휴관·점검 시간은 계속 적용됩니다.</p>
      {special.map((row,i)=>{
        const label="특별 운영 "+(i+1);
        function patch(data:Partial<typeof row>){update({special:special.map((v,j)=>i===j?{...v,...data}:v)});}
        return <div className="policy-block" key={epoch+"-"+i}>
          <div className="policy-grid">
            <label>특별 운영일<CalendarField name={"special-day-"+i} label={label+" 날짜"} required defaultValue={row.day} onChange={day=>patch({day})}/></label>
            {row.hours&&<label>운영 시간<Range label={label} row={row.hours} change={hours=>patch({hours})}/></label>}
          </div>
          <div className="actions wrap">
            <Toggle value={!row.hours} change={closed=>patch({hours:closed?null:hours()})}>종일 휴관</Toggle>
            {row.hours&&<Toggle value={row.skip_breaks!==false} change={skip_breaks=>patch({skip_breaks})}>정기 휴게 시간 제외</Toggle>}
            <Remove label={label} remove={()=>{rekey(epoch+1);update({special:special.filter((_,j)=>i!==j)});}}/>
          </div>
        </div>;
      })}
      <button type="button" className="btn" disabled={special.length>=100} onClick={()=>update({special:[...special,{day:today(),hours:hours()}]})}><Plus/>특별 운영일 추가</button>
    </Section>
  </>;
}
