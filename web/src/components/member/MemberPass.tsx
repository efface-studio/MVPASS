"use client";

import { useEffect, useState } from "react";
import { CircleCheck, QrCode, RefreshCw } from "lucide-react";
import { errorText, request, stamp } from "@/lib/api";
import { CodeImage } from "../CodeImage";
import { Modal } from "../Shared";
import type { Member } from "./Account";

type Pass={id:string;seconds:number;matrix:string[]};
type Status={id?:string;seconds?:number;moment?:number;state:"waiting"|"expired"|"attended"|"already_attended"|"verified"};

function Ticket({ticket,renew,busy}:{ticket:Pass;renew:()=>void;busy:boolean}){
  const [status,update]=useState<Status>({state:"waiting"});
  const [seconds,tick]=useState(ticket.seconds);
  const [warning,warn]=useState("");
  useEffect(()=>{
    const abort=new AbortController();
    let deadline=Date.now()+ticket.seconds*1000;
    let next=Date.now()+1200,loading=false,ended=false;
    const refresh=async()=>{
      if(ended||abort.signal.aborted||document.hidden)return;
      const now=Date.now();
      tick(Math.max(0,Math.ceil((deadline-now)/1000)));
      if(loading||now<next)return;
      loading=true;
      try{
        const current=await request<Status>("/qr","GET",undefined,undefined,abort.signal,"member");
        if(abort.signal.aborted)return;
        if(current.id!==ticket.id||current.state!=="waiting"){
          update(current.id===ticket.id?current:{state:"expired"});
          ended=true;
        } else deadline=Math.min(deadline,now+(current.seconds??0)*1000);
        warn("");
      }catch(err){if(!abort.signal.aborted)warn(errorText(err));}
      finally{loading=false;next=Date.now()+1600;}
    };
    const id=window.setInterval(refresh,350);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{abort.abort();window.clearInterval(id);document.removeEventListener("visibilitychange",refresh);};
  },[ticket]);
  const done=status.state==="attended"||status.state==="already_attended"||status.state==="verified";
  return <div className="member-ticket">
    {done?<div role="status">
      <CircleCheck size={64} aria-hidden/>
      <h3>{status.state==="verified"?"회원 확인 완료":status.state==="attended"?"출석 완료":"오늘은 이미 출석했어요."}</h3>
      {status.moment&&<p>{stamp(status.moment)} 확인</p>}
    </div>:<>
      {status.state==="waiting"&&seconds>0?<>
        <p>화면을 밝게 하고 QR 하나만 보여 주세요.</p>
        <CodeImage matrix={ticket.matrix} label="키오스크에 보여 줄 회원 QR 코드"/>
        <strong>남은 시간 {seconds}초</strong>
      </>:<p role="status">사용할 수 없는 QR입니다. 다시 발급해 주세요.</p>}
      {warning&&<p role="alert" className="notice error">{warning}</p>}
      <button className="btn" disabled={busy} type="button" onClick={renew}><RefreshCw/>QR 다시 발급</button>
    </>}
  </div>;
}

export function MemberPass({member}:{member:Member}){
  const [pass,display]=useState<Pass>();
  const [busy,wait]=useState(false);
  const [error,fail]=useState("");
  async function issue(){
    if(busy)return;
    wait(true);fail("");
    try{display(await request<Pass>("/qr","POST",{},member.csrf,undefined,"member"));}
    catch(err){fail(errorText(err));}finally{wait(false);}
  }
  async function close(){
    if(!pass||busy)return;
    display(undefined);wait(true);fail("");
    try{await request("/qr?code_id="+pass.id,"DELETE",undefined,member.csrf,undefined,"member");}
    catch{fail("기존 QR을 닫지 못했습니다. 재발급하면 이전 코드가 만료됩니다.");}
    finally{wait(false);}
  }
  return <>
    <aside className="member-pass">
      {!pass&&error&&<p className="notice error" role="alert">{error}</p>}
      <button type="button" className="btn primary" onClick={issue} disabled={busy}><QrCode/>QR 생성</button>
    </aside>
    {pass&&<Modal title="회원 QR" close={close}>
      <Ticket key={pass.id} ticket={pass} renew={issue} busy={busy}/>
      {error&&<p role="alert" className="notice error">{error}</p>}
    </Modal>}
  </>;
}
