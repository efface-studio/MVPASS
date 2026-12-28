"use client";

import { ExcelButton } from "./ExcelButton";
import { useState } from "react";
import { Settings2 } from "lucide-react";
import { localDate, query, request, useResource } from "@/lib/api";
import { can } from "@/lib/features";
import type { Context } from "@/lib/types";
import type { Portal } from "@/lib/applications";
import { Empty, Loading, Modal, Pill } from "./Shared";
import { enabledSites, SiteChoice } from "./ApplicationSettings";

interface Settings {
  member_visits:boolean;
  guest_visits:boolean;
  groups:boolean;
  event_attendance:boolean;
  demographics:boolean;
  max_party:number;
  capacity:number;
  duration:number;
}
interface Config {revision:number;settings:Settings;columns:string[]}
interface Visit {
  id:string; device:string; member:boolean; entered:number; expires:number; departed:number|null;
  event:string|null; distribution:number[]|null; headcount:number;
}
interface Counts {items:Visit[];current:number;arrivals:number;participants:number;now:number;more:boolean}

const clock=(time:number)=>localDate(time).replace("T"," ").slice(5);
function SettingsForm({ctx,site,config,close}:{ctx:Context;site:string;config:Config;close:()=>void}) {
  const initial=config.settings;
  const [groups,setGroups]=useState(initial.groups);
  const member=can(ctx.session,"kiosk_login","qr");
  const events=can(ctx.session,"visitor");
  return <Modal title="현장 입퇴장 설정" close={close} save="설정 저장" onSave={async values=>{
    const settings:Settings={
      groups, member_visits:member&&values.has("member"), guest_visits:values.has("guest"),
      demographics:values.has("demographics"), event_attendance:events&&values.has("attend"),
      capacity:Number(values.get("capacity")), max_party:groups?Number(values.get("party")):initial.max_party,
      duration:Number(values.get("duration")),
    };
    await request("/desk-settings/"+site,"PUT",{settings,revision:config.revision},ctx.session.csrf);
    close();ctx.refresh("현장 입퇴장 설정을 저장했습니다.");
  }}>
    <p>{ctx.sites.find(row=>row.id===site)?.name} · 새로 접수하는 입장부터 적용합니다. 일반 출석과 별도로 기록합니다.</p>
    <fieldset className="desk-options"><legend>받을 입장 유형</legend>
      <label className="check"><input type="checkbox" name="member" defaultChecked={member&&initial.member_visits} disabled={!member}/>회원 입장</label>
      <p>{member?"회원 로그인 또는 QR로 입장하고 퇴장합니다.":"키오스크 로그인이나 QR 출석을 사용해야 합니다."}</p>
      <label className="check"><input type="checkbox" name="guest" defaultChecked={initial.guest_visits}/>비회원 1인 입장</label>
      <label className="check"><input type="checkbox" checked={groups} onChange={e=>setGroups(e.target.checked)}/>비회원 단체 입장</label>
      {groups&&<label>단체당 최대 인원 (명)<input name="party" type="number" min="2" max="1000" required defaultValue={initial.max_party}/></label>}
      <p>비회원은 이름과 연락처 없이 입장합니다. 접수번호 하나로 일행이 함께 퇴장합니다.</p>
    </fieldset>
    <fieldset className="desk-options"><legend>정원과 자동 퇴장</legend>
      <label>동시 입장 정원 (명)<input name="capacity" type="number" min="0" max="100000" required defaultValue={initial.capacity}/></label>
      <p>0명은 제한 없음입니다. 행사 참가자는 각 행사 정원으로 관리합니다.</p>
      <label>입장 후 자동 퇴장 시간 (분)<input name="duration" type="number" min="5" max="1440" required defaultValue={initial.duration}/></label>
    </fieldset>
    <fieldset className="desk-options"><legend>추가 선택</legend>
      {events&&<><label className="check"><input type="checkbox" name="attend" defaultChecked={initial.event_attendance}/>행사 신청자가 직접 참석 확인</label>
        <p>행사 진행 중 본인의 신청 내역에서 참석 처리합니다. 명단 없이 인원만 받는 설정은 행사 관리에서 선택하세요.</p></>}
      <label className="check"><input type="checkbox" name="demographics" defaultChecked={initial.demographics}/>연령대·성별 인원 선택 입력</label>
      <p>비회원 입장과 행사 인원 접수에만 표시합니다. 연령대와 성별을 입력할 때는 전체 인원과 합계가 같아야 합니다.</p>
    </fieldset>
  </Modal>;
}

function Ledger({site,ctx}:{site:string;ctx:Context}){
  const [active,filter]=useState(true);
  const [offset,skip]=useState(0);
  const [editing,edit]=useState(false);
  const [leaving,leave]=useState<Visit>();
  const canEdit=ctx.session.role!=="auditor";
  const config=useResource<Config>("/desk-settings/"+site,ctx.revision);
  const portal=useResource<Portal>("/portals/"+site,ctx.revision);
  const {data,error}=useResource<Counts>("/desk-visits/"+site+query({active:String(active),offset}),ctx.revision,15000);
  const settings=config.data?.settings;
  return <>
    <div className="export-row">
      {portal.data&&<Pill tone={portal.data.kiosk_enabled?"good":"warn"}>{portal.data.kiosk_enabled?"키오스크 접수 중":"키오스크 접수 꺼짐"}</Pill>}
      <div className="export-actions">
        <ExcelButton ctx={ctx} name="현장입퇴장" path={"/desk-visits/"+site+query({active:String(active),excel:"true"})}/>
        {canEdit&&<button type="button" className="btn" disabled={!config.data} onClick={()=>edit(true)}><Settings2/>입퇴장 설정</button>}
      </div>
    </div>
    {(config.error||portal.error)&&<p className="notice error" role="alert">{config.error||portal.error}</p>}
    {portal.data&&!portal.data.kiosk_enabled&&canEdit&&<p className="notice">접수 설정에서 이 사업장의 키오스크 현장 신청을 켜면 단말에 반영됩니다.</p>}
    {settings&&!settings.member_visits&&!settings.guest_visits&&!settings.groups&&<p className="notice">현재 일반 입장을 받지 않습니다. 입퇴장 설정에서 회원, 비회원 또는 단체 입장을 선택하세요.</p>}
    {data?<div className="desk-ledger">
      <dl className="desk-summary">
        <div><dt>현재 이용 인원</dt><dd>{data.current.toLocaleString()}명{settings?.capacity?<small> / {settings.capacity.toLocaleString()}명</small>:null}</dd></div>
        <div><dt>오늘 입장 인원</dt><dd>{data.arrivals.toLocaleString()}명</dd></div>
        {can(ctx.session,"visitor")&&<div><dt>오늘 행사 인원 접수</dt><dd>{data.participants.toLocaleString()}명</dd></div>}
      </dl>
      <div className="actions wrap" role="group" aria-label="입장 기록 필터">
        {[true,false].map(value=><button key={String(value)} className="btn" type="button" aria-pressed={active===value}
          onClick={()=>{filter(value);skip(0);}}>{value?"이용 중":"전체 내역"}</button>)}
      </div>
      {data.items.length?<div className="table-scroll" role="region" aria-label="현장 접수 내역" tabIndex={0}>
        <table className="record-list"><thead><tr><th>접수 일시</th><th>접수 유형</th><th>인원</th><th>키오스크</th><th>퇴장 시각</th><th>상태</th>{canEdit&&<th>처리</th>}</tr></thead>
        <tbody>{data.items.map(row=>{
          const open=!row.departed&&row.expires>data.now;
          return <tr key={row.id}>
            <td data-label="접수 일시">{clock(row.entered)}</td>
            <td data-label="접수 유형">{row.event??(row.member?"회원":row.headcount>1?"비회원 단체":"비회원")}</td>
            <td data-label="인원">{row.headcount}명{row.distribution&&<details><summary>인원 구성</summary>
              {row.distribution.map((n,i)=>n>0&&<small key={i}>{config.data?.columns[i]} {n}명</small>)}
            </details>}</td>
            <td data-label="키오스크">{row.device}</td>
            <td data-label="퇴장 시각">{row.event?"행사 참석":clock(row.departed??row.expires)}{open&&<small>자동 퇴장 예정</small>}</td>
            <td data-label="상태"><Pill tone={open?"good":""}>{row.event?"참석":open?"이용 중":row.departed?"퇴장":"자동 퇴장"}</Pill></td>
            {canEdit&&<td data-label="처리">{open&&<button type="button" className="link" onClick={()=>leave(row)}>퇴장 처리</button>}</td>}
          </tr>;
        })}</tbody></table>
      </div>:<Empty>{active?"현재 이용 중인 입장 기록이 없습니다.":"현장 접수 내역이 없습니다."}</Empty>}
      {(offset>0||data.more)&&<div className="actions"><button type="button" className="btn" disabled={!offset} onClick={()=>skip(offset-30)}>이전</button>
        <button type="button" className="btn" disabled={!data.more} onClick={()=>skip(offset+30)}>다음</button></div>}
    </div>:<Loading shape="list" error={error}/>}
    {editing&&config.data&&<SettingsForm ctx={ctx} site={site} config={config.data} close={()=>edit(false)}/>}
    {leaving&&<Modal title="퇴장 확인" close={()=>leave(undefined)} save="퇴장 처리" onSave={async()=>{
      await request("/desk-visits/"+site+"/"+leaving.id+"/leave","POST",{},ctx.session.csrf);
      leave(undefined);ctx.refresh("퇴장 처리를 마쳤습니다.");
    }}><p>{leaving.device}에서 {clock(leaving.entered)}에 입장한 {leaving.headcount}명을 모두 퇴장 처리합니다.</p></Modal>}
  </>;
}

export function FrontDesk({ctx}:{ctx:Context}) {
  const sites=enabledSites(ctx);
  const [site,choose]=useState(sites[0]?.id??"");
  if(!site)return <Empty>활성 사업장을 선택하세요.</Empty>;
  return <section className="surface request-list front-desk" aria-label="현장 입퇴장">
    <SiteChoice sites={sites} value={site} choose={choose}/>
    <Ledger site={site} key={site} ctx={ctx}/>
  </section>;
}
