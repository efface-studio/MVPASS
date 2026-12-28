"use client";

import { memo, useEffect, useRef, useState } from "react";
import { CircleCheck, QrCode, RefreshCw } from "lucide-react";
import { errorText, stamp } from "@/lib/api";
import { CodeImage } from "../CodeImage";
import { Modal } from "../Shared";
import type { Member } from "./Account";
import { issueTicket, revokeTicket, useMemberTicket, type Ticket } from "./useMemberTicket";

// Keep the same SVG path across countdown ticks.
const MemberCode=memo(CodeImage);

function CurrentTicket({ticket,renew}:{ticket:Ticket;renew:()=>void}){
  const {status,seconds,warning,paused,retry}=useMemberTicket(ticket);
  const done=status.state==="attended"||status.state==="already_attended"||status.state==="verified";
  if(done)return <div className="member-ticket">
    <div role="status">
      <CircleCheck size={64} aria-hidden/>
      <h3>{status.state==="verified"?"회원 확인 완료":status.state==="attended"?"출석 완료":"오늘은 이미 출석했어요."}</h3>
      {status.moment&&<p>{stamp(status.moment)} 확인</p>}
    </div>
  </div>;
  return <div className="member-ticket">
    {status.state==="expired"?<p role="status">사용할 수 없는 QR입니다. 다시 발급해 주세요.</p>:
      !seconds||paused?<p role="status">{warning?"키오스크에서 처리 결과를 확인해 주세요.":"QR 상태를 확인하고 있어요."}</p>:<>
        <p>화면을 밝게 하고 QR 하나만 보여 주세요.</p>
        <MemberCode matrix={ticket.matrix} label="키오스크에 보여 줄 회원 QR 코드"/>
        <div className="ticket-validity">
          <strong>남은 시간 {seconds}초</strong>
          <progress max={ticket.seconds} value={seconds} aria-label="QR 남은 시간" aria-valuetext={seconds+"초"}/>
        </div>
      </>}
    {warning&&<p role="alert" className="notice error">{warning}</p>}
    {!seconds&&warning&&<button className="link" type="button" onClick={retry}>출석 결과 다시 확인</button>}
    <button className="btn" type="button" onClick={renew}><RefreshCw/>QR 다시 발급</button>
  </div>;
}

export function MemberPass({member}:{member:Member}){
  const [open,toggle]=useState(false);
  const [ticket,display]=useState<Ticket>();
  const [busy,wait]=useState(false);
  const [error,fail]=useState("");
  const generation=useRef(0);
  useEffect(()=>()=>{generation.current++;},[]);

  async function retire(id:string){
    const closed=generation.current;
    try{await revokeTicket(id,member.csrf);}
    catch{
      if(generation.current===closed)fail("QR 만료를 확인하지 못했습니다. 재발급하면 이전 코드가 만료됩니다.");
    }
  }
  async function issue(){
    if(busy)return;
    const turn=++generation.current;
    wait(true);fail("");toggle(true);
    try{
      const next=await issueTicket(member.csrf);
      // Keep the request alive after dismissal to revoke only the ID it returned.
      if(generation.current===turn)display(next);
      else void retire(next.id);
    }catch(err){
      if(generation.current!==turn)return;
      if(ticket)void retire(ticket.id);
      display(undefined);
      fail(errorText(err));
    }finally{wait(false);}
  }
  function close(){
    generation.current++;
    toggle(false);display(undefined);fail("");
    if(ticket)void retire(ticket.id);
  }

  return <>
    <aside className="member-pass">
      {!open&&error&&<p className="notice error" role="alert">{error}</p>}
      <button type="button" className="btn ticket-launch" aria-haspopup="dialog" onClick={issue} disabled={busy}>
        <QrCode aria-hidden/>{busy&&!open?"QR 정리 중":"QR 생성"}
      </button>
    </aside>
    {open&&<Modal title="회원 QR" close={close}>
      {busy?<div className="member-ticket" role="status">
        <div className="ticket-placeholder" aria-hidden/>
        <p>QR을 발급하고 있어요.</p>
      </div>:ticket?<CurrentTicket key={ticket.id} ticket={ticket} renew={issue}/>:
        <div className="member-ticket">
          <p role="alert" className="notice error">{error}</p>
          <button type="button" className="btn" onClick={issue}>QR 다시 발급</button>
        </div>}
    </Modal>}
  </>;
}
