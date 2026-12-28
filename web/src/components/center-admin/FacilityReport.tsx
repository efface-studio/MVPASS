"use client";

import { ExcelButton } from "../ExcelButton";
import {useState} from "react";
import {Download} from "lucide-react";
import { errorText, exportSheet, localDate, query, useResource } from "@/lib/api";
import type { Context } from "@/lib/types";
import { Picker } from "../Picker";
import { CalendarField } from "../CalendarField";
import { Empty, Loading } from "../Shared";

interface Group {
  level:"all"|"site"|"category"|"room"; site:string|null; site_id:string|null;
  category:string|null; resource_id:string|null; room:string|null; total:number;
  people:number; visits:number; local:number; cross:number[];
}
interface Version {key:string;current:boolean;area:string;age_limits:number[];total:number}
interface Report {
  bands:string[];rows:Group[];start:string;end:string;policies:Version[];
  selected:string;area:string;format:"center"|"general";
}
function id(row:Group){
  return JSON.stringify([row.level,row.site_id,row.category,row.resource_id]);
}
function label(row:Group,scoped:boolean){
  switch(row.level){
    case "all":return scoped?"선택 지점 합계":"전체 지점";
    case "site":return row.site;
    case "category":return row.category;
    case "room":return row.room;
  }
}
const fmt=(value:number)=>value.toLocaleString("ko-KR");

export function FacilityReport({ctx}:{ctx:Context}){
  const [today]=useState(()=>localDate(Date.now()/1000).slice(0,10));
  const [start,from]=useState(today.slice(0,8)+"01");
  const [end,to]=useState(today);
  const [waiting,busy]=useState(false);
  const [error,fail]=useState("");
  const [selected,choose]=useState("");
  const site=ctx.site||ctx.session.site_id||"";
  const [policy,setPolicy]=useState("");
  const url="/center/stats"+query({site_id:site,start,end,policy});
  const csv=ctx.session.features.includes("facility_csv");
  const valid=!!start&&!!end&&start<=end&&Date.parse(end)-Date.parse(start)<366*86400000;
  const result=useResource<Report>(valid?url:null,ctx.revision,60000);
  const rows=result.data?.rows??[];
  const focus=rows.find(r=>id(r)===selected)??rows[0];
  async function download(){
    busy(true);fail("");
    try{await exportSheet("/center/stats"+query({site_id:site,start,end,policy:result.data?.selected,output:"csv"}),"시설이용실적_"+start+"_"+end+".csv");}
    catch(err){fail(errorText(err));}finally{busy(false);}
  }
  return <section className="yc-admin">
    <div className="yc-controls">
      <h2>시설 이용 실적</h2>
      <strong>{ctx.sites.find(s=>s.id===site)?.name??"전체 지점"}</strong>
    </div>
    <div className="surface yc-panel">
      <div className="yc-controls">
        <label>시작일<CalendarField label="실적 시작일" name="start" defaultValue={start} onChange={day=>{from(day);fail("");choose("");setPolicy("");}} required/></label>
        <label>종료일<CalendarField label="실적 종료일" name="end" defaultValue={end} onChange={day=>{to(day);fail("");choose("");setPolicy("");}} required/></label>
        {csv&&<div className="export-actions">
          <ExcelButton ctx={ctx} name={"시설이용실적_"+start+"_"+end} path={"/center/stats"+query({site_id:site,start,end,policy:result.data?.selected,output:"xlsx"})} disabled={!focus?.total||!valid||waiting}/>
          <button type="button" onClick={download} className="btn primary" disabled={!focus?.total||!valid||waiting}>
            <Download/>{waiting?"내려받는 중":result.data?.format==="center"?"센터 양식 CSV":"실적 CSV"}</button>
        </div>}
      </div>
      {result.data&&(result.data.policies.length>1||!result.data.policies[0]?.current)&&<div className="yc-controls">
        <label>기록 당시 집계 기준<Picker label="집계 기준" value={result.data.selected} onChange={value=>{setPolicy(value);choose("");}}
          options={result.data.policies.map(item=>({value:item.key,label:item.area+" · "+item.age_limits.join(" / ")+"세 이하 · "+item.total+"명"+(item.current?" (현재)":"")}))}/></label>
        <p className="yc-note">지역이나 연령 구간이 다른 실적은 당시 기준별로 분리해 표시합니다.</p>
      </div>}
      {policy&&result.error&&<button type="button" className="link" onClick={()=>setPolicy("")}>집계 기준 다시 불러오기</button>}
      <p className="yc-note">키오스크에서 실제 이용을 시작한 날을 기준으로 집계합니다. 예약만 한 건과 집계에서 제외한 건은 포함하지 않습니다.</p>
      <p className="yc-note">실인원은 중복을 뺀 회원 수, 연인원은 이용할 때마다 합산한 인원입니다. CSV에는 날짜·공간별 연인원과 지역별 인원이 포함됩니다.</p>
      {(error||result.error)&&<p role="alert" className="notice error">{error||result.error}</p>}
      {!valid?<p role="alert" className="notice">시작일부터 종료일까지 366일 이내로 선택하세요.</p>:
        !result.data?result.error?null:<Loading shape="report"/>:!focus?.total?<Empty>이 기간에 실제 이용을 시작한 기록이 없습니다.</Empty>:<>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="시설별 실제 이용 통계">
            <table className="yc-rollup">
              <thead><tr><th>지점 · 분류 · 공간</th><th>이용 건수</th><th>실인원</th><th>연인원</th><th>{result.data.area}</th><th>타 지역</th></tr></thead>
              <tbody>{rows.map(row=><tr key={id(row)} data-level={row.level} data-selected={row===focus||undefined}>
                <th scope="row"><button type="button" className="link" aria-pressed={row===focus}
                  aria-controls="yc-distribution" onClick={()=>choose(id(row))}>{label(row,!!site)}</button></th>
                <td>{fmt(row.visits)}</td><td>{fmt(row.people)}</td><td>{fmt(row.total)}</td>
                <td>{fmt(row.local)}</td><td>{fmt(row.total-row.local)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <p className="yc-note">지점, 분류 또는 공간 이름을 누르면 아래에서 연령대와 성별에 따른 이용 인원을 확인할 수 있습니다.</p>
          <section id="yc-distribution" className="yc-distribution">
            <h3 aria-live="polite">{[focus.site,focus.category,focus.room].filter(Boolean).join(" · ")||label(focus,!!site)} 연인원</h3>
            <div className="table-scroll" tabIndex={0} role="region" aria-label="연령대·성별 교차 집계">
              <table><thead><tr><th>성별</th>{result.data.bands.map(name=><th key={name}>{name}</th>)}<th>계</th></tr></thead>
                <tbody>{["남","여","계"].map((gender,i)=>{
                  const counts=focus.cross.reduce<number[]>((sum,n,j)=>{
                    if(i===2||j%2===i)sum[Math.floor(j/2)]=(sum[Math.floor(j/2)]??0)+n;
                    return sum;
                  },[]);
                  return <tr key={gender}><th scope="row">{gender}</th>{counts.map((n,j)=><td key={j}>{fmt(n)}</td>)}
                    <td>{fmt(counts.reduce((a,b)=>a+b,0))}</td></tr>;
                })}</tbody>
              </table>
            </div>
            <p className="yc-note">이용일 기준 만 나이{result.data.format==="center"&&" · 유아 7세 이하, 초등 8~13세, 중등 14~16세, 고등 17~19세, 후기 20~24세, 성인 25세 이상"}</p>
          </section>
        </>}
    </div>
  </section>;
}
