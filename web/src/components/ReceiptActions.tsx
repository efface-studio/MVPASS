"use client";

import { useState, type ReactNode } from "react";
import { receiptAt } from "./useReceiptClock";
import { serviceSeconds } from "./useServiceTime";
import { createPortal } from "react-dom";
import { koreanTime, localDate, textField } from "@/lib/api";
import { applicationKinds, requestTimes, type Receipt } from "@/lib/applications";
import type { LoadSlots } from "@/lib/booking";
import { won } from "@/lib/conditions";
import { BookingSlots } from "./BookingSlots";
import { RoomPartyFields } from "./RoomPartyFields";
import { readRoster } from "@/lib/roomParty";
import { Modal } from "./Shared";

type Action="roster"|"change"|"extend"|"start"|"finish";
type Adjustment={version:number;action:Action;roster?:ReturnType<typeof readRoster>;quantity?:number;starts?:number;ends?:number};
interface Props {
  entry:Receipt;staff?:boolean;now:number;
  load:LoadSlots;
  send:(data:Adjustment)=>Promise<Receipt>;
  done:(row:Receipt)=>void;
}
const stamp=(n:number)=>localDate(n).replace("T"," ");
export function ReceiptPolicy({row}:{row:Receipt}){
  if(row.event_id)return null;
  const open=row.state==="approved"||row.state==="pending";
  return <>
    {row.returns&&Object.entries(row.returns).map(([key,p])=><div key={key}>
      <dt>{key==="main"?"반납 현황":"연계 물품"}</dt>
      <dd>{p.remaining>0&&<strong>미반납 {p.remaining}개 · </strong>}정상 반납 {p.normal}개
        {!!(p.damaged||p.missing)&&<small>점검 중 {p.damaged}개 · 분실 {p.missing}개</small>}
      </dd>
    </div>)}
    {row.quote&&<>
      <div><dt>예상 이용료</dt><dd>{won(row.quote.amount)}{row.quote.base>row.quote.amount&&" · "+won(row.quote.base-row.quote.amount)+" 감면"}</dd></div>
      {row.quote.deposit>0&&<div><dt>보증금</dt><dd>{won(row.quote.deposit)}</dd></div>}
    </>}
    {open&&row.cancel_allowed===false?<div><dt>직접 취소</dt><dd>담당자에게 문의하세요.</dd></div>:
      row.cancel_until&&<div><dt>취소 마감</dt><dd>{stamp(row.cancel_until)} 전까지</dd></div>}
    {open&&row.roster_until&&<div><dt>명단 변경</dt><dd>{stamp(row.roster_until)} 전까지 직접 변경</dd></div>}
    {open&&row.change_until&&<div><dt>변경 마감</dt><dd>{stamp(row.change_until)} 전까지 · 남은 {row.changes_left}회</dd></div>}
    {open&&row.start_from&&row.start_from!==row.starts&&<div><dt>이용 시작 가능</dt><dd>{stamp(row.start_from)}부터</dd></div>}
    {open&&row.deadline&&(!row.rental||row.state==="pending")&&<div><dt>{row.state==="pending"?"승인 기한":"입실 기한"}</dt><dd>{stamp(row.deadline)}까지</dd></div>}
    {!!row.extensions_left&&<div><dt>연장 가능</dt><dd>회당 {row.extension_minutes}분 · 남은 {row.extensions_left}회
      {!!row.extension_window&&" · 종료 "+row.extension_window+"분 전부터"}{!row.self_extend&&" · 담당자에게 요청"}</dd></div>}
    {row.instructions&&<div><dt>이용 안내</dt><dd className="policy-terms">{row.instructions}</dd></div>}
  </>;
}

export function CancelReceipt({row,now,close,submit,children}:{
  row:Receipt;now:number;close:()=>void;submit:()=>Promise<void>;children:ReactNode;
}){
  const {canCancel,reason}=receiptAt(row,now);
  return <Modal title={canCancel?"신청을 취소할까요?":"취소 기한이 지났어요"} close={close}
    danger save="신청 취소" onSave={canCancel?async()=>{
      const current=receiptAt(row,serviceSeconds());
      if(!current.canCancel)throw Error(current.reason);
      await submit();
    }:undefined}>
    {canCancel?children:<p role="status">{reason}</p>}
  </Modal>;
}

function AdjustmentDialog({entry:r,staff,action,title,load,send,done,close}:Props&{action:Action;title:string;close:()=>void}){
  const [quantity,change]=useState(r.quantity);
  const [time,setTime]=useState(!!r.change_time&&!r.change_quantity);
  const type=applicationKinds[r.kind];
  return <Modal title={title} save={title} close={close} onSave={async form=>{
    if(!available(r,serviceSeconds(),staff).includes(action))throw Error("이용 기한이 지났습니다. 신청 상태를 다시 확인해 주세요.");
    if(!r.version)throw Error("신청을 다시 불러와 주세요.");
    const body:Adjustment={version:r.version,action};
    if(action==="roster")body.roster=readRoster(form,r.quantity);
    if(action==="change"){
      if(time&&!form.has("ends"))throw Error("예약 가능한 시작·종료 시간을 선택하세요.");
      body.starts=time?koreanTime(textField(form,"starts")):r.starts;
      body.ends=time?koreanTime(textField(form,"ends")):r.ends;
      body.quantity=quantity;
    }
    const result=await send(body);
    close();done(result);
  }}>
    <strong>{r.resource_name} · {r.returns?.main.remaining??r.quantity}{type.unit}</strong>
    {action==="finish"&&r.returns?.linked&&<strong>{r.rental?.linked_name} · {r.returns.linked.remaining}개</strong>}
    <p>{requestTimes(r)}</p>
    {action==="roster"&&<>
      <p>기존 명단 전체를 교체합니다. 인원수는 유지되며 동반 회원은 새 참여 번호가 필요합니다.</p>
      <RoomPartyFields policy={r.roster} quantity={r.quantity}/>
    </>}
    {action==="change"&&<>
      {r.change_quantity&&<label>{type.units}<input min={1} max={100000} type="number" inputMode="numeric" required
        defaultValue={quantity} onChange={e=>change(Number(e.target.value))}/></label>}
      {r.change_time&&r.change_quantity&&<label className="check"><input type="checkbox" checked={time}
        onChange={e=>setTime(e.target.checked)}/>이용 시간도 변경</label>}
      {time&&r.resource_id&&r.kind!=="visitor"&&<BookingSlots channel={staff?"admin":"public"} key={quantity} resource={r.resource_id} kind={r.kind} quantity={quantity} load={load} linked={r.linked_id??undefined}/>}
      <p>변경하면 현재 이용 조건에 따라 예상 요금과 가능 수량을 다시 확인합니다.{r.review_changes&&" 담당자가 승인해야 확정됩니다."}</p>
    </>}
    {action==="extend"&&<p>{r.extension_minutes}분 연장하면 종료 시각은 {stamp(r.ends+(r.extension_minutes??0)*60)}입니다. 시간에 따른 요금이 추가될 수 있습니다.</p>}
    {action==="start"&&<p>{r.kind==="room"?"장소에 도착하셨나요?":"물품을 모두 받으셨나요?"} 확인하면 이용이 시작됩니다.</p>}
    {action==="finish"&&<p>{r.kind==="room"?"정리를 마치고 퇴실하셨나요?":"물품을 반납 장소에 모두 돌려놓으셨나요?"} 처리 후에는 되돌릴 수 없습니다.</p>}
  </Modal>;
}

function available(r:Receipt,now:number,staff=false){
  const start=r.start_from??r.starts;
  const extend=r.ends-(r.extension_window??0)*60;
  const before=Math.min(r.change_until??r.starts,r.cancel_until??r.starts);
  if(receiptAt(r,now).entry.state==="expired")return [];
  const options:Action[]=[];
  if(r.roster&&r.roster_until&&(staff?r.starts:r.roster_until)>now&&(r.state==="pending"||r.state==="approved"))options.push("roster");
  if((r.change_time||r.change_quantity)&&before>now)options.push("change");
  if(r.extensions_left&&(staff||r.self_extend)&&now<r.ends&&(!r.extension_window||now>=extend))options.push("extend");
  if(!staff&&r.self_start&&now>=start&&now<(r.deadline??r.ends))options.push("start");
  if(!staff&&r.self_finish)options.push("finish");
  return options;
}

export function ReceiptActions(props:Props){
  const {entry:r,staff,now}=props;
  const [action,open]=useState<Action>();
  if(!r.resource_id||r.event_id||!r.version)return null;
  const labels={roster:"동반자 변경",change:"예약 변경",extend:"이용 연장",start:r.kind==="room"?"입실 확인":"수령 확인",finish:r.kind==="room"?"퇴실 확인":"반납 확인"};
  const options=available(r,now,staff);
  if(!options.length&&!action)return null;
  return <div className="actions wrap">
    {options.map(key=><button type="button" className="btn" key={key} onClick={()=>open(key)}>{labels[key]}</button>)}
    {action&&createPortal(options.includes(action)?
      <AdjustmentDialog {...props} action={action} title={labels[action]} close={()=>open(undefined)}/>:
      <Modal title={labels[action]} close={()=>open(undefined)}><p role="status">이용 기한이 지났습니다. 신청 상태를 다시 확인해 주세요.</p></Modal>,
      document.body)}
  </div>;
}
