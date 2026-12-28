"use client";

import {hasModule,usesDirectory} from "@/lib/servicePolicy";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { CheckCircle2, ChevronRight, MapPin } from "lucide-react";
import { AccessLayout, PortalHeader, PortalLoading, PortalWelcome, EmptyResults, type PortalHome as Home } from "./Portal";
import { errorText, memberAccessChanged, request } from "@/lib/api";
import { memberRead } from "@/lib/memberLoad";
import type { SocialConnection } from "@/lib/social";
import {currentSelection,takeAfterRedirect,type MemberSelection} from "@/lib/memberSelection";
import { Account, type Member } from "./Account";
import { SessionBoundary } from "../SessionBoundary";
import { announceSessionChange, syncSessionClock } from "@/lib/session";
import { OrganizationBrand } from "../OrganizationBrand";

const LoginSettings=dynamic(()=>import("./LoginSettings"),{loading:()=>null});
const Workspace=dynamic(()=>import("./Workspace").then(m=>m.Workspace),{loading:()=> <PortalLoading/>});
// Load the directory only for services enabled by the current member snapshot.
function useDirectoryScreens(enabled:boolean){
  const [screens,show]=useState<typeof import("../center/CenterHome")>();
  const [failure,fail]=useState<Error>();
  useEffect(()=>{
    if(!enabled||screens)return;
    let active=true;
    void import("../center/CenterHome").then(module=>{
      if(active)show(module);
    },error=>{if(active)fail(error);});
    return ()=>{active=false;};
  },[enabled,screens]);
  if(enabled&&failure)throw failure;
  return screens;
}

function GuestSites({home}:{home:Home}) {
  if(!home.sites.length)return <EmptyResults icon="history" title="현재 온라인으로 신청할 수 있는 서비스가 없어요" description="신청 방법은 지점에 문의해 주세요."/>;
  return <section className="guest-sites" aria-labelledby="member-sites">
    <h2 id="member-sites">{home.member?"비회원 이용 신청":"이용 지점 선택"}</h2>
    <ul className="member-list">{home.sites.map(site=>
      <li key={site.key}><a href={"/apply#"+site.key}>
        <MapPin aria-hidden/><strong>{site.name}{site.location&&<small>{site.location}</small>}</strong>
        <ChevronRight aria-hidden/>
      </a></li>
    )}</ul>
  </section>;
}

function MemberArea({home,user,set}:{home:Home;user:Member|null;set:(person:Member|null)=>void}){
  const [starting,started]=useState(!!home.member);
  const active=user??home;
  const center=usesDirectory(active)||Boolean(home.member&&hasModule(active,"member_profile"));
  const screens=useDirectoryScreens(center);
  const [link,connect]=useState<SocialConnection>();
  const [selection,resumeAt]=useState<MemberSelection>();
  const [message,notice]=useState<{text:string;success?:boolean}>();
  type Result = SocialConnection | {state:"active";member:Member};
  useEffect(()=>{
    if(!starting)return;
    let active=true;
    async function finishRedirect(){
      // Allow a same-turn unmount to cancel this handoff before redeeming a ticket.
      await Promise.resolve();
      if(!active)return;
      try{
        const callback=location.hash.startsWith("#oauth=");
        const choice=takeAfterRedirect(home.slug,callback&&!user);
        if(!callback)return;
        const ticket=location.hash.slice(7);
        history.replaceState(history.state,"",location.pathname+location.search);
        if(!/^[\w-]{43}$/.test(ticket)){
          notice({text:ticket==="cancelled"?"간편 로그인을 취소했습니다.":"간편 로그인에 실패했습니다. 다시 시도해 주세요."});
          return;
        }
        const result=await request<Result>("/oauth/complete","POST",{ticket},user?.csrf,undefined,"member");
        if(!active)return;
        resumeAt(currentSelection(choice));
        if(result.state==="active"){announceSessionChange("member");set(result.member);}
        else connect(result);
      }catch(err){
        if(active)notice({text:errorText(err)});
      }finally{
        if(active)started(false);
      }
    }
    void finishRedirect();
    return ()=>{active=false;};
  },[home.slug,starting,user,set]);
  if(starting)return <><PortalHeader/><PortalLoading shape="home"/></>;
  if(!home.member){
    return <>
      <PortalHeader home={home}/>
      {center?(screens?<screens.CenterHome home={home}/>:<PortalLoading shape="home"/>):<>
        <PortalWelcome home={home}/><GuestSites home={home}/>
      </>}
    </>;
  }
  function enter(person:Member,choice?:MemberSelection){
    resumeAt(currentSelection(choice));
    connect(undefined);notice(undefined);set(person);window.scrollTo({top:0});
  }
  const linking=link&&<AccessLayout home={home}>
    <Account slug={home.slug} organization={home.name} link={link} csrf={user?.csrf}
      selection={selection} branch={selection?.site} cancelLink={()=>{connect(undefined);resumeAt(undefined);}}
      signup={home.signup} enter={person=>enter(person,selection)}/>
  </AccessLayout>;
  const Work=center?screens?.CenterWorkspace:Workspace;
  const directory=screens?<screens.CenterHome home={home} login={enter}/>:<PortalLoading shape="home"/>;
  return <>
    <PortalHeader home={home} member={user??undefined}/>
    {message&&<p className="notice member-message" role="status" data-success={message.success}>
      {message.success&&<CheckCircle2 aria-hidden size={19}/>}{message.text}
    </p>}
    {user?<SessionBoundary area="member" session={user} update={person=>{if(!person)connect(undefined);if(person?.csrf!==user.csrf)resumeAt(undefined);set(person);}}>
      {linking||<section key={user.csrf}>
      {Work?<Work member={user} organization={home.name} selection={selection} exit={()=>{resumeAt(undefined);set(null);}}/>:<PortalLoading shape="home"/>}
      <LoginSettings member={user} refresh={enter} changed={()=>{
        resumeAt(undefined);connect(undefined);set(null);
        notice({text:"비밀번호를 변경했습니다. 새 비밀번호로 다시 로그인해 주세요.",success:true});
        window.scrollTo({top:0});
      }}/>
    </section>}
    </SessionBoundary>:linking?linking:center?directory:<AccessLayout home={home}>
      <Account slug={home.slug} organization={home.name} signup={home.signup} enter={enter}
        guestSites={home.sites.length>0&&<GuestSites home={home}/>}/>
    </AccessLayout>}
  </>;
}

async function loadHome(signal:AbortSignal){
  const slug=new URLSearchParams(location.search).get("org");
  const response=await fetch("/v1/member/home", {cache:"no-store",credentials:"same-origin",signal,
    headers:slug && /^[a-z0-9-]{1,63}$/.test(slug)?{"X-Organization":slug}:{},
  });
  if(response.status===404)throw new Error("기관 주소를 확인해 주세요.");
  const message="기관 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";
  if(!response.ok)throw new Error(message);
  const result:{home:Home;session:Member|null}=await response.json();
  const home=result?.home;
  if(!home?.name||!home.slug||!Array.isArray(home.sites))throw new Error(message);
  const {session}=result;
  if(session!==null&&(!home.member||!session?.csrf||!Array.isArray(session.kinds))){
    throw new Error("로그인 상태를 확인하지 못했어요. 다시 시도해 주세요.");
  }
  if(!signal.aborted)syncSessionClock(response);
  return result;
}

export function MemberHome() {
  const [home,show]=useState<Home>();
  const [user,set]=useState<Member|null>(null);
  const [revision,refresh]=useState(0);
  const [error,fail]=useState("");
  useEffect(()=>{
    const abort=new AbortController();
    memberRead(abort.signal,loadHome).then(data=>{
      if(abort.signal.aborted)return;
      set(data.session);
      show(data.home);
    },err=>{if(!abort.signal.aborted)fail(errorText(err));});
    function reload(){
      abort.abort();
      set(null);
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
    {home?<MemberArea home={home} user={user} set={set}/>:<><PortalHeader/><PortalLoading shape="home" error={error}/></>}
  </main></OrganizationBrand>;
}
