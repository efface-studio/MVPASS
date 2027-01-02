"use client";

import {useState,type ReactNode} from "react";
import {MyVisits} from "./MyVisits";
import {CalendarCheck, LogOut, MapPin} from "lucide-react";
import {request} from "@/lib/api";
import {Modal} from "../Shared";
import type {Member} from "./Account";
import { CompanionPass } from "./CompanionPass";
import {MemberPass} from "./MemberPass";
import {PortalName} from "./Portal";

export function MemberHeader({member,organization,exit,children}:{
  member:Member;organization:string;exit:()=>void;children?:ReactNode;
}){
  const [records,view]=useState(false);
  const [logout,ask]=useState(false);
  return <>
    <div className="portal-person" data-qr={member.qr||undefined} data-full-name={member.name.length>9||organization.length>15}>
      {member.qr&&<svg className="pass-lines" viewBox="0 0 360 152" preserveAspectRatio="none" aria-hidden>
        {Array.from({length:9},(_,i)=><path key={i} d={`M -12 ${184-i*4} C 195 ${182-i*6} 208 ${98+i*8} 272 ${85-i*8} S 340 ${6-i*4} 402 -6`}/>)}
      </svg>}
      <div className="portal-person-info">
        <p><PortalName text={organization}/></p>
        <h1><strong><PortalName text={member.name+"님"}/></strong></h1>
        {member.site!==organization&&<span><MapPin size={16} aria-hidden/><PortalName text={member.site}/></span>}
      </div>
      {member.qr&&<MemberPass member={member}/>}
    </div>
    <div className="portal-controls">
      {!!(member.kinds.length||member.clubs)&&<h2>회원 서비스</h2>}
      {!!member.visit_purposes?.length&&<button type="button" className="link" aria-haspopup="dialog" onClick={()=>view(true)}>
        <CalendarCheck size={16} aria-hidden/>출석 내역
      </button>}
      {member.room_companions&&<CompanionPass member={member}/>}
      {children}
      <button className="link" type="button" onClick={()=>ask(true)}><LogOut size={16} aria-hidden/>로그아웃</button>
    </div>
    {records&&<MyVisits close={()=>view(false)}/>}
    {logout&&<Modal title="로그아웃할까요?" close={()=>ask(false)} save="로그아웃" onSave={async()=>{
      await request("/logout","POST",{},member.csrf,undefined,"member");exit();
    }}><p>{member.qr?"이 브라우저에서 발급한 QR도 함께 만료됩니다.":"이 기기에서 회원 서비스 이용을 종료합니다."}</p></Modal>}
  </>;
}
