"use client";

import {hasModule,usesDirectory,type PortalOptions} from "@/lib/servicePolicy";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ChevronRight, MapPin } from "lucide-react";
import { Brand, Loading } from "../Shared";
import { errorText, request } from "@/lib/api";
import type { SocialConnection } from "@/lib/social";
import { SocialSettings } from "./SocialSignIn";
import { Account, type Member } from "./Account";
import { Workspace } from "./Workspace";
import type { Branding } from "@/lib/branding";
import { OrganizationBrand } from "../OrganizationBrand";
import { origin } from "@/lib/publicSite";

const CenterHome=dynamic(()=>import("../center/CenterHome").then(m=>m.CenterHome),{loading:()=> <Loading/>});
const CenterWorkspace=dynamic(()=>import("../center/CenterHome").then(m=>m.CenterWorkspace),{loading:()=> <Loading/>});

type Home = PortalOptions & {
  branding?:Branding;
  member?:boolean;
  slug:string;
  name:string;
  sites:{name:string;location:string;key:string}[];
};

function MemberBadge(){
  return <svg className="member-badge" viewBox="0 0 154 114" aria-hidden="true" fill="none">
    <g transform="rotate(8 90 52)">
      <rect x="30" y="10" width="110" height="78" rx="13" fill="currentColor" opacity=".13"/>
      <path d="M30 27h110v11H30z" fill="currentColor" opacity=".18"/>
    </g>
    <g transform="rotate(-7 66 62)">
      <rect x="9" y="24" width="114" height="78" rx="13" fill="currentColor"/>
      <rect x="20" y="36" width="38" height="43" rx="8" fill="white" fillOpacity=".2"/>
      <circle cx="39" cy="50" r="7" fill="white"/>
      <path d="M26 71a13 12 0 0 1 26 0" fill="white"/>
      <path d="M71 43h34 M71 56h21" stroke="white" strokeWidth="5" strokeLinecap="round"/>
      <path d="M23 90h55" stroke="white" strokeWidth="4" strokeLinecap="round" strokeDasharray="3 8" opacity=".5"/>
    </g>
    <circle cx="124" cy="83" r="22" fill="white"/>
    <circle cx="124" cy="83" r="18" fill="currentColor"/>
    <path d="m116 83 5 5 11-11" stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}

function GuestSites({home}:{home:Home}) {
  if(!home.sites.length)return <p className="member-missing">현재 온라인으로 접수 중인 신청이 없습니다.<br/>이용 방법은 기관에 문의해 주세요.</p>;
  return <section aria-labelledby="member-sites">
    <h2 id="member-sites">이용 신청</h2>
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
  if(user===undefined)return <Loading error={error}/>;
  function enter(person:Member){
    connect(undefined);notice("");set(person);window.scrollTo({top:0});
  }
  if(link)return <div className="yc-signin">
    <Account slug={home.slug} organization={home.name} link={link} csrf={user?.csrf}
      cancelLink={()=>connect(undefined)} enter={enter}/>
  </div>;
  const center=usesDirectory(home)||hasModule(home,"member_profile");
  const Work=center?CenterWorkspace:Workspace;
  return <>
    {message&&<p className="notice" role="status">{message}</p>}
    {user?<section key={user.csrf}>
      <Work member={user} organization={home.name} exit={()=>set(null)}/>
      <SocialSettings member={user} refresh={enter}/>
    </section>:center?<CenterHome home={home} login={enter}/>:<>
      <Account slug={home.slug} organization={home.name} enter={enter}/>
      {home.sites.length>0&&<GuestSites home={home}/>}
    </>}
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
  return <OrganizationBrand name={home?.name??""} branding={home?.branding}><main className={home?.modules?.length?"member-shell yc-shell":"member-shell"}>
    <header className="member-bar"><a href={origin} aria-label="MVPASS 서비스 소개"><Brand/></a></header>
    {!home?<Loading error={error}/>:<>
      <div className="member-identity"><h1>{home.name}</h1>{home.member&&!home.modules?.length&&<MemberBadge/>}</div>
      {home.member?<MemberArea home={home}/>:usesDirectory(home)?<CenterHome home={home}/>:<GuestSites home={home}/>}
    </>}
  </main></OrganizationBrand>;
}
