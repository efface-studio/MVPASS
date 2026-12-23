"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, CircleHelp, MapPin, Search, X } from "lucide-react";
import { applicationKinds, type Kind } from "@/lib/applications";
import { type PortalOptions, hasModule } from "@/lib/servicePolicy";
import type { Branding } from "@/lib/branding";
import { Brand, Modal } from "../Shared";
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

export function ServiceIcon({service,size=52}:{service:Service|"history"|"login";size?:number}){
  return <Image src={"/catalog/menu/"+(service==="visitor"?"event":service)+".png"} unoptimized
    width={size} height={size} alt="" loading="eager" aria-hidden className="portal-symbol"/>;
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

function Help({home,close}:{home:PortalHome;close:()=>void}){
  const qr=home.services?.includes("qr");
  return <Modal title="이용 안내" close={close}>
    <div className="portal-help">
      <strong>{home.name}</strong>
      {home.member&&<>
        <h3>처음 방문하셨나요?</h3>
        <p>{home.signup===false?"현재 온라인 회원가입 접수가 닫혀 있습니다. 가입 방법은 해당 지점에 문의해 주세요.":"회원가입에서 이용할 지점을 선택하고 실제 이용자의 정보를 입력해 주세요."}
          {home.signup!==false&&hasModule(home,"member_profile")&&" 만 "+home.operations?.guardian_age+"세 미만은 법정대리인의 동의와 담당자 확인이 필요합니다."}</p>
        {qr&&<><h3>키오스크에서 출석하려면</h3><p>회원 로그인 후 ‘QR 생성’을 누르고 화면의 코드를 키오스크에 보여 주세요. 코드의 남은 시간이 끝나면 다시 발급하세요.</p></>}
        {hasModule(home,"facility_visit")&&<><h3>공간 예약과 방문 확인</h3>
          <p>가입이 승인된 회원이 공간과 시간을 선택하면 예약이 확정됩니다. 예약 시작 후 {home.operations?.release_minutes}분 안에 현장 키오스크에서 방문 인원을 확인해 주세요.</p></>}
      </>}
      {(home.sites.length>0||home.services?.some(k=>k in applicationKinds))&&<>
        <h3>신청 결과가 궁금하다면</h3>
        {home.member&&<p>회원으로 신청한 내역은 로그인 후 내 신청 내역에서 확인하세요. 변경과 취소는 신청별로 표시된 기한 안에 가능합니다.</p>}
        {!!home.sites.length&&<p>비회원으로 신청했다면 접수 후 표시된 내역 주소를 보관하세요. 주소를 열면 해당 신청의 처리 상태를 볼 수 있습니다.</p>}
      </>}
      {!home.member&&!home.sites.length&&<p>지점 담당자에게 신청 링크를 문의해 주세요.</p>}
    </div>
  </Modal>;
}

export function PortalHeader({home}:{home?:PortalHome}){
  const [help,toggle]=useState(false);
  return <header className="member-bar">
    <a href={home&&typeof location!=="undefined"?location.pathname+location.search:"/"} aria-label="기관 홈"><Brand/></a>
    {home&&<button type="button" className="portal-help-link" onClick={()=>toggle(true)}><CircleHelp aria-hidden size={17}/>이용 안내</button>}
    {home&&help&&<Help home={home} close={()=>toggle(false)}/>}
  </header>;
}

export function PortalWelcome({home,children,login=false}:{home:PortalHome;children?:ReactNode;login?:boolean}){
  const labels=home.services?.map(key=>serviceName(key,home));
  return <div className={"portal-welcome"+(login?" signin-intro":"")}>
    <div className="portal-caption">
      <p>{login?"회원 서비스":krDate.format(new Date())}</p>
      <h1>{home.name}</h1>
      {login&&!!labels?.length&&<span>{labels.slice(0,3).join(" · ")}</span>}
      {children}
    </div>
    <Campus/>
  </div>;
}

export function AccessLayout({home,children}:{home:PortalHome;children:ReactNode}){
  return <div className="portal-access">
    <PortalWelcome home={home} login/>
    <div className="portal-forms">{children}</div>
  </div>;
}

export function BranchLabel({site,location}:{site:string;location?:string}){
  const org=useOrganization();
  return site===org.name&&!location?null:<div className="portal-location">
    <MapPin aria-hidden size={16}/>{site!==org.name&&<strong>{site}</strong>}{location&&<span>{location}</span>}
  </div>;
}

export function PortalLoading({error,retry}:{error?:string;retry?:()=>void}){
  if(error)return <div className="portal-error" role="alert"><p>{error}</p>
    <button type="button" className="btn" onClick={retry??(()=>location.reload())}>다시 시도</button>
  </div>;
  return <div className="portal-placeholder" role="status" aria-label="불러오는 중">
    <i/><i/><i/><i/>
  </div>;
}

export function EmptyResults({title,description,children,icon}:{title:string;description?:string;children?:ReactNode;icon:Service|"history"|"login"}){
  return <div className="portal-empty">
    <ServiceIcon service={icon} size={62}/>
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

export function Guide({title,children}:{title:string;children:ReactNode}){
  return <details className="portal-guide">
    <summary><CircleHelp aria-hidden size={17}/>{title}<ChevronDown aria-hidden size={17}/></summary>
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
