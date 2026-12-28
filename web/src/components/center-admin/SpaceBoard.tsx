"use client";

import { ExcelButton } from "../ExcelButton";
import { useState } from "react";
import { CalendarOff, Plus } from "lucide-react";
import { localDate, query, request, segment, useResource } from "@/lib/api";
import type { Context } from "@/lib/types";
import type { ManagedAsset, RequestState } from "@/lib/applications";
import { enabledSites, SiteChoice } from "../ApplicationSettings";
import { CalendarField } from "../CalendarField";
import { Empty, Loading, Modal, Pill } from "../Shared";
import { Picker } from "../Picker";
import { Blocks } from "./Blocks";
import { Correction } from "./Correction";

interface Visit {
  id:string; starts:number; ends:number; started_at:number|null; finished_at:number|null;
  state:RequestState|"voided"; version:number; resource_id:string; room:string; category:string;
  walk_in:boolean; leader:string|null; planned:number; actual:number; corrections:number; deadline:number|null;
}
const labels:Record<Visit["state"],string>={
  approved:"예약 확정",expired:"미이용",in_use:"이용 중",completed:"이용 종료",voided:"집계 제외",
  pending:"접수",waiting:"대기",canceled:"취소",declined:"반려",
};
const time=(stamp:number)=>localDate(stamp).slice(11);
type Action={kind:"finish"|"cancel"|"correct"; row:Visit};

export function SpaceBoard({ctx}:{ctx:Context}){
  const sites=enabledSites(ctx);
  const [choice,pick]=useState("");
  const site=sites.find(s=>s.id===choice)??sites[0];
  if(!site)return <Empty>이용할 수 있는 지점이 없습니다.</Empty>;
  return <section className="yc-admin">
    <div className="yc-controls">
      <h2>공간 이용 현황</h2>
      {sites.length>1?<SiteChoice sites={sites} value={site.id} choose={pick}/>:<strong>{site.name}</strong>}
    </div>
    <Daily key={site.id} site={site.id} ctx={ctx}/>
  </section>;
}

function Daily({ctx,site}:{ctx:Context;site:string}){
  const [day,pick]=useState(()=>localDate(Date.now()/1000).slice(0,10));
  const [resource,choose]=useState("");
  const [action,ask]=useState<Action>();
  const [creating,create]=useState(false);
  const root="/center/"+segment(site);
  const usage=useResource<Visit[]>(root+"/usage"+query({day}),ctx.revision,15000);
  const rooms=useResource<ManagedAsset[]>("/resources"+query({site_id:site}),ctx.revision,30000);
  const assets=rooms.data?.filter(asset=>asset.kind==="room"&&!asset.archived)??[];
  const selected=assets.some(r=>r.id===resource)?resource:"";
  const rows=(usage.data??[]).filter(r=>!selected||r.resource_id===selected);
  const write=ctx.session.role!=="auditor";
  const owner=ctx.session.role==="owner"&&ctx.session.features.includes("facility_correct");
  const close=()=>ask(undefined);
  const path=action?root+"/usage/"+segment(action.row.id):"";
  return <>
    <div className="surface yc-panel">
      <div className="yc-controls">
        <label>이용일<CalendarField label="공간 이용일" name="day" defaultValue={day} onChange={pick} required/></label>
        <label>공간<Picker label="공간 선택" value={selected} onChange={choose}
          options={[{label:"전체 공간",value:""},...assets.map(r=>({label:r.name,value:r.id}))]}/></label>
        <ExcelButton ctx={ctx} group="usage" site={site} day={day} name={"공간이용-"+day} rows={rows}/>
        <span className="yc-count" aria-live="polite">{rows.length}건 · 이용 중 {rows.filter(row=>row.state==="in_use").length}건</span>
      </div>
      <p className="yc-note">예약은 즉시 확정됩니다. 시작 후 {ctx.session.operations?.release_minutes}분 안에 키오스크에서 방문을 등록해 주세요.</p>
      {(usage.error||rooms.error)&&<p role="alert" className="notice error">{usage.error||rooms.error}</p>}
      {!usage.data?(usage.error?null:<Loading/>):!rows.length?<Empty>선택한 날짜의 예약이나 현장 이용 기록이 없습니다.</Empty>:
        <div className="table-scroll" tabIndex={0} role="region" aria-label="공간 이용 기록"><table className="record-list">
          <thead><tr><th>공간</th><th>접수</th><th>대표자</th><th>예약 시간</th><th>실제 이용</th><th>예정 / 실제</th><th>상태</th>{write&&<th>관리</th>}</tr></thead>
          <tbody>{rows.map(row=><tr key={row.id}>
            <th scope="row">{row.room}<small>{row.category}</small></th>
            <td data-label="접수">{row.walk_in?"현장":"예약"}</td>
            <td data-label="대표자">{row.leader??"—"}</td><td data-label="예약 시간">{row.walk_in?"—":time(row.starts)+" ~ "+time(row.ends)}</td>
            <td data-label="실제 이용">{row.started_at?time(row.started_at)+" ~ "+(row.finished_at?time(row.finished_at):"진행 중"):"—"}</td>
            <td data-label="예정 / 실제">{row.walk_in?"—":row.planned} / {row.actual}명</td>
            <td data-label="상태"><Pill tone={row.state==="in_use"?"good":""}>{labels[row.state]}</Pill>
              {row.corrections>0&&<small>수정 {row.corrections}회</small>}
              {row.state==="approved"&&row.deadline&&<small>{time(row.deadline)} 미이용 전환</small>}</td>
            {write&&<td data-label="관리">
              {row.state==="approved"?<button type="button" className="link negative" onClick={()=>ask({kind:"cancel",row})}>예약 취소</button>:
                row.state==="in_use"?<button type="button" className="link" onClick={()=>ask({kind:"finish",row})}>이용 종료</button>:
                owner&&(row.state==="completed"||row.state==="voided")?<button type="button" className="link" onClick={()=>ask({kind:"correct",row})}>실적 수정</button>:"—"}
            </td>}
          </tr>)}</tbody>
        </table></div>}
    </div>
    {ctx.session.features.includes("facility_blocks")&&<div className="surface yc-panel">
      <div className="yc-controls"><h3><CalendarOff size={19} aria-hidden/>이용불가 일정</h3>
      {write&&<button type="button" className="btn" disabled={!assets.length} onClick={()=>create(true)}><Plus/>일정 추가</button>}</div>
      <p className="yc-note">현재 진행 중이거나 앞으로 예정된 일정입니다. 등록한 시간에는 온라인 예약과 키오스크 현장 이용이 모두 제한됩니다.</p>
      <Blocks root={root} site={site} ctx={ctx} rooms={assets} selected={selected} creating={creating} close={()=>create(false)}/>
    </div>}
    {action?.kind==="correct"?<Correction ctx={ctx} path={path} rooms={assets} close={close}/>:
      action&&<Modal title={action.kind==="finish"?"공간 이용을 종료할까요?":"확정된 예약을 취소할까요?"} close={close}
        save={action.kind==="finish"?"이용 종료":"예약 취소"} danger={action.kind==="cancel"} onSave={async()=>{
          if(action.kind==="finish")await request(path+"/finish","POST",{},ctx.session.csrf);
          else await request("/applications/"+segment(site)+"/"+segment(action.row.id)+"/action","POST",
            {action:"cancel",version:action.row.version},ctx.session.csrf);
          close();ctx.refresh(action.kind==="finish"?"공간 이용을 종료했습니다.":"예약을 취소했습니다.");
        }}>
        <strong>{action.row.room} · {day} · {time(action.row.starts)} ~ {time(action.row.ends)}</strong>
        <p>{action.kind==="finish"?"실제 종료 시각을 기록하고 공간을 비웁니다.":"이 시간에 다른 회원이 예약하거나 현장에서 이용할 수 있습니다."}</p>
      </Modal>}
  </>;
}
