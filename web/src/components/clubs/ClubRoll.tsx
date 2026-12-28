"use client";

import { can } from "@/lib/features";
import { ExcelButton } from "../ExcelButton";
import { Picker } from "../Picker";
import { useEffect, useState } from "react";
import { ChevronLeft, Plus, RefreshCw } from "lucide-react";
import { localDate, request, stamp, textField, useResource } from "@/lib/api";
import { CalendarField } from "../CalendarField";
import { Loading, Modal } from "../Shared";
import { Empty } from "./Shared";
import { attendance, type Panel, type Roll, type Totals } from "./types";

function Breakdown({row}:{row:Totals}){
  return <div className="club-counts">
    <span>출석 {row.present}</span><span>지각 {row.late}</span><span>결석 {row.absent}</span>
    <span>인정 결석 {row.excused}</span><span>미확인 {row.total-row.present-row.late-row.absent-row.excused}</span>
  </div>;
}

export default function ClubRoll(props:Panel){
  const {data,path,area,csrf,refresh,ctx}=props;
  const [preferred,pickMonth]=useState("");
  const months=Array.from(new Set(data.sessions.map(s=>s.day.slice(0,7))));
  const [current]=useState(()=>localDate(Date.now()/1000).slice(0,7));
  const month=months.includes(preferred)?preferred:months.find(m=>m<=current)??months.at(-1);
  const [selected,select]=useState("");
  const [creating,set]=useState("");
  const [stats,show]=useState(false);
  if(selected)return <RollDetail {...props} id={selected} back={()=>{select("");refresh();}}/>;
  return <>
    <div className="club-line">
      <h3>활동별 출석부</h3>
      <button type="button" className="btn primary" onClick={()=>set(localDate(Date.now()/1000).slice(0,10))} disabled={!data.club.active||!data.members.length}>
        <Plus size={16}/>활동 추가
      </button>
    </div>
    <p className="muted">활동을 추가한 시점의 동아리원으로 출석부를 만듭니다. 일반 출석과 별도로 집계합니다.</p>
    {ctx&&area==="admin"&&can(ctx.session,"xlsx")&&month&&<div className="club-line club-month">
      <b>월별 출석 요약</b>
      <div className="club-actions">
        <Picker label="출석 집계 월" value={month} onChange={pickMonth}
          options={months.map(value=>({value,label:value.slice(0,4)+"년 "+Number(value.slice(5))+"월"}))}/>
        <ExcelButton ctx={ctx} name={"동아리-월별출석-"+month} path={path+"/manage/month.xlsx?month="+month}/>
      </div>
    </div>}
    {!data.sessions.length&&<Empty text={data.members.length?"등록된 활동이 없습니다.":"먼저 동아리 가입 신청을 승인해 주세요."}/>}
    {data.stats.length>0&&<button className="link" type="button" aria-expanded={stats} onClick={()=>show(!stats)}>{stats?"활동 목록":"회원별 출석 통계"}</button>}
    {stats?data.stats.map(row=><div className="club-row" key={row.user_id}><b>{row.name} · 총 {row.total}회</b><Breakdown row={row}/></div>):
      data.sessions.map(row=><div key={row.id} className="club-line club-row">
        <div><small>{row.day} · {row.total}명</small><strong>{row.title}</strong><Breakdown row={row}/></div>
        <button className="btn" type="button" onClick={()=>select(row.id)}>출석부 열기</button>
      </div>)}
    {creating&&<Modal title="활동 추가" close={()=>set("")} save="출석부 만들기" onSave={async values=>{
      const result=await request<{id:string}>(path+"/manage/sessions","POST",{
        day:textField(values,"day"),title:textField(values,"title"),
      },csrf,undefined,area);
      set("");select(result.id);refresh();
    }}>
      <label>활동일<CalendarField label="활동일" name="day" defaultValue={creating} required/></label>
      <label>활동 이름<input name="title" required maxLength={50} placeholder="정기 모임, 합주 연습 등"/></label>
    </Modal>}
  </>;
}

type CheckCode={code:string;closes_at:number};

function Countdown({issued}:{issued:CheckCode}){
  const [left,set]=useState(()=>Math.max(0,issued.closes_at-Math.floor(Date.now()/1000)));
  useEffect(()=>{
    const tick=()=>set(Math.max(0,issued.closes_at-Math.floor(Date.now()/1000)));
    const timer=window.setInterval(tick,1000);
    return ()=>window.clearInterval(timer);
  },[issued]);
  return left>0?<div className="club-code"><strong>{issued.code}</strong>
    <span>남은 시간 {Math.floor(left/60)}분 {left%60}초</span>
    <small>동아리원에게 알려 주세요. 다시 발급하면 이전 코드는 만료됩니다.</small>
  </div>:<p>코드가 만료되었습니다.</p>;
}

type Action="issue"|"close"|"remove"|"edit";
function RollDetail({id,path,area,csrf,back,refresh,ctx}:Panel&{id:string;back:()=>void}){
  const target=path+"/manage/sessions/"+id;
  const [revision,update]=useState(0);
  const reload=()=>{update(n=>n+1);refresh();};
  const [mode,set]=useState<Action|null>(null);
  const [issued,setIssued]=useState<CheckCode>();
  const {data,error}=useResource<Roll>(target,revision,0,area);
  const leave=()=>set(null);
  const previous=<button className="link" type="button" onClick={back}><ChevronLeft size={14}/>활동 목록</button>;
  if(!data)return <>{previous}<Loading error={error}/></>;
  const {records}=data;
  return <>
    <div className="club-line">
      {previous}
      <button type="button" className="link" onClick={reload}><RefreshCw size={14}/>출석부 새로고침</button>
    </div>
    <h3>{data.title}</h3>
    <p className="muted">{data.day} · {records.length}명</p>
    <div className="club-info">
      <span>{data.closes_at?"코드 마감 · "+stamp(data.closes_at):"회원 출석 코드가 닫혀 있습니다."}</span>
      <div className="club-actions">
        {data.closes_at&&<button className="btn" type="button" onClick={()=>set("close")}>코드 닫기</button>}
        <button className="btn primary" type="button" onClick={()=>set("issue")}>{data.closes_at?"새 코드 발급":"출석 코드 열기"}</button>
      </div>
    </div>
    <div className="club-line">
      <b>출석 명단</b>
      <div className="club-actions">
        {ctx&&area==="admin"&&<ExcelButton ctx={ctx} disabled={!records.length} name={"동아리-출석부-"+data.day}
          path={target+"/export.xlsx?revision="+data.revision}/>}
        <button className="btn" type="button" onClick={()=>set("edit")} disabled={!records.length}>직접 출석 처리</button>
      </div>
    </div>
    {records.map(row=><div className="club-line club-row" key={row.user_id}>
      <div><strong>{row.name}</strong>{row.note&&<small>메모 · {row.note}</small>}</div>
      <div><b>{row.status?attendance[row.status]:"미확인"}</b>
        {row.checked_at&&<small>{row.method==="self"?"회원 입력":"담당자"} · {stamp(row.checked_at)}</small>}</div>
    </div>)}
    <button className="link negative" type="button" onClick={()=>set("remove")}>활동 삭제</button>
    {(mode==="issue"||mode==="close")&&<Modal close={leave} save={mode==="issue"?"발급":"닫기"}
      title={mode==="issue"?"출석 코드를 발급할까요?":"출석 코드를 닫을까요?"} onSave={async()=>{
        const result=await request<CheckCode|null>(target+"/code","PUT",{opened:mode==="issue"},csrf,undefined,area);
        leave();setIssued(result?.code?result:undefined);reload();
      }}>
      <p>{mode==="issue"?"네 자리 코드는 10분간 유효합니다. 기존 코드가 있으면 즉시 만료됩니다.":"이 활동의 회원 출석 코드 입력을 종료합니다."}</p>
    </Modal>}
    {issued&&<Modal title="동아리 출석 코드" close={()=>setIssued(undefined)}><Countdown issued={issued}/></Modal>}
    {mode==="remove"&&<Modal title="활동과 출석부를 삭제할까요?" save="삭제" danger close={leave} onSave={async()=>{
      await request(target+"?revision="+data.revision,"DELETE",undefined,csrf,undefined,area);leave();back();
    }}><p>{data.title} · {data.day}</p><p>이 활동에 기록된 출석과 메모도 함께 삭제됩니다.</p></Modal>}
    {mode==="edit"&&<Modal title="직접 출석 처리" close={leave} onSave={async form=>{
      const marks=records.flatMap(row=>{
        const status=form.get(row.user_id)||null;
        const note=textField(form,"note-"+row.user_id);
        return status===row.status&&note===row.note?[]:[{user_id:row.user_id,status,note}];
      });
      if(marks.length)await request(target,"PUT",{revision:data.revision,marks},csrf,undefined,area);
      leave();reload();
    }}>
      <p>변경한 회원만 저장합니다. 미확인으로 바꾸면 회원이 코드를 다시 입력할 수 있습니다.</p>
      {records.map(row=><fieldset key={row.user_id} className="club-mark">
        <legend>{row.name}</legend>
        <label>출석 상태<Picker label={row.name+" 출석 상태"} name={row.user_id} defaultValue={row.status??""}
          options={[{value:"",label:"미확인"},...Object.entries(attendance).map(([value,label])=>({value,label}))]}/></label>
        <label>담당자 메모<input name={"note-"+row.user_id} defaultValue={row.note} maxLength={100}/></label>
      </fieldset>)}
    </Modal>}
  </>;
}
