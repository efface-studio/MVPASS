"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { localDate, query, useResource } from "@/lib/api";
import { applicationKinds, type Application, type Kind, type RequestAction } from "@/lib/applications";
import type { Context, Page } from "@/lib/types";
import { ConfirmAction, RequestDetails } from "./Applications";
import { Loading, Modal, Pager, Pill } from "./Shared";

const topics = {
  late:"기한 초과", pickup:"수령 대기", pending:"승인 대기", due:"종료 임박", entry:"입장 대기", missed:"미수령 만료",
};
type Topic = keyof typeof topics;
type Job = {
  id:string; site_id:string; site_name:string; resource_name:string|null; kind:Kind;
  quantity:number; version:number; topic:Topic; starts:number; ends:number; deadline:number;
};
type Work = {
  now:number; window_minutes:number; history_hours:number; items:Job[]; total:number;
  counts:{kind:Kind;topic:Topic;count:number}[];
};
type Open = {job:Job;action?:RequestAction};
const pageSize=5;

function JobDialog({ctx,selection,close}:{ctx:Context;selection:Open;close:()=>void}){
  const {job,action}=selection;
  const {data,error}=useResource<Page<Application>>("/applications"+query({
    site_id:job.site_id,kind:job.kind,ref:job.id,limit:1,
  }),ctx.revision);
  if(!data)return <Modal title="신청 확인" close={close}><Loading shape="detail" error={error}/></Modal>;
  const row=data.items[0];
  if(!row||row.id!==job.id||row.version!==job.version||
     (action&&row.state!==(action==="finish"?"in_use":action==="start"?"approved":"pending"))){
    return <Modal title="신청 내역이 바뀌었습니다" close={close}>
      <p>기한이 지났거나 다른 담당자가 처리했을 수 있습니다. 최신 내역을 확인해 주세요.</p>
    </Modal>;
  }
  if(action&&ctx.session.role!=="auditor")return <ConfirmAction ctx={ctx} row={row} action={action} close={close}/>;
  return <RequestDetails ctx={ctx} row={row} close={close}/>;
}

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
      <h2>처리할 신청{data&&<span> {total}건</span>}</h2>
      <div className="actions wrap">
        {approvals.map(c=><button type="button" key={c.kind} className="link"
          onClick={()=>ctx.go("applications",{kind:c.kind,requestState:"pending"})}>
          {approvals.length>1&&applicationKinds[c.kind].title+" "}승인 대기 {c.count}건
        </button>)}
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
            <strong>{job.resource_name??type.title} · {job.quantity}{type.unit}</strong>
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
    {selection&&<JobDialog ctx={ctx} selection={selection} close={()=>{select(undefined);refresh(n=>n+1);}}/>}
  </section>;
}
