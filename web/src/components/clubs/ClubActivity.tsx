"use client";

import { useEffect, useId, useState } from "react";
import { localDate, request, stamp, textField } from "@/lib/api";
import { sessionTime } from "@/lib/session";
import { Modal } from "../Shared";
import { attendance, type MyClub, type Result } from "./types";

type Activity = NonNullable<MyClub["attendance"]>[number];
const pageSize = 10;

function Records({rows}:{rows:Activity[]}){
  const [count,show]=useState(pageSize);
  return <>
    <ul className="club-records">
      {rows.slice(0,count).map(row=><li className="club-line club-row" key={row.id}>
        <div><strong>{row.title}</strong><small>{row.day}</small></div>
        <span>{row.status?attendance[row.status]:"미확인"}</span>
      </li>)}
    </ul>
    {count<rows.length&&<button type="button" className="link" onClick={()=>show(n=>n+pageSize)}>
      기록 더 보기 ({count}/{rows.length})
    </button>}
  </>;
}

export function ClubActivity({rows,path,csrf,done}:{
  rows:Activity[];path:string;csrf:string;done:(message:string)=>void;
}){
  const scope=useId();
  const [now,tick]=useState(sessionTime);
  const [selected,choose]=useState<Activity>();
  const [expanded,expand]=useState(false);
  const open:(Activity & {closes_at:number})[]=[],past:Activity[]=[];
  let deadline=Infinity;
  for(const row of rows){
    if(!row.status&&row.closes_at&&row.closes_at*1000>now){
      open.push({...row,closes_at:row.closes_at});
      deadline=Math.min(deadline,row.closes_at*1000);
    }else past.push(row);
  }

  // Wake once at the next actual deadline. The API remains authoritative.
  useEffect(()=>{
    if(!Number.isFinite(deadline))return;
    const refresh=()=>tick(sessionTime());
    const timer=window.setTimeout(refresh,Math.max(0,deadline-sessionTime()));
    window.addEventListener("focus",refresh);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{
      window.clearTimeout(timer);
      window.removeEventListener("focus",refresh);
      document.removeEventListener("visibilitychange",refresh);
    };
  },[deadline,now]);

  const meeting=selected&&open.find(row=>row.id===selected.id&&row.closes_at===selected.closes_at);
  const close=()=>choose(undefined);
  async function check(values:FormData){
    if(!meeting?.closes_at||sessionTime()>=meeting.closes_at*1000){
      tick(sessionTime());
      return;
    }
    const result=await request<{status:Result}>(path+"/sessions/"+meeting.id+"/check","POST",
      {code:textField(values,"code")},csrf,undefined,"member");
    close();
    done(meeting.title+" · "+attendance[result.status]);
  }

  return <section className="club-activity" aria-label="활동 출석">
    <h3>활동 출석</h3>
    {open.length?open.map((row,index)=><div className="club-line club-live" key={row.id}>
      <div id={scope+"-"+index}><strong>{row.title}</strong>
        <small>{row.day} · {stamp(row.closes_at,localDate(row.closes_at).slice(0,10)!==row.day)}까지</small>
      </div>
      <button type="button" className="btn primary" aria-describedby={scope+"-"+index} onClick={()=>{tick(sessionTime());choose(row);}}>출석 코드 입력</button>
    </div>):<p className="muted">{rows.length?"지금은 출석할 활동이 없어요.":"아직 등록된 활동이 없습니다."} 담당자가 출석을 열면 새로고침해 주세요.</p>}
    {past.length>0&&<details className="club-details" onToggle={event=>expand(event.currentTarget.open)}>
      <summary>내 출석 기록 <span>{past.length}건</span></summary>
      {expanded&&<Records rows={past}/>}
    </details>}
    {selected&&<Modal title="동아리 출석" close={close} save="출석 확인" onSave={meeting?check:undefined}>
      <p>{selected.title} · {selected.day}</p>
      {meeting?<label>출석 코드<input name="code" inputMode="numeric" maxLength={4} pattern="[0-9]{4}" placeholder="숫자 4자리" autoComplete="off" required/></label>:
        <p role="status">이 코드의 입력 시간이 끝났어요. 새 코드가 발급되면 새로고침해 주세요.</p>}
    </Modal>}
  </section>;
}
