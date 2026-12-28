"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, RefreshCw, SlidersHorizontal } from "lucide-react";
import { localDate, request, useResource } from "@/lib/api";
import type { Receipt } from "@/lib/applications";
import { ScheduleActions } from "./ScheduleActions";
import { receiptAt, useReceiptClock } from "../useReceiptClock";
import { CancelReceipt, ReceiptActions } from "../ReceiptActions";
import { ReceiptFacts } from "../ApplicationForm";
import { Pager, Pill } from "../Shared";
import { Picker } from "../Picker";
import type { Member } from "./Account";
import { EmptyResults, PortalLoading, SearchBox, serviceName, useDirectorySearch } from "./Portal";

const weekday=new Intl.DateTimeFormat("ko-KR",{weekday:"long",timeZone:"Asia/Seoul"});

function VisitDate({start,now}:{start:number;now:number}){
  const iso=localDate(start);
  const year=iso.slice(0,4);
  return <time dateTime={iso+"+09:00"} className="visit-date">
    <b>{iso.slice(5,10).replace("-",".")}</b>
    <small>{year===localDate(now).slice(0,4)?weekday.format(start*1000):year+"년"}</small>
  </time>;
}

const periods=[
  {value:"all",label:"전체"},
  {value:"open",label:"진행 중"},
  {value:"past",label:"지난 이용"},
  {value:"canceled",label:"취소·반려"},
];

export function History({member,revision,refresh}:{member:Member;revision:number;refresh:()=>void}){
  const kinds=member.history_kinds??member.kinds;
  const [selected,cancel]=useState<Receipt>();
  const [notice,announce]=useState("");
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
  const now=useReceiptClock(data?.items??[]);
  const rows=data?.items.map(row=>receiptAt(row,now))??[];
  const ended=({entry,eventEnded}:ReturnType<typeof receiptAt>)=>eventEnded||entry.state==="expired";
  const visible=period==="open"?rows.filter(row=>!ended(row)):rows;

  // The clock may cross a deadline while the open list is on screen. Refill
  // the page once, even if the server still reports the previous second.
  const stale=rows.length===visible.length?"":path+":"+rows.filter(ended).map(row=>row.entry.id).join();
  const checked=useRef("");
  const missingPage=offset>0&&data?.items.length===0;
  useEffect(()=>{
    if(waiting)return;
    if(missingPage)move(0);
    if(checked.current===stale)return;
    checked.current=stale;
    if(stale)refresh();
  },[missingPage,move,refresh,stale,waiting]);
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
    {notice&&<p role="status" className="notice">{notice}</p>}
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
    {waiting||missingPage||!data?<PortalLoading error={error} retry={refresh}/>:!visible.length?
      <EmptyResults icon="history" title={filtered?"조건에 맞는 신청이 없어요":"아직 신청한 내역이 없어요"}
        description={filtered?undefined:"회원으로 신청하면 여기에서 진행 상황을 확인할 수 있어요."}>
        {(filtered||offset>0)&&<button type="button" className="link" onClick={clear}>전체 내역 보기</button>}
      </EmptyResults>:
      visible.map(({entry,status,eventEnded,canCancel,cancelClosed,reason})=>{
        return <details key={entry.id} className="history-entry">
          <summary>
            <VisitDate start={entry.starts} now={now}/>
            <span className="visit-info"><strong>{entry.resource_name||entry.event_name||"행사 신청"}</strong>
              <small>{serviceName(entry.kind,member)} · {localDate(entry.starts).slice(11)}</small>
            </span>
            <Pill tone={!eventEnded&&(entry.state==="approved"||entry.state==="in_use")?"good":""}>{status}</Pill>
            <ChevronDown size={16} aria-hidden/>
          </summary>
          <div className="history-body">
            <ReceiptFacts entry={entry}/>
            {!eventEnded&&<ScheduleActions entry={entry} site={member.site}/>}
            <ReceiptActions entry={entry} now={now} key={entry.version}
              load={(data,signal)=>request("/applications/"+entry.id+"/slots","POST",data,member.csrf,signal,"member")}
              send={body=>request("/applications/"+entry.id+"/adjust","POST",body,member.csrf,undefined,"member")}
              done={updated=>{
                const moved=entry.starts!==updated.starts||entry.ends!==updated.ends;
                announce(!moved?"":updated.state==="pending"?"변경 요청을 접수했어요. 승인 후 일정을 다시 저장해 주세요.":"이용 시간이 바뀌었어요. 내역을 열어 변경 일정을 다시 저장해 주세요.");
                refresh();
              }}/>
            {cancelClosed&&<p className="muted">{reason}</p>}
            {canCancel&&<button type="button" className="btn" onClick={()=>cancel(entry)}>신청 취소</button>}
          </div>
        </details>;
      })}
    {data&&!waiting&&!missingPage&&data.total>20&&<Pager total={data.total} page={offset/20} size={20} set={page=>move(page*20)}/>}
    {selected&&<CancelReceipt row={selected} now={now} close={()=>cancel(undefined)} submit={async()=>{
      await request("/applications/"+selected.id+"/cancel","POST",{},member.csrf,undefined,"member");
      cancel(undefined);announce("신청을 취소했어요. 개인 캘린더에 저장한 일정도 삭제해 주세요.");refresh();
    }}><ReceiptFacts entry={selected}/></CancelReceipt>}
  </section>;
}
