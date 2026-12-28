"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Building2, CalendarDays, ChevronDown, CircleHelp, ClipboardList, DoorOpen, MapPin, Package, QrCode, Search, UserRound, UsersRound, X } from "lucide-react";
import { applicationKinds, type Kind } from "@/lib/applications";
import { type PortalOptions, directoryTabs, hasModule, usesDirectory } from "@/lib/servicePolicy";
import type { Member } from "./Account";
import type { Branding } from "@/lib/branding";
import { Brand, Loading, Modal } from "../Shared";
import { useOrganization } from "../OrganizationBrand";
import { Campus } from "./Campus";

export type Service = Kind | "qr" | "clubs";
export type PortalHome = PortalOptions & {
  branding?: Branding;
  member?:boolean;
  signup?:boolean;
  slug:string;
  name:string;
  services?:Service[];
  sites:{name:string;location:string;key:string;id?:string}[];
};

const krDate=new Intl.DateTimeFormat("ko-KR",{month:"long",day:"numeric",weekday:"long",timeZone:"Asia/Seoul"});

const serviceIcons = {
  room:DoorOpen, visitor:CalendarDays, item:Package, clubs:UsersRound,
  qr:QrCode, history:ClipboardList, login:UserRound,
};

export function ServiceIcon({service,size=26}:{service:Service|"history"|"login";size?:number}){
  const Icon=serviceIcons[service];
  return <Icon className="portal-symbol" size={size} strokeWidth={1.8} aria-hidden/>;
}

// Optional breaks between words preserve the exact name when read or copied.
export function PortalName({text}:{text:string}){
  const words=text.split(/(?=[A-Z][a-z])/);
  if(words.length===1)return <span className={/\s/.test(text)?undefined:"portal-unspaced"}>{text}</span>;
  return <span>{words.flatMap((word,index)=>index?[<wbr key={index}/>,word]:[word])}</span>;
}

export function ServiceButton({service,title,pressed,open}:{
  service:Service|"history"|"login";title:string;pressed?:boolean;open:()=>void;
}){
  return <button type="button" data-long-title={title.length>7||undefined} aria-pressed={pressed} onClick={open}>
    <ServiceIcon service={service} size={pressed===undefined?27:23}/><PortalName text={title}/>
  </button>;
}

export function serviceName(key:Service,info:PortalOptions){
  switch(key){
    case "qr": return "QR 출석";
    case "clubs": return "동아리";
    case "visitor": return info.operations?.program_title||applicationKinds[key].title;
    case "room": return info.operations?.room_title||applicationKinds[key].title;
    case "item": return info.operations?.equipment_title||applicationKinds[key].title;
  }
}

function AccessHelp({home}:{home:PortalHome}){
  const age=home.operations?.guardian_age;
  const visit=home.services?.includes("room")&&hasModule(home,"facility_visit");
  const services=home.services?.some(k=>k in applicationKinds);
  return <>
    {home.member&&<>
      <h3>처음 방문하셨나요?</h3>
      <p>{home.signup===false?"현재 온라인 회원가입 접수가 닫혀 있습니다. 가입 방법은 해당 지점에 문의해 주세요.":"회원가입에서 이용할 지점을 선택하고 실제 이용자의 정보를 입력해 주세요."}
        {home.signup!==false&&hasModule(home,"member_profile")&&age!=null&&` 만 ${age}세 미만은 법정대리인의 동의와 담당자 확인이 필요합니다.`}</p>
      <h3>아이디나 비밀번호를 잊으셨나요?</h3>
      <p>지점 담당자에게 본인 확인을 받고 일회용 코드를 요청하세요. 로그인 화면에서 ‘아이디 찾기’ 또는 ‘비밀번호 재설정’을 누르고 10분 안에 코드를 입력하세요.</p>
      {home.services?.includes("qr")&&<>
        <h3>키오스크에서 출석하려면</h3>
        <p>로그인 후 ‘QR 생성’을 누르고 휴대폰 화면을 키오스크에 보여 주세요.</p>
      </>}
      {visit&&<><h3>공간 예약과 방문 확인</h3><VisitHelp minutes={home.operations?.release_minutes}/></>}
    </>}
    {(home.sites.length>0||services)&&<>
      <h3>신청 결과 확인</h3>
      {home.member&&services&&<p>회원으로 신청했다면 로그인 후 내 신청 내역에서 상태와 취소 기한을 확인하세요.</p>}
      {!!home.sites.length&&<p>비회원으로 신청했다면 접수 후 표시된 내역 주소를 보관하세요. 주소를 열면 해당 신청의 처리 상태를 확인할 수 있어요.</p>}
    </>}
    {!home.member&&!home.sites.length&&<p>지점 담당자에게 신청 링크를 문의해 주세요.</p>}
  </>;
}

function VisitHelp({minutes}:{minutes?:number}){
  return <p>{minutes!=null?`예약 시작 후 ${minutes}분 안에 `:"방문 시 "}현장 키오스크에서 방문 인원을 확인해 주세요.</p>;
}

function MemberHelp({member}:{member:Member}){
  const history=member.history_kinds??member.kinds;
  const tabs=directoryTabs(member);
  const facility=tabs.find(tab=>tab.key==="facilities");
  const center=usesDirectory(member)||hasModule(member,"member_profile");
  return <>
    {member.qr&&<>
      <h3>QR 출석</h3>
      <p>이름 옆 ‘QR 생성’을 누르고 키오스크에 코드를 보여 주세요. 시간이 지나면 ‘QR 다시 발급’을 누르세요.</p>
    </>}
    {member.kinds.map(kind=>{
      const title=serviceName(kind,member);
      const grouped=facility&&kind!=="visitor"&&facility.title!==title;
      return <Guide key={kind} service={kind} title={grouped?facility.title+" → "+title:title}>
        {kind==="room"&&<>
          <p>공간을 고른 뒤 이용 날짜와 시간을 선택하고 신청 내용을 확인하세요.</p>
          {hasModule(member,"facility_visit")&&<VisitHelp minutes={member.operations?.release_minutes}/>}
        </>}
        {kind==="item"&&<p>빌릴 물품을 선택하고 대여 가능한 수량과 반납 조건을 확인하세요.</p>}
        {kind==="visitor"&&<p>참여할 일정을 선택하면 접수 상태와 신청에 필요한 정보를 확인할 수 있어요.</p>}
      </Guide>;
    })}
    {member.clubs&&<Guide title="동아리" service="clubs">
      <p>이름이나 활동 분야로 검색하세요. ‘내 동아리’에서는 가입한 동아리를 모아 볼 수 있어요.</p>
    </Guide>}
    {!!history.length&&<Guide title="내 신청 내역" service="history">
      <p>{center?"‘신청 내역’에서":"회원 홈에서"} 신청을 펼치면 처리 상태와 이용 일정을 확인할 수 있어요. 취소할 수 있는 건에는 ‘신청 취소’가 표시됩니다.</p>
    </Guide>}
    <Guide title="비밀번호 변경" service="login">
      <p>화면 아래 ‘비밀번호 변경’에서 현재 비밀번호와 새 비밀번호를 입력하세요. 변경하면 이 기관에 로그인한 모든 기기에서 로그아웃됩니다.{member.qr&&" 발급한 회원 QR도 만료됩니다."}</p>
    </Guide>
  </>;
}

export function PortalHeader({home,member}:{home?:PortalHome;member?:Member}){
  const [help,toggle]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(!help)return;
    const button=trigger.current;
    return ()=>button?.focus({preventScroll:true});
  },[help]);
  return <header className="member-bar">
    <a href={home&&typeof location!=="undefined"?location.pathname+location.search:"/"} aria-label="기관 홈"><Brand/></a>
    {home&&<button ref={trigger} type="button" className="portal-help-link" aria-haspopup="dialog" onClick={()=>toggle(true)}><CircleHelp aria-hidden size={17}/>이용 안내</button>}
    {home&&help&&<Modal title="이용 안내" close={()=>toggle(false)}>
      <div className="portal-help">
        <strong>{home.name}{member?.site&&member.site!==home.name&&" · "+member.site}</strong>
        {member?<MemberHelp member={member}/>:<AccessHelp home={home}/>}
      </div>
    </Modal>}
  </header>;
}

export function PortalWelcome({home,children}:{home:PortalHome;children?:ReactNode}){
  return <div className="portal-welcome">
    <div className="portal-caption">
      <p>{krDate.format(new Date())}</p>
      <h1><PortalName text={home.name}/></h1>
      {children}
    </div>
    <Campus/>
  </div>;
}

export function AccessLayout({home,children}:{home:PortalHome;children:ReactNode}){
  return <div className="portal-access">
    <div className="signin-intro">
      <Building2 size={18} aria-hidden/>
      <h1><PortalName text={home.name}/></h1>
    </div>
    <div className="portal-forms">{children}</div>
  </div>;
}

export function BranchLabel({site,location}:{site:string;location?:string}){
  const org=useOrganization();
  return site===org.name&&!location?null:<div className="portal-location">
    <MapPin aria-hidden size={16}/>{site!==org.name&&<strong>{site}</strong>}{location&&<span>{location}</span>}
  </div>;
}

export function PortalLoading({error,retry,shape="list"}:{
  error?:string; retry?:()=>void; shape?:"home"|"list"|"form"|"detail";
}){
  if(error)return <div className="portal-error" role="alert"><p>{error}</p>
    <button type="button" className="btn" onClick={retry??(()=>location.reload())}>다시 시도</button>
  </div>;
  return <div className="portal-placeholder">
    {shape==="home"&&<div aria-hidden className="portal-shell-preview">
      <i/><i/><i/><i/><i/>
    </div>}
    <Loading shape={shape==="home"?"list":shape}/>
  </div>;
}

export function EmptyResults({title,description,children,icon}:{title:string;description?:string;children?:ReactNode;icon:Service|"history"|"login"}){
  return <div className="portal-empty">
    <ServiceIcon service={icon} size={33}/>
    <strong>{title}</strong>
    {description&&<p>{description}</p>}
    {children}
  </div>;
}

export function SearchBox({value,update,placeholder}:{value:string;update:(q:string)=>void;placeholder:string}){
  const input=useRef<HTMLInputElement>(null);
  return <div className="portal-search">
    <Search size={19} aria-hidden/>
    <input aria-label={placeholder} type="search" maxLength={80} placeholder={placeholder}
      value={value} autoComplete="off" ref={input} onChange={e=>update(e.currentTarget.value)}/>
    {value&&<button type="button" className="icon" aria-label="검색어 지우기" onClick={()=>{update("");input.current?.focus();}}><X size={17}/></button>}
  </div>;
}

export function useDirectorySearch(){
  const [value,change]=useState("");
  const [query,apply]=useState("");
  const [offset,move]=useState(0);
  useEffect(()=>{
    const timer=window.setTimeout(()=>{apply(value.trim());move(0);},250);
    return ()=>window.clearTimeout(timer);
  },[value]);
  return {value,change,query,offset,move,waiting:value.trim()!==query};
}

export function Guide({title,children,service}:{title:string;children:ReactNode;service?:Service|"history"|"login"}){
  return <details className="portal-guide">
    <summary>
      {service?<ServiceIcon service={service} size={20}/>:<CircleHelp aria-hidden size={17}/>}
      {title}<ChevronDown aria-hidden size={17}/>
    </summary>
    <div>{children}</div>
  </details>;
}

// Store only UI state, never credentials, applications, or a member identifier.
export function useView<T extends string>(key:string,initial:T,allowed:readonly T[],resumeAs?:Partial<Record<T,T>>){
  const [value,set]=useState<T>(initial);
  const choices=useRef(allowed);
  useEffect(()=>{choices.current=allowed;},[allowed]);
  useEffect(()=>{
    function restore(){
      const next=history.state?.[key];
      set(choices.current.includes(next)?next:initial);
    }
    window.addEventListener("popstate",restore);
    return ()=>window.removeEventListener("popstate",restore);
  },[key,initial]);
  function show(next:T,replace=false,scroll=true){
    if(next!==value){
      const update={...history.state,[key]:resumeAs?.[next]??next};
      if(replace)history.replaceState(update,"");
      else history.pushState(update,"");
      set(next);
    }
    if(scroll)window.scrollTo({top:0});
  }
  return [allowed.includes(value)?value:initial,show] as const;
}
