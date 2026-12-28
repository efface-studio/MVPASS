import { useEffect, useId, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { localDate, query, stamp, useResource } from "@/lib/api";
import { Loading, Modal, Pager } from "./Shared";

export type RecordChoice = {
  metric:string; label:string; count:number;
  point?:number; axis?:string; place?:string; segment?:string;
};
export type Inspect = (choice:RecordChoice)=>void;
type Selection = RecordChoice & {snapshot:number; start:string; end:string; compare:string};
type Rows = {total:number;items:Array<{title:string|null; moment:number; site:string|null; type:string;status:string}>};

export function useInsightRecords(){
  const id=useId();
  const [choice,view]=useState<Selection>();
  useEffect(()=>{
    if(!choice)return;
    const back=()=>view(undefined);
    window.addEventListener("popstate",back);
    return ()=>window.removeEventListener("popstate",back);
  },[choice]);
  function open(item:Selection){
    // Keep the graph mounted, without putting a name or filters into the URL.
    history.pushState({...history.state,insightPanel:id},"",location.href);
    view(item);
  }
  function close(){
    if(history.state?.insightPanel===id)history.back();
    else view(undefined);
  }
  return {choice,open,close};
}

export function InsightRecords({base,platform,site,selection,close,revision}:{
  base:string;platform?:boolean;site?:string;selection:Selection;close:()=>void;revision:number;
}){
  const [page,move]=useState(0);
  const {label,count,...filter}=selection;
  const {data,error}=useResource<Rows>(base+"/records"+query({...filter,site_id:site,offset:page*20}),
    revision,0,platform?"platform":"admin");
  return <Modal title="집계 원본" close={close} inspector>
    <div className="insight-drill">
      <button className="link" type="button" onClick={close}><ArrowLeft aria-hidden size={16}/>통계로 돌아가기</button>
      <h3>{label}</h3>
      <p className="muted">{filter.start} ~ {filter.end} · 한국 시간</p>
      {!data?<Loading shape="table" error={error}/>:<>
        <div className="insight-record-count" role="status">
          <strong>총 {data.total.toLocaleString("ko-KR")}건</strong>
          {data.total!==count&&<span>조회 후 원본이 변경됐습니다. 그래프에는 {count.toLocaleString("ko-KR")}건이 집계돼 있습니다.</span>}
        </div>
        {!data.items.length ? <p>이 조건에 맞는 기록이 없습니다.</p> :
        <ol>{data.items.map((row,index)=><li key={index}>
          <div><strong>{row.title || row.type}</strong><span>{row.status}</span></div>
          <div><span>{row.site?row.site+" · ":""}{row.type}</span>
            <time dateTime={new Date(row.moment*1000).toISOString()}>
              {localDate(row.moment).slice(0,10)} {stamp(row.moment,false)}
            </time>
          </div>
        </li>)}</ol>}
        <Pager page={page} size={20} total={data.total} set={move}/>
      </>}
    </div>
  </Modal>;
}
