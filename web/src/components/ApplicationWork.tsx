"use client";

import { ExcelButton } from "./ExcelButton";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { localDate, query, useResource } from "@/lib/api";
import { applicationKinds, type Kind, type RequestAction } from "@/lib/applications";
import type { Context } from "@/lib/types";
import { LinkedApplication } from "./Applications";
import { Loading, Pager, Pill } from "./Shared";

const topics = {
  late:"기한 초과", pickup:"수령 대기", pending:"승인 대기", due:"종료 임박", entry:"입장 대기", missed:"미수령 만료",
};
type Topic = keyof typeof topics;
type Job = {
  id:string; site_id:string; site_name:string; resource_name:string|null; kind:Kind;
  quantity:number; remaining?:number|null; companion_remaining?:number|null; version:number; topic:Topic; starts:number; ends:number; deadline:number;
};
type Work = {
  now:number; window_minutes:number; history_hours:number; items:Job[]; total:number;
  counts:{kind:Kind;topic:Topic;count:number}[];
};
type Open = {job:Job;action?:RequestAction};
const pageSize=5;

function displayTime(job:Job,now:number){
  const minutes=Math.ceil(Math.abs(job.deadline-now)/60);
  const relative=minutes<60?minutes+"분":minutes<1440?Math.floor(minutes/60)+"시간":Math.floor(minutes/1440)+"일";
  const day=localDate(job.deadline).replace("T"," ").slice(5);
  if(job.topic==="missed")return day+" 만료";
  if(job.topic==="late")return relative+" 초과";
  if(job.topic==="due"&&job.deadline<=now)return "종료 유예 중";
  return minutes<=60?relative+" 남음":day+"까지";
}

function actionFor(job:Job) {
  if(job.topic==="pending")return "approve";
  if(job.topic==="pickup"||job.topic==="entry")return "start";
  if(job.topic==="due"||job.topic==="late")return "finish";
}

function labelFor(job:Job) {
  if(job.topic==="late"&&job.kind==="item")return "반납 지연";
  if(job.topic==="due"&&job.kind==="item")return "반납 임박";
  return topics[job.topic];
}

export function ApplicationWork({ctx}:{ctx:Context}) {
  const [selection,select]=useState<Open>();
  const [topic,setTopic]=useState("");
  const [page,turn]=useState(0);
  const [revision,refresh]=useState(0);
  const {data,error}=useResource<Work>("/application-work"+query({
    site_id:ctx.site,topic,limit:pageSize,offset:page*pageSize,
  }),ctx.revision+revision,15000);
  const total=data?.counts.reduce((sum,row)=>sum+row.count,0)??0;
  const approvals=data?.counts.filter(c=>c.topic==="pending")??[];
  const edit=ctx.session.role!=="auditor";
  const reset=()=>{turn(0);setTopic("");};
  return <section className="surface work-list" data-empty={!!data && !total && !topic && !page} aria-label="확인이 필요한 신청">
    <header className="section-head">
      <div className="actions wrap">
        <h2>처리할 신청{data&&<span> {total}건</span>}</h2>
        {approvals.map(c=><button type="button" key={c.kind} className="link"
          onClick={()=>ctx.go("applications",{kind:c.kind,requestState:"pending"})}>
          {approvals.length>1&&applicationKinds[c.kind].title+" "}승인 대기 {c.count}건
        </button>)}
      </div>
      <div className="export-actions">
        <ExcelButton ctx={ctx} name="처리할 신청" path={"/application-work"+query({site_id:ctx.site,topic,excel:"true"})}/>
        <button type="button" className="link" onClick={()=>ctx.go("applications")}>신청 관리<ChevronRight/></button>
      </div>
    </header>
    {(total>0||topic)&&<div className="work-options" role="group" aria-label="업무 구분">
      <button type="button" aria-pressed={!topic} onClick={reset}>전체 {total}</button>
      {Object.entries(topics).map(([key,name])=>{
        const n=data?.counts.reduce((v,c)=>c.topic===key?v+c.count:v,0)??0;
        return n>0||topic===key?<button key={key} type="button" aria-pressed={topic===key}
          onClick={()=>{turn(0);setTopic(key);}}>{name} {n}</button>:null;
      })}
    </div>}
    {!data?<Loading shape="list" error={error}/>:data.items.length?<ul>
      {data.items.map(job=>{
        const type=applicationKinds[job.kind];
        const action=actionFor(job);
        return <li key={job.id}>
          <Pill tone={job.topic==="late"?"bad":job.topic==="missed"?"":job.deadline-data.now<=1800?"warn":"info"}>{labelFor(job)}</Pill>
          <div className="work-name">
            <strong>{job.resource_name??type.title} · {job.remaining!=null?"미반납 "+job.remaining+"개"+(job.companion_remaining!=null?" · 연계 "+job.companion_remaining+"개":""):job.quantity+type.unit}</strong>
            <small>{job.site_name} · {type.title}</small>
          </div>
          <div className="work-time"><strong>{displayTime(job,data.now)}</strong>
            <small>{job.topic==="pending"?"신청 시작 ":"이용 시작 "}{localDate(job.starts).slice(5).replace("T"," ")}</small>
          </div>
          <div className="actions">
            <button type="button" className="link" onClick={()=>select({job})}>상세</button>
            {edit&&action&&<button type="button" className="btn" onClick={()=>select({job,action})}>
              {action==="approve"?"승인":action==="start"?type.start:type.finish}
            </button>}
          </div>
        </li>;
      })}
    </ul>:<p className="work-empty">{topic||page?"이 조건에 해당하는 신청이 없습니다.":"지금 확인할 신청이 없습니다."}
      {(topic||page>0)&&<button className="link" type="button" onClick={reset}>전체 보기</button>}</p>}
    {data&&<Pager total={data.total} size={pageSize} page={page} set={turn}/>}
    {data&&total>0&&<p className="work-note">종료·반납 임박은 기한 {data.window_minutes}분 전부터 표시합니다. 미수령 만료는 최근 {data.history_hours}시간 내역입니다.</p>}
    {selection&&<LinkedApplication ctx={ctx} job={selection.job} action={selection.action} close={()=>{select(undefined);refresh(n=>n+1);}}/>}
  </section>;
}
