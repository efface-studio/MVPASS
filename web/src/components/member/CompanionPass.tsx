"use client";

import { useEffect, useState } from "react";
import { UsersRound } from "lucide-react";
import { errorText, request, stamp, useResource } from "@/lib/api";
import { roleLabel, roleOf, roleOptions, type Role } from "@/lib/roomParty";
import { Picker } from "../Picker";
import { Modal } from "../Shared";
import type { Member } from "./Account";
import styles from "../roomParty.module.css";

interface Room {id:string;name:string;count_quota:boolean}
interface NumberResult {code:string;expires_at:number}

function Issue({rooms,member,close}:{rooms:Room[];member:Member;close:()=>void}){
  const [roomId,choose]=useState(rooms[0]?.id??"");
  const room=rooms.find(r=>r.id===roomId);
  const [role,assign]=useState<Role>("adult");
  const [ticket,show]=useState<NumberResult>();
  const [notice,inform]=useState("");
  const [revoking,setRevoking]=useState(false);
  const [consent,agree]=useState(false);
  useEffect(()=>{
    if(!ticket)return;
    const timer=window.setTimeout(()=>{
      show(undefined);
      inform("발급 시간이 지났습니다. 새 번호가 필요하면 다시 발급해 주세요.");
    },Math.max(ticket.expires_at*1000-Date.now(),0));
    return ()=>window.clearTimeout(timer);
  },[ticket]);
  async function revoke(){
    if(revoking)return;
    setRevoking(true);
    try{
      await request("/companion-pass/"+roomId,"DELETE",undefined,member.csrf,undefined,"member");
      show(undefined);
      inform("미사용 번호를 취소했습니다. 이미 신청한 내역은 바뀌지 않습니다.");
    }catch(err){inform(errorText(err));}
    finally{setRevoking(false);}
  }
  return <Modal title="동반 참여 번호" close={close} save="번호 발급"
    onSave={ticket?undefined:async()=>{
      if(!room||!consent)throw Error("참여할 공간과 정보 제공 동의를 확인해 주세요.");
      const result=await request<NumberResult>("/companion-pass","POST",
        {resource_id:room.id,role,agree:true,count_quota:room.count_quota},member.csrf,undefined,"member");
      inform("");
      agree(false);
      show(result);
    }}>
    {notice&&<p role="status">{notice}</p>}
    {ticket?<div className={styles.number}>
      <p>{room?.name} · {roleLabel[role]}</p>
      <strong aria-live="polite">{ticket.code.match(/.{4}/g)?.join(" ")}</strong>
      <span>{stamp(ticket.expires_at)}까지 한 번만 사용</span>
      <p>예약 신청자에게만 알려 주세요. 창을 닫아도 번호는 유효하며 로그인 세션이 끝나면 만료됩니다.</p>
      <button type="button" className="btn" disabled={revoking} onClick={()=>void revoke()}>미사용 번호 취소</button>
    </div>:<>
      <p>다른 사람이 예약하는 공간에 함께 갈 때 사용합니다. 번호를 발급해도 출석이나 입장으로 기록되지 않습니다.</p>
      <label>공간<Picker label="참여할 공간" options={rooms.map(r=>({value:r.id,label:r.name}))}
        value={roomId} onChange={id=>{choose(id);agree(false);}}/></label>
      <label>역할<Picker label="동반 참여 역할" options={roleOptions} value={role}
        onChange={v=>{assign(roleOf(v));agree(false);}}/></label>
      <p>{room?.count_quota?"함께 이용한 예약은 내 개인 이용 한도에도 반영됩니다.":"동반 참여는 내 개인 이용 한도에서 차감되지 않습니다."}</p>
      <p>이 공간에서 다시 발급하면 이전 번호는 만료됩니다. 번호는 최대 15분간 유효합니다.</p>
      <label className="check"><input type="checkbox" checked={consent} required onChange={e=>agree(e.target.checked)}/>
        예약 확인을 위해 기관에 이름·회원 정보·역할을 제공하고, 이용 종료 후 최대 30일 보관하는 데 동의합니다. (필수)</label>
    </>}
  </Modal>;
}

export function CompanionPass({member}:{member:Member}){
  const [visible,open]=useState(false);
  const {data}=useResource<{items:Room[]}>("/companion-rooms",0,0,"member");
  if(!data?.items.length)return null;
  return <>
    <button type="button" className="link" aria-haspopup="dialog" onClick={()=>open(true)}>
      <UsersRound size={16} aria-hidden/>동반 참여 번호
    </button>
    {visible&&<Issue rooms={data.items} member={member} close={()=>open(false)}/>}
  </>;
}
