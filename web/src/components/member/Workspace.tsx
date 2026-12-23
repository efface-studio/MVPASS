"use client";

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import { LogOut, RefreshCw, ChevronDown } from "lucide-react";
import { localDate, request, useResource } from "@/lib/api";
import { applicationKinds, applicationStatus, type Intake, type Receipt } from "@/lib/applications";
import type { LoadSlots } from "@/lib/booking";
import { ReceiptActions } from "../ReceiptActions";
import { ApplyForm, ReceiptFacts } from "../ApplicationForm";
import { Loading, Modal, Pager, Pill } from "../Shared";
import type { Member } from "./Account";
import { MemberPass } from "./MemberPass";
import "../clubs/clubs.css";

const MemberClubs=dynamic(()=>import("../clubs/MemberClubs"),{loading:()=> <Loading/>});

export function History({member,revision,refresh}:{member:Member;revision:number;refresh:()=>void}){
  const [page,move]=useState(0);
  const [selected,cancel]=useState<Receipt>();
  const path="/applications?offset="+page*20;
  const {data,error}=useResource<{items:Receipt[];total:number}>(path,revision,0,"member");
  return <section className="member-history">
    <div className="section-head">
      <h2>내 신청 내역</h2>
      <button type="button" className="icon" aria-label="신청 내역 새로고침" onClick={refresh}><RefreshCw size={18}/></button>
    </div>
    {!data?<Loading error={error}/>:!data.items.length?<p className="member-missing">접수한 신청이 없습니다.</p>:
      data.items.map(entry=><details key={entry.id}>
        <summary>
          <span><small>{applicationKinds[entry.kind].title} · {localDate(entry.starts).replace("T"," ")}</small>
            <strong>{entry.resource_name||entry.event_name||"행사 신청"}</strong></span>
          <Pill tone={entry.state==="approved"||entry.state==="in_use"?"good":""}>{applicationStatus(entry)}</Pill>
          <ChevronDown size={16} aria-hidden/>
        </summary>
        <ReceiptFacts entry={entry}/>
        <ReceiptActions entry={entry} key={entry.version}
          load={(data,signal)=>request("/applications/"+entry.id+"/slots","POST",data,member.csrf,signal,"member")}
          send={body=>request("/applications/"+entry.id+"/adjust","POST",body,member.csrf,undefined,"member")}
          done={refresh}/>
        {(entry.state==="waiting"||entry.state==="pending"||entry.state==="approved")&&entry.cancel_allowed!==false&&<button type="button" className="btn" onClick={()=>cancel(entry)}>신청 취소</button>}
      </details>)}
    {data&&data.total>20&&<Pager total={data.total} page={page} size={20} set={move}/>}
    {selected&&<Modal title="신청을 취소할까요?" close={()=>cancel(undefined)} danger save="신청 취소" onSave={async()=>{
      await request("/applications/"+selected.id+"/cancel","POST",{},member.csrf,undefined,"member");
      cancel(undefined);refresh();
    }}><ReceiptFacts entry={selected}/></Modal>}
  </section>;
}

function MemberApply({member,organization,revision,done}:{
  member:Member;organization:string;revision:number;done:(row:Receipt)=>void;
}){
  const catalog=useResource<Intake>("/catalog",revision,0,"member");
  const slots=useCallback<LoadSlots>((data,signal)=>request("/slots","POST",data,member.csrf,signal,"member"),[member.csrf]);
  if(!catalog.data)return <Loading error={catalog.error}/>;
  if(!catalog.data.kinds.length)return <p className="member-missing">현재 신청을 받는 서비스가 없습니다.</p>;
  return <section className="application-page">
    <ApplyForm info={catalog.data} organization={organization} member={member} loadSlots={slots}
      send={body=>request<Receipt>("/applications","POST",body,member.csrf,undefined,"member")} done={done}/>
  </section>;
}

export function Workspace({member,organization,exit}:{member:Member;organization:string;exit:()=>void}){
  const [confirmation,confirm]=useState<Receipt>();
  const [revision,update]=useState(0);
  const [logout,ask]=useState(false);
  const [showClubs,selectClubs]=useState(member.clubs===true&&!member.kinds.length);
  const refresh=()=>update(n=>n+1);
  return <>
    <div className="member-heading"><div><strong>{member.name}님</strong><span>{member.site}</span></div>
      <button className="link" type="button" onClick={()=>ask(true)}><LogOut size={16}/>로그아웃</button>
    </div>
    {member.clubs&&<div className="club-switch">
    <nav className="club-nav" aria-label="회원 서비스">
      <button type="button" aria-pressed={!showClubs} onClick={()=>selectClubs(false)}>이용 신청·내역</button>
      <button type="button" aria-pressed={showClubs} onClick={()=>selectClubs(true)}>동아리</button>
    </nav>
    {member.qr&&<MemberPass member={member}/>}
    </div>}
    {member.clubs&&showClubs?<MemberClubs member={member}/>:<>
    {member.kinds.length>0&&<MemberApply organization={organization} member={member} revision={revision} done={entry=>{confirm(entry);refresh();}}/>}
    <History key={confirmation?.id} member={member} revision={revision} refresh={refresh}/>
    </>}
    {member.qr&&!member.clubs&&<MemberPass member={member}/>}
    {confirmation&&<Modal title={applicationKinds[confirmation.kind].title+" · "+applicationStatus(confirmation)} close={()=>confirm(undefined)}>
      <p>{confirmation.state==="pending"?"담당자가 승인하면 이용할 수 있습니다.":"내 신청 내역에서 다시 확인할 수 있습니다."}</p>
      <ReceiptFacts entry={confirmation}/>
    </Modal>}
    {logout&&<Modal title="로그아웃할까요?" close={()=>ask(false)} save="로그아웃" onSave={async()=>{
      await request("/logout","POST",{},member.csrf,undefined,"member");exit();
    }}><p>이 브라우저에서 발급한 QR도 함께 만료됩니다.</p></Modal>}
  </>;
}
