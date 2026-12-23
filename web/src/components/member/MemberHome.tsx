"use client";

import {hasModule,usesDirectory} from "@/lib/servicePolicy";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ChevronRight, MapPin } from "lucide-react";
import { AccessLayout, PortalHeader, PortalLoading, PortalWelcome, EmptyResults, type PortalHome as Home } from "./Portal";
import { errorText, request } from "@/lib/api";
import type { SocialConnection } from "@/lib/social";
import { SocialSettings } from "./SocialSignIn";
import { Account, type Member } from "./Account";
import { Workspace } from "./Workspace";
import { OrganizationBrand } from "../OrganizationBrand";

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
  const [message,notice]=useState("");
  type Result = SocialConnection | {state:"active";member:Member};
  const pending=useRef<Promise<Result>|null>(null);
  useEffect(()=>{
    let abort:AbortController|undefined;
    const clear=()=>{abort?.abort();set(null);connect(undefined);};
    async function resume(){
      if(document.hidden)return;
      abort?.abort();
      abort=new AbortController();
      const signal=abort.signal;
      try {
        const person=await request<Member|null>("/session","GET",undefined,undefined,signal,"member");
        if(signal.aborted)return;
        fail("");
        if(location.hash.startsWith("#oauth=")){
          const ticket=location.hash.slice(7);
          history.replaceState(history.state,"",location.pathname+location.search);
          if(/^[\w-]{43}$/.test(ticket)){
            pending.current=request<Result>("/oauth/complete","POST",{ticket},person?.csrf,undefined,"member");
          }else notice(ticket==="cancelled"?"간편 로그인을 취소했습니다.":"간편 로그인에 실패했습니다. 다시 시도해 주세요.");
        }
        const completion=pending.current;
        if(completion){
          try{
            const result=await completion;
            if(signal.aborted)return;
            if(result.state==="active"){set(result.member);return;}
            connect(result);
          }catch(err){
            if(signal.aborted)return;
            notice(errorText(err));
          }finally{
            if(!signal.aborted)pending.current=null;
          }
        }
        if(!signal.aborted)set(person);
      }catch(err){if(!signal.aborted)fail(errorText(err));}
    }
    void resume();
    window.addEventListener("mvpass:member:logout",clear);
    document.addEventListener("visibilitychange",resume);
    return ()=>{abort?.abort();window.removeEventListener("mvpass:member:logout",clear);document.removeEventListener("visibilitychange",resume);};
  },[]);
  if(user===undefined)return <PortalLoading error={error}/>;
  function enter(person:Member){
    connect(undefined);notice("");set(person);window.scrollTo({top:0});
  }
  if(link)return <AccessLayout home={home}>
    <Account slug={home.slug} organization={home.name} link={link} csrf={user?.csrf}
      cancelLink={()=>connect(undefined)} signup={home.signup} enter={enter}/>
  </AccessLayout>;
  const center=usesDirectory(home)||hasModule(home,"member_profile");
  const Work=center?CenterWorkspace:Workspace;
  return <>
    {message&&<p className="notice" role="status">{message}</p>}
    {user?<section key={user.csrf}>
      <Work member={user} organization={home.name} exit={()=>set(null)}/>
      <SocialSettings member={user} refresh={enter}/>
    </section>:center?<CenterHome home={home} login={enter}/>:<AccessLayout home={home}>
      <Account slug={home.slug} organization={home.name} signup={home.signup} enter={enter}/>
      {home.sites.length>0&&<GuestSites home={home}/>}
    </AccessLayout>}
  </>;
}

export function MemberHome() {
  const [home,show]=useState<Home>();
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
    return ()=>abort.abort();
  },[]);
  return <OrganizationBrand name={home?.name??""} branding={home?.branding}><main className="member-shell">
    <PortalHeader home={home}/>
    {!home?<PortalLoading error={error}/>:home.member?<MemberArea home={home}/>:usesDirectory(home)?<CenterHome home={home}/>:<>
      <PortalWelcome home={home}/>
      <GuestSites home={home}/>
    </>}
  </main></OrganizationBrand>;
}
