"use client";

import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { koreanTime, localDate, request, stamp, textField, useResource } from "@/lib/api";
import type { Context } from "@/lib/types";
import type { ManagedAsset } from "@/lib/applications";
import { Picker } from "../Picker";
import { CalendarField } from "../CalendarField";
import { Loading, Modal } from "../Shared";

const age={infant:"유아",primary:"초등",middle:"중등",high:"고등",youth:"후기",adult:"성인",unknown:"미확인"};
function ageLabel(band:keyof typeof age,limits:number[]){
  const index=Object.keys(age).indexOf(band);
  if(band==="unknown")return "미확인";
  const lower=limits[index-1],upper=limits[index];
  if(lower===undefined)return upper+"세 이하";
  if(upper===undefined)return (lower+1)+"세 이상";
  return (lower+1)+"~"+upper+"세";
}
interface Counted { key:string; leader:boolean; age_band:keyof typeof age; gender:string; resident:boolean }
interface Participant extends Counted { name:string; number:string }
interface RecordData {
  resource_id:string; room:string; category:string; voided:boolean; version:number;
  started_at:number; finished_at:number; attendees:Counted[];
}
interface Review extends RecordData {
  area:string;
  age_limits:number[];
  attendees:Participant[];
  history:{id:string;changed_at:number;reason:string;before:RecordData;after:RecordData}[];
}
interface Props {ctx:Context;path:string;rooms:ManagedAsset[];close:()=>void}
type Selection={id:string;original?:Participant};

function Summary({value}:{value:RecordData}){
  return value.voided?<>집계 제외</>:<>
    {value.room} · {localDate(value.started_at).replace("T"," ")} ~ {stamp(value.finished_at,false)} · {value.attendees.length}명
  </>;
}

function preservedTime(data:FormData,name:string,original:number){
  const value=textField(data,name);
  return value===localDate(original)?original:koreanTime(value);
}

export function Correction(props:Props){
  // Read only when opened. A concurrent change is checked against the original
  // version at save time, never silently rebased onto a newer roster.
  const detail=useResource<Review>(props.path,0);
  if(!detail.data)return <Modal title="실적 수정" close={props.close}><Loading shape="detail" error={detail.error}/></Modal>;
  return <Editor {...props} data={detail.data}/>;
}

function Editor({data,path,ctx,rooms,close}:Props&{data:Review}){
  const [resource,choose]=useState(data.resource_id);
  const [voiding,exclude]=useState(false);
  const [rows,update]=useState<Selection[]>(()=>data.attendees.map(original=>({id:original.key,original})));
  const counter=useRef(0);
  const choices=[{label:data.room,value:data.resource_id},...rooms.filter(r=>r.id!==data.resource_id).map(r=>({label:r.name,value:r.id}))];
  const [leader,lead]=useState(rows[0]?.id);
  const first=rows.find(r=>r.id===leader)??rows[0];
  function add(){
    const id="new-"+(++counter.current);
    update(list=>[...list,{id}]);
  }
  return <Modal title={data.voided?"집계 제외된 실적 복원":"시설 이용 실적 수정"} close={close}
    danger={voiding} save={voiding?"집계에서 제외":data.voided?"실적 복원":"수정 저장"} onSave={async form=>{
      const reason=textField(form,"reason");
      if(!reason)throw Error("수정한 사유를 입력해 주세요.");
      if(!voiding&&!first)throw Error("실제 이용자를 한 명 이상 추가해 주세요.");
      const attendees=!voiding&&first?[first,...rows.filter(row=>row!==first)].map(row=>{
        if(row.original)return {key:row.original.key};
        return {number:textField(form,row.id+"-number"),name:textField(form,row.id+"-name")};
      }):[];
      await request(path+"/correction","POST",{
        version:data.version,resource_id:voiding?data.resource_id:resource,
        started_at:voiding?data.started_at:preservedTime(form,"started_at",data.started_at),
        finished_at:voiding?data.finished_at:preservedTime(form,"finished_at",data.finished_at),
        attendees,reason,void:voiding,
      },ctx.session.csrf);
      close();ctx.refresh("시설 실적과 집계 내역을 갱신했습니다.");
    }}>
    <strong>현재 기록 · <Summary value={data}/></strong>
    {data.voided?<p>공간과 시각을 확인하고 실제 이용자 전원을 다시 입력하세요.</p>:
      <label className="check"><input type="checkbox" checked={voiding} onChange={e=>exclude(e.target.checked)}/>잘못 등록된 이용 건을 집계에서 제외</label>}
    {voiding?<p className="notice">이 건 전체를 통계에서 제외합니다. 수정 내역은 보관되며 복원 시 실제 이용자를 다시 입력해야 합니다.</p>:<>
      <label>실제 이용 공간<Picker label="실제 이용 공간" value={resource} options={choices} onChange={choose}/></label>
      <label>이용 시작<CalendarField name="started_at" label="실제 시작 일시" defaultValue={localDate(data.started_at)} timed required/></label>
      <label>이용 종료<CalendarField name="finished_at" label="실제 종료 일시" defaultValue={localDate(data.finished_at)} timed required/></label>
      <fieldset className="yc-roster">
        <legend>실제 이용자 {rows.length}명</legend>
        {rows.map(({id,original},i)=><div key={id}>
          <label className="check"><input name="leader" type="radio" value={id} checked={first?.id===id} onChange={()=>lead(id)} aria-label={(i+1)+"번 이용자 대표 지정"}/>대표</label>
          {original?<div>
            <strong>{original.name} · {original.number||"회원번호 없음"}</strong>
            <small>{ageLabel(original.age_band,data.age_limits)} · {original.gender} · {original.resident?data.area:"타 지역"}</small>
          </div>:<div className="yc-pair">
            <label>이름<input name={id+"-name"} autoComplete="off" required maxLength={80}/></label>
            <label>회원번호<input name={id+"-number"} autoComplete="off" inputMode="numeric" pattern="[0-9]{8}" required maxLength={8}/></label>
          </div>}
          <button type="button" className="icon" aria-label={(i+1)+"번 이용자 제외"} onClick={()=>update(list=>list.filter(r=>r.id!==id))}><X size={18}/></button>
        </div>)}
        <button type="button" className="link" onClick={add} disabled={rows.length>=501}><Plus size={18}/>실제 이용자 추가</button>
      </fieldset>
    </>}
    <label>수정 사유<input required name="reason" autoComplete="off" maxLength={80} placeholder="개인정보 없이 사유만 작성하세요."/></label>
    <p>수정 전후와 담당자, 시각, 사유를 기록하고 실적을 다시 집계합니다.</p>
    {data.history.length>0&&<details className="yc-audit">
      <summary>수정 이력 {data.history.length}건</summary>
      {data.history.map(h=><div key={h.id}>
        <strong>{stamp(h.changed_at)} · {h.reason}</strong>
        <small>수정 전 · <Summary value={h.before}/></small>
        <small>수정 후 · <Summary value={h.after}/></small>
        <small>추가 {h.after.attendees.filter(a=>!h.before.attendees.some(b=>b.key===a.key)).length}명 ·
          제외 {h.before.attendees.filter(b=>!h.after.attendees.some(a=>a.key===b.key)).length}명</small>
      </div>)}
    </details>}
  </Modal>;
}
