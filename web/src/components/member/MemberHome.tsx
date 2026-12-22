"use client";

import { useEffect, useState } from "react";
import { ChevronRight, MapPin } from "lucide-react";
import { Brand, Loading } from "../Shared";
import { errorText } from "@/lib/api";
import type { Branding } from "@/lib/branding";
import { OrganizationBrand } from "../OrganizationBrand";
import { origin } from "@/lib/publicSite";

type Home = {
  branding?:Branding;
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
      <GuestSites home={home}/>
    </>}
  </main></OrganizationBrand>;
}
