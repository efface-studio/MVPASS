"use client";

import { useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { request, useResource } from "@/lib/api";
import { can } from "@/lib/features";
import type { Context } from "@/lib/types";
import { enabledSites, SiteChoice } from "../ApplicationSettings";
import { Loading, Modal } from "../Shared";
import { ExcelButton } from "../ExcelButton";
import ClubControl from "./ClubControl";
import { ClubFields, Empty, ListingRows, More, readClub } from "./Shared";
import type { Listing } from "./types";
import "./clubs.css";

export default function ClubAdmin({ctx,initialSite,initialClub}:{ctx:Context;initialSite?:string;initialClub?:string}){
  const sites=enabledSites(ctx);
  const [selected,choose]=useState(initialSite??"");
  const site=sites.find(s=>s.id===selected)??sites[0];
  if(!site)return <p className="notice">동아리를 운영할 사업장을 먼저 등록하고 활성화해 주세요.</p>;
  return <section className="club-area surface">
    {sites.length>1&&<div className="club-select"><SiteChoice sites={sites} value={site.id} choose={choose}/></div>}
    <SiteClubs key={site.id} site={site.id} ctx={ctx} initial={site.id===initialSite?initialClub:undefined}/>
  </section>;
}

function SiteClubs({site,ctx,initial}:{site:string;ctx:Context;initial?:string}){
  const [current,open]=useState(initial??"");
  const [offset,move]=useState(0);
  const [create,creating]=useState(false);
  const [toggle,toggling]=useState(false);
  const [revision,update]=useState(0);
  const refresh=()=>update(n=>n+1);
  const path="/clubs/"+site;
  const result=useResource<Listing[]>(current?null:path+"?offset="+offset,ctx.revision+revision);
  const csrf=ctx.session.csrf;
  const kiosk=can(ctx.session,"onsite")&&can(ctx.session,"qr","kiosk_login");
  const portal=useResource<{kiosk_enabled:boolean}>(kiosk?"/portals/"+site:null,ctx.revision+revision);
  const enabled=portal.data?.kiosk_enabled;
  if(current)return <ClubControl ctx={ctx} path={path+"/"+current} csrf={csrf} area="admin" back={()=>{open("");refresh();}}/>;
  return <>
    <div className="club-line">
      <div><h2>동아리 목록</h2><p className="muted">동아리를 선택하면 가입 심사와 활동별 출석부를 관리할 수 있습니다.</p></div>
      <div className="export-actions compact-actions">
        <button type="button" onClick={refresh} className="icon" aria-label="동아리 새로고침"><RefreshCw size={17}/></button>
        <ExcelButton ctx={ctx} name="동아리-목록" path={path+"?excel=true"} disabled={!result.data?.length}/>
        <button type="button" onClick={()=>creating(true)} className="btn primary"><Plus size={16}/>동아리 추가</button>
      </div>
    </div>
    {portal.error&&<Loading error={portal.error}/>}
    {enabled!==undefined&&<p className="club-info">
      <span>사업장 키오스크 접수 <b>{enabled?"사용 중":"꺼짐"}</b></span>
      <button type="button" className="link" onClick={()=>toggling(true)}>설정 변경</button>
    </p>}
    {!result.data?<Loading error={result.error}/>:<>
      {result.data.length?<ListingRows rows={result.data} open={open} staff/>:<Empty text={offset?"다음 동아리가 없습니다.":"등록된 동아리가 없습니다."}/>}
      <More count={result.data.length} offset={offset} step={100} move={move}/>
    </>}
    {create&&<Modal close={()=>creating(false)} title="동아리 추가" save="등록" onSave={async values=>{
      const added=await request<{id:string}>(path,"POST",readClub(values,true),csrf);
      creating(false);open(added.id);
    }}><ClubFields staff/></Modal>}
    {toggle&&enabled!==undefined&&<Modal title={enabled?"사업장 현장 접수를 중지할까요?":"사업장 현장 접수를 켤까요?"}
      save={enabled?"중지":"켜기"} danger={enabled} close={()=>toggling(false)} onSave={async()=>{
        await request("/portals/"+site+"/kiosk","PUT",{enabled:!enabled},csrf);
        toggling(false);refresh();
      }}><p>이 사업장의 모든 키오스크에 적용됩니다. 동아리와 함께 장소 대관, 행사 신청, 물품 대여 등 현장 접수 전체에 적용되며 일반 출석은 계속됩니다.</p></Modal>}
  </>;
}
