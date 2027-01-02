import { useState } from "react";
import { localDate } from "@/lib/api";
import { requestStatus } from "@/lib/applications";
import { Modal, Pager } from "./Shared";

export interface Impact {
  total:number;
  offset:number;
  page_size:number;
  token:string|null;
  rows:{name:string;starts:number;ends:number;state:"approved"|"pending"|"in_use"}[];
}
export interface Review {
  initial:Impact;
  load:(offset:number)=>Promise<Impact>;
  approve:(token:string)=>Promise<void>;
}

function range(start:number,end:number){
  const first=localDate(start),last=localDate(end);
  const to=first.slice(0,10)===last.slice(0,10)?last.slice(11):last.replace("T"," ");
  return first.replace("T"," ")+" – "+to;
}

export function BookingImpact({review,close}:{review:Review;close:()=>void}){
  const [page,show]=useState(review.initial);
  const [busy,setBusy]=useState(false);
  const [problem,warn]=useState("");
  async function move(index:number){
    if(busy)return;
    warn("");
    setBusy(true);
    try{
      const next=await review.load(index*page.page_size);
      if(next.token!==page.token){
        warn("예약 목록이 변경되었습니다. 취소 후 다시 저장해 새 목록을 확인하세요.");
        return;
      }
      show(next);
    }catch(error){
      warn(error instanceof Error?error.message:"예약을 불러올 수 없습니다.");
    }finally{
      setBusy(false);
    }
  }
  return <Modal title="기존 예약과 겹칩니다" close={close} save="예약 유지하고 저장" onSave={async values=>{
    if(busy||problem||!page.token)throw Error("목록을 다시 확인해 주세요.");
    if(!values.has("accept"))throw Error("기존 예약 유지 여부를 확인해 주세요.");
    await review.approve(page.token);
  }}>
    <p>새 운영 시간과 겹치는 예약이 <strong>{page.total.toLocaleString()}건</strong> 있습니다.
      날짜를 조정하거나 기존 예약을 옮기려면 취소하고 돌아가세요.</p>
    <ul className="policy-impact" aria-busy={busy} aria-label="제한 시간과 겹치는 예약">
      {page.rows.map((row,i)=><li key={page.offset+i}>
        <strong>{row.name}</strong><span>{requestStatus("room",row.state)}</span>
        <time dateTime={localDate(row.starts)+":00+09:00"}>{range(row.starts,row.ends)}</time>
      </li>)}
    </ul>
    <Pager total={page.total} size={page.page_size} page={Math.floor(page.offset/page.page_size)} set={move}/>
    {problem&&<p className="notice error" role="alert">{problem}</p>}
    <label className="check">
      <input type="checkbox" name="accept" disabled={busy||!!problem}/>
      기존 예약은 그대로 두고 새 신청부터 제한합니다.
    </label>
  </Modal>;
}
