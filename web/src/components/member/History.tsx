"use client";

import { useEffect, useState } from "react";
import { ChevronDown, RefreshCw, SlidersHorizontal } from "lucide-react";
import { localDate, request, useResource } from "@/lib/api";
import { applicationStatus, type Receipt } from "@/lib/applications";
import { ScheduleActions } from "./ScheduleActions";
import { ReceiptActions } from "../ReceiptActions";
import { ReceiptFacts } from "../ApplicationForm";
import { Modal, Pager, Pill } from "../Shared";
import { Picker } from "../Picker";
import type { Member } from "./Account";
import { EmptyResults, PortalLoading, SearchBox, serviceName, useDirectorySearch } from "./Portal";

const periods=[
  {value:"all",label:"전체"},
  {value:"open",label:"진행 중"},
  {value:"past",label:"지난 이용"},
  {value:"canceled",label:"취소·반려"},
];

export function History({member,revision,refresh}:{member:Member;revision:number;refresh:()=>void}){
  const kinds=member.history_kinds??member.kinds;
  const [selected,cancel]=useState<Receipt>();
  const [filters,show]=useState(false);
  const [period,choose]=useState("all");
  const [kind,select]=useState("");
  const typeOptions=[{value:"",label:"전체 종류"},...kinds.map(k=>({value:k,label:serviceName(k,member)}))];
  const {value,change,query,offset,move,waiting}=useDirectorySearch();
  const params=new URLSearchParams({offset:String(offset),group:period});
  if(kind)params.set("kind",kind);
  if(query)params.set("search",query);
  const path="/applications?"+params;
  const {data,error}=useResource<{items:Receipt[];total:number}>(path,revision,0,"member");
  const [now,tick]=useState(()=>Date.now()/1000);
  useEffect(()=>{
    if(!data)return;
    const next=Math.min(...data.items.map(row=>row.cancel_until??Infinity).filter(time=>time>now));
    if(!Number.isFinite(next))return;
    const timeout=setTimeout(()=>tick(Date.now()/1000),Math.max(100,Math.min(next*1000-Date.now(),3600000)));
    return ()=>clearTimeout(timeout);
  },[data,now]);
  const filtered=!!value||!!kind||period!=="all";
  function clear(){
    change("");select("");choose("all");move(0);
  }
  return <section className="member-history" aria-labelledby="history-title">
    <div className="section-head">
      <h2 id="history-title">내 신청 내역</h2>
      <button type="button" aria-expanded={filters} className="portal-filter" onClick={()=>{if(filters)clear();show(!filters);}}>
        <SlidersHorizontal aria-hidden size={16}/>{filters?"필터 닫기":"검색·필터"}
      </button>
      <button type="button" className="icon" aria-label="신청 내역 새로고침" onClick={refresh}><RefreshCw size={18}/></button>
    </div>
    {filters&&<div className="portal-filters">
      <div className="filter-line">
        <SearchBox value={value} update={change} placeholder="장소, 행사, 물품명 검색"/>
        {kinds.length>1&&<Picker label={"신청 종류 · "+(typeOptions.find(t=>t.value===kind)?.label??"전체 종류")} value={kind} onChange={k=>{select(k);move(0);}}
          options={typeOptions}/>}
      </div>
      <div role="group" aria-label="신청 상태" className="portal-options">
        {periods.map(({value,label})=><button type="button" key={value} aria-pressed={period===value}
          onClick={()=>{choose(value);move(0);}}>{label}</button>)}
      </div>
    </div>}
    {waiting||!data?<PortalLoading error={error} retry={refresh}/>:!data.items.length?
      <EmptyResults icon="history" title={filtered?"조건에 맞는 신청이 없어요":"아직 신청한 내역이 없어요"}
        description={filtered?undefined:"회원으로 신청하면 여기에서 진행 상황을 확인할 수 있어요."}>
        {(filtered||offset>0)&&<button type="button" className="link" onClick={clear}>전체 내역 보기</button>}
      </EmptyResults>:
      data.items.map(entry=><details key={entry.id} className="history-entry">
        <summary>
          <span><small>{serviceName(entry.kind,member)} · {localDate(entry.starts).replace("T"," ")}</small>
            <strong>{entry.resource_name||entry.event_name||"행사 신청"}</strong></span>
          <Pill tone={entry.state==="approved"||entry.state==="in_use"?"good":""}>{applicationStatus(entry)}</Pill>
          <ChevronDown size={16} aria-hidden/>
        </summary>
        <div className="history-body">
          <ReceiptFacts entry={entry}/>
          <ScheduleActions entry={entry} site={member.site}/>
          <ReceiptActions entry={entry} key={entry.version}
            load={(data,signal)=>request("/applications/"+entry.id+"/slots","POST",data,member.csrf,signal,"member")}
            send={body=>request("/applications/"+entry.id+"/adjust","POST",body,member.csrf,undefined,"member")}
            done={refresh}/>
          {(entry.state==="waiting"||entry.state==="pending"||entry.state==="approved")&&entry.cancel_allowed!==false&&(
            entry.cancel_until!==undefined&&entry.cancel_until<=now?<p className="muted">취소 마감이 지났습니다. 담당자에게 문의해 주세요.</p>:
            <button type="button" className="btn" onClick={()=>cancel(entry)}>신청 취소</button>)}
        </div>
      </details>)}
    {data&&data.total>20&&<Pager total={data.total} page={offset/20} size={20} set={page=>move(page*20)}/>}
    {selected&&<Modal title="신청을 취소할까요?" close={()=>cancel(undefined)} danger save="신청 취소" onSave={async()=>{
      await request("/applications/"+selected.id+"/cancel","POST",{},member.csrf,undefined,"member");
      cancel(undefined);refresh();
    }}><ReceiptFacts entry={selected}/></Modal>}
  </section>;
}
