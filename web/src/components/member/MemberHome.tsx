"use client";

import {hasModule,usesDirectory} from "@/lib/servicePolicy";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { CheckCircle2, ChevronRight, MapPin } from "lucide-react";
import { AccessLayout, PortalHeader, PortalLoading, PortalWelcome, EmptyResults, type PortalHome as Home } from "./Portal";
import { errorText, memberAccessChanged, request } from "@/lib/api";
import type { SocialConnection } from "@/lib/social";
import {currentSelection,takeAfterRedirect,type MemberSelection} from "@/lib/memberSelection";
import { Account, type Member } from "./Account";
import { SessionBoundary } from "../SessionBoundary";
import { announceSessionChange } from "@/lib/session";
import { OrganizationBrand } from "../OrganizationBrand";

const LoginSettings=dynamic(()=>import("./LoginSettings"));
const Workspace=dynamic(()=>import("./Workspace").then(m=>m.Workspace),{loading:()=> <PortalLoading/>});
const CenterHome=dynamic(()=>import("../center/CenterHome").then(m=>m.CenterHome),{loading:()=> <PortalLoading/>});
const CenterWorkspace=dynamic(()=>import("../center/CenterHome").then(m=>m.CenterWorkspace),{loading:()=> <PortalLoading/>});

function GuestSites({home}:{home:Home}) {
  if(!home.sites.length)return <EmptyResults icon="history" title="현재 온라인으로 신청할 수 있는 서비스가 없어요" description="신청 방법은 지점에 문의해 주세요."/>;
  return <section aria-labelledby="member-sites">
    <h2 id="member-sites">{home.member?"비회원 이용 신청":"이용 지점 선택"}</h2>
    <ul className="member-list">{home.sites.map(site=>
      <li key={site.key}><a href={"/apply#"+site.key}>
        <MapPin aria-hidden/><strong>{site.name}{site.location&&<small>{site.location}</small>}</strong>
        <ChevronRight aria-hidden/>
      </a></li>
    )}</ul>
  </section>;
}

function MemberArea({home}:{home:Home}){
  const [user,set]=useState<Member|null>();
  const [error,fail]=useState("");
  const [link,connect]=useState<SocialConnection>();
  const [selection,resumeAt]=useState<MemberSelection>();
  const [message,notice]=useState<{text:string;success?:boolean}>();
  type Result = SocialConnection | {state:"active";member:Member};
  const pending=useRef<Promise<Result>|null>(null);
  useEffect(()=>{
    const abort=new AbortController();
    async function resume(){
      const signal=abort.signal;
      try {
        const person=await request<Member|null>("/session","GET",undefined,undefined,signal,"member");
        if(signal.aborted)return;
        fail("");
        const callback=location.hash.startsWith("#oauth=");
        const choice=takeAfterRedirect(home.slug,callback&&!person);
        if(callback){
          const ticket=location.hash.slice(7);
          history.replaceState(history.state,"",location.pathname+location.search);
          if(/^[\w-]{43}$/.test(ticket)){
            pending.current=request<Result>("/oauth/complete","POST",{ticket},person?.csrf,undefined,"member");
          }else notice({text:ticket==="cancelled"?"간편 로그인을 취소했습니다.":"간편 로그인에 실패했습니다. 다시 시도해 주세요."});
        }
        const completion=pending.current;
        if(completion){
          try{
            const result=await completion;
            if(signal.aborted)return;
            resumeAt(currentSelection(choice));
            if(result.state==="active"){announceSessionChange("member");set(result.member);return;}
            connect(result);
          }catch(err){
            if(signal.aborted)return;
            notice({text:errorText(err)});
          }finally{
            if(!signal.aborted)pending.current=null;
          }
        }
        if(!signal.aborted)set(person);
      }catch(err){if(!signal.aborted)fail(errorText(err));}
    }
    void resume();
    return ()=>abort.abort();
  },[home.slug]);
  if(user===undefined)return <PortalLoading error={error}/>;
  function enter(person:Member,choice?:MemberSelection){
    resumeAt(currentSelection(choice));
    connect(undefined);notice(undefined);set(person);window.scrollTo({top:0});
  }
  const linking=link&&<AccessLayout home={home}>
    <Account slug={home.slug} organization={home.name} link={link} csrf={user?.csrf}
      selection={selection} branch={selection?.site} cancelLink={()=>{connect(undefined);resumeAt(undefined);}}
      signup={home.signup} enter={person=>enter(person,selection)}/>
  </AccessLayout>;
  const active=user??home;
  const center=usesDirectory(active)||hasModule(active,"member_profile");
  const Work=center?CenterWorkspace:Workspace;
  return <>
    {message&&<p className="notice member-message" role="status" data-success={message.success}>
      {message.success&&<CheckCircle2 aria-hidden size={19}/>}{message.text}
    </p>}
    {user?<SessionBoundary area="member" session={user} update={person=>{if(!person)connect(undefined);if(person?.csrf!==user.csrf)resumeAt(undefined);set(person);}}>
      {linking||<section key={user.csrf}>
      <Work member={user} organization={home.name} selection={selection} exit={()=>{resumeAt(undefined);set(null);}}/>
      <LoginSettings member={user} refresh={enter} changed={()=>{
        resumeAt(undefined);connect(undefined);set(null);
        notice({text:"비밀번호를 변경했습니다. 새 비밀번호로 다시 로그인해 주세요.",success:true});
        window.scrollTo({top:0});
      }}/>
    </section>}
    </SessionBoundary>:linking?linking:center?<CenterHome home={home} login={enter}/>:<AccessLayout home={home}>
      <Account slug={home.slug} organization={home.name} signup={home.signup} enter={enter}/>
      {home.sites.length>0&&<GuestSites home={home}/>}
    </AccessLayout>}
  </>;
}

export function MemberHome() {
  const [home,show]=useState<Home>();
  const [revision,refresh]=useState(0);
  const [error,fail]=useState("");
  useEffect(()=>{
    const abort=new AbortController();
    const slug=new URLSearchParams(location.search).get("org");
    fetch("/v1/tenant/home", {cache:"no-store",signal:abort.signal,
      headers:slug && /^[a-z0-9-]{1,63}$/.test(slug)?{"X-Organization":slug}:{},
    }).then(async response=>{
      if(!response.ok)throw new Error("기관 주소를 확인해 주세요.");
      return response.json() as Promise<Home>;
    }).then(data=>{if(!abort.signal.aborted)show(data);},
      err=>{if(!abort.signal.aborted)fail(errorText(err));});
    function reload(){
      show(undefined);
      fail("");
      refresh(n=>n+1);
    }
    window.addEventListener(memberAccessChanged,reload);
    return ()=>{
      abort.abort();
      window.removeEventListener(memberAccessChanged,reload);
    };
  },[revision]);
  return <OrganizationBrand name={home?.name??""} branding={home?.branding}><main className="member-shell">
    <PortalHeader home={home}/>
    {!home?<PortalLoading error={error}/>:home.member?<MemberArea home={home}/>:usesDirectory(home)?<CenterHome home={home}/>:<>
      <PortalWelcome home={home}/>
      <GuestSites home={home}/>
    </>}
  </main></OrganizationBrand>;
}
