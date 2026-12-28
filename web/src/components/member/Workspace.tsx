"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useResource } from "@/lib/api";
import { applicationStatus, type Kind, type Intake, type Receipt } from "@/lib/applications";
import { ReceiptFacts } from "../ApplicationForm";
import { Modal } from "../Shared";
import type { Member } from "./Account";
import { MemberHeader } from "./MemberHeader";
import { History } from "./History";
import { Promotions } from "./Promotions";
import { EmptyResults, PortalLoading, ServiceButton, serviceName, useView } from "./Portal";
import "../clubs/clubs.css";

const Directory=dynamic(()=>import("../center/CenterCatalog").then(m=>m.CenterCatalog),{loading:()=> <PortalLoading/>});
const MemberClubs=dynamic(()=>import("../clubs/MemberClubs"),{loading:()=> <PortalLoading/>});
type Selection=Kind|"clubs";

function MemberApply({kind,member,organization,revision,done}:{
  kind:Kind;member:Member;organization:string;revision:number;done:(row:Receipt)=>void;
}){
  const catalog=useResource<Intake>("/catalog",revision,0,"member");
  if(!catalog.data)return <PortalLoading error={catalog.error} retry={catalog.retry}/>;
  if(!catalog.data.kinds.includes(kind))return <EmptyResults icon={kind} title={serviceName(kind,member)+" 접수가 종료됐어요"} description="지점에서 다시 접수를 시작하면 여기에 표시됩니다."/>;
  return <Directory tab={kind==="visitor"?"programs":kind} site={member.site} info={catalog.data}
    organization={organization} member={member} done={entry=>done(entry)}/>;
}

export function Workspace({member,organization,exit}:{member:Member;organization:string;exit:()=>void}){
  const [confirmation,confirm]=useState<Receipt>();
  const [revision,update]=useState(0);
  const refresh=()=>update(n=>n+1);
  const history=member.history_kinds??member.kinds;
  const showHistory=history.length>0;
  const services:Selection[]=[...member.kinds];
  if(member.clubs)services.push("clubs");
  const [view,open]=useView<"home"|Selection>("memberView","home",["home",...services]);
  return <div className="portal-dashboard">
    <MemberHeader member={member} organization={organization} exit={exit}/>
    {view==="home"?<>
      {member.history_kinds?.includes("visitor")&&<Promotions member={member} revision={revision} refresh={refresh}/>}
      {services.length>0&&<nav className="portal-shortcuts" aria-label="회원 서비스">
        {services.map(key=><ServiceButton key={key} service={key} title={serviceName(key,member)} open={()=>open(key)}/>)}
      </nav>}
      {showHistory&&<History key={history.join()} member={member} revision={revision} refresh={refresh}/>}
      {!services.length&&!member.qr&&!showHistory&&<EmptyResults icon="login" title="현재 이용 가능한 서비스가 없어요" description="이용할 수 있는 서비스는 소속 지점에 문의해 주세요."/>}
    </>:<>
      <button className="link portal-return" type="button" onClick={()=>open("home")}><ArrowLeft size={17} aria-hidden/>회원 홈</button>
      {view==="clubs"?<MemberClubs member={member}/>:
        <MemberApply kind={view} organization={organization} member={member} revision={revision}
          done={entry=>{open("home",true);refresh();confirm(entry);}}/>}
    </>}
    {confirmation&&history.includes(confirmation.kind)&&<Modal title={serviceName(confirmation.kind,member)+" · "+applicationStatus(confirmation)} close={()=>confirm(undefined)}>
      <p>{confirmation.state==="pending"?"담당자가 승인하면 이용할 수 있습니다.":"내 신청 내역에서 다시 확인할 수 있습니다."}</p>
      <ReceiptFacts entry={confirmation}/>
    </Modal>}
  </div>;
}
