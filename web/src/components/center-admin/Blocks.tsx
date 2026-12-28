"use client";

import { ExcelButton } from "../ExcelButton";
import {useState} from "react";
import { CalendarOff, Plus } from "lucide-react";
import { koreanTime, localDate, request, segment, textField, useResource } from "@/lib/api";
import type { Context } from "@/lib/types";
import type { ManagedAsset } from "@/lib/applications";
import { CalendarField } from "../CalendarField";
import { Picker } from "../Picker";
import { Empty, Loading, Modal } from "../Shared";

const reasons={club:"동아리",festival:"축제",rental:"대관",closed:"휴관·정비"};
interface Block {
  id:string; resource_id:string; name:string; starts:number; ends:number; reason:keyof typeof reasons; detail:string;
}
type Props={root:string;site:string;ctx:Context;rooms:ManagedAsset[];selected:string};
const stamp=(value:number)=>localDate(value).replace("T"," ");

export function Blocks({root,site,ctx,rooms,selected}:Props){
  const [creating,create]=useState(false);
  const [remove,ask]=useState<Block>();
  const data=useResource<Block[]>(root+"/blocks",ctx.revision,30000);
  const blocks=data.data?.filter(b=>!selected||b.resource_id===selected);
  return <>
    <div className="yc-controls">
      <h3><CalendarOff size={19} aria-hidden/>이용불가 일정</h3>
      <div className="export-actions">
        {Boolean(blocks?.length)&&<ExcelButton ctx={ctx} group="blocks" rows={blocks} name="이용불가일정" site={site}/>}
        {ctx.session.role!=="auditor"&&<button type="button" className="btn" disabled={!rooms.length} onClick={()=>create(true)}><Plus/>일정 추가</button>}
      </div>
    </div>
    <p className="yc-note">현재 진행 중이거나 앞으로 예정된 일정입니다. 등록한 시간에는 온라인 예약과 키오스크 현장 이용이 모두 제한됩니다.</p>
    {!blocks?<Loading error={data.error}/>:!blocks.length?<Empty>등록된 이용불가 일정이 없습니다.</Empty>:
      <ul className="yc-blocks">{blocks.map(b=><li key={b.id}>
        <div><strong>{b.name} · {reasons[b.reason]}</strong>{b.detail&&<small>{b.detail}</small>}</div>
        <span>{stamp(b.starts)} ~ {stamp(b.ends)}</span>
        {ctx.session.role!=="auditor"&&<button type="button" className="link" onClick={()=>ask(b)}>해제</button>}
      </li>)}</ul>}
    {creating&&<CreateBlock root={root} rooms={rooms} selected={selected} ctx={ctx} close={()=>create(false)}/>}
    {remove&&<Modal title="이용불가 일정을 해제할까요?" close={()=>ask(undefined)} save="해제" onSave={async()=>{
      await request(root+"/blocks/"+segment(remove.id),"DELETE",undefined,ctx.session.csrf);
      ask(undefined);ctx.refresh("이용불가 일정을 해제했습니다.");
    }}>
      <strong>{remove.name} · {reasons[remove.reason]}</strong>
      <p>{stamp(remove.starts)} ~ {stamp(remove.ends)}</p>
      <p>운영 시간 안에 있는 빈 시간대가 다시 열립니다.</p>
    </Modal>}
  </>;
}

function CreateBlock({root,rooms,selected,ctx,close}:Omit<Props,"site"> & {close:()=>void}){
  const [id,choose]=useState(selected||rooms[0]?.id||"");
  const [reason,pick]=useState("club");
  const [start]=useState(()=>Math.floor(Date.now()/3600000)*3600+3600);
  return <Modal title="이용불가 일정 추가" close={close} save="일정 등록" onSave={async data=>{
    const starts=koreanTime(textField(data,"starts")),ends=koreanTime(textField(data,"ends"));
    if(!id||!rooms.some(r=>r.id===id))throw Error("현재 운영하는 공간을 다시 선택하세요.");
    if(!starts||!ends||starts>=ends||ends<=Date.now()/1000)throw Error("이용불가 시작과 종료 일시를 확인해 주세요.");
    await request(root+"/blocks","POST",{resource_id:id,starts,ends,reason,detail:textField(data,"detail")},ctx.session.csrf);
    close();ctx.refresh("이용불가 일정을 등록했습니다.");
  }}>
    <label>공간<Picker label="이용불가 공간" value={id} onChange={choose} options={rooms.map(r=>({value:r.id,label:r.name}))}/></label>
    <label>구분<Picker label="이용불가 구분" value={reason} onChange={pick} options={Object.entries(reasons).map(([value,label])=>({value,label}))}/></label>
    <label>시작 일시<CalendarField name="starts" label="이용불가 시작" defaultValue={localDate(start)} timed required/></label>
    <label>종료 일시<CalendarField name="ends" label="이용불가 종료" defaultValue={localDate(start+3600)} timed required/></label>
    <label>세부 내용 (선택)<input name="detail" maxLength={80} placeholder="행사명 등 관리용 메모"/></label>
    <p>기존 예약이나 다른 이용불가 일정과 겹치는 경우 등록할 수 없습니다.</p>
  </Modal>;
}
