"use client";

import { useEffect, useState } from "react";
import { ChevronRight, MapPin } from "lucide-react";
import { Brand, Loading } from "../Shared";
import { errorText, request } from "@/lib/api";
import { Account, type Member } from "./Account";
import { Workspace } from "./Workspace";
import type { Branding } from "@/lib/branding";
import { OrganizationBrand } from "../OrganizationBrand";
import { origin } from "@/lib/publicSite";

type Home = {
  branding?:Branding;
  member?:boolean;
  slug:string;
  name:string;
  sites:{name:string;location:string;key:string}[];
};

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
  useEffect(()=>{
    let abort:AbortController|undefined;
    const clear=()=>{abort?.abort();set(null);};
    function resume(){
      if(document.hidden)return;
      abort?.abort();
      abort=new AbortController();
      const signal=abort.signal;
      request<Member|null>("/session","GET",undefined,undefined,signal,"member").then(
        person=>{if(!signal.aborted){set(person);fail("");}},
        err=>{if(!signal.aborted)fail(errorText(err));}
      );
    }
    resume();
    window.addEventListener("mvpass:member:logout",clear);
    document.addEventListener("visibilitychange",resume);
    return ()=>{abort?.abort();window.removeEventListener("mvpass:member:logout",clear);document.removeEventListener("visibilitychange",resume);};
  },[]);
  if(user===undefined)return <Loading error={error}/>;
  if(user)return <Workspace key={user.csrf} member={user} organization={home.name} exit={()=>set(null)}/>;
  return <>
    <Account organization={home.name} enter={person=>{set(person);window.scrollTo({top:0});}}/>
    {home.sites.length>0&&<GuestSites home={home}/>}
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
    <header className="member-bar"><a href={origin} aria-label="MVPASS 서비스 소개"><Brand/></a></header>
    {!home?<Loading error={error}/>:<>
      <h1>{home.name}</h1>
      {home.member?<MemberArea home={home}/>:<GuestSites home={home}/>}
    </>}
  </main></OrganizationBrand>;
}
