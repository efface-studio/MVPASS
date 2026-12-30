"use client";

import dynamic from "next/dynamic";
import { tenantLabel } from "@/lib/tenantAddress";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Building2, ClipboardList, CloudUpload, Home, Inbox, KeyRound, Layers3, LogOut, Menu, Plus, RefreshCw, ScanFace, Settings2, ShieldCheck, UserCircle2, UsersRound, X } from "lucide-react";
import { errorText, request, useResource } from "@/lib/api";
import { AccountLabel, DeskActions, WindowStrip, WorkspaceFrame } from "../desk/WorkspaceFrame";
import { Brand, Loading, Pill } from "../Shared";
import { HeaderMenu, useMenuPlacement, WorkspaceNavigation } from "../WorkspaceNavigation";
import { UnifiedSearch } from "../UnifiedSearch";
import { ToolPopup } from "../ConsoleTools";
import { OperatorBrandSettings } from "../BrandSettings";
import { FaceApprovals } from "./FaceApprovals";
import { Inquiries } from "./Inquiries";
import { CustomerLinks } from "./CustomerLinks";
import { SocialSettings } from "./SocialSettings";
import { Updates } from "./Updates";
import { CustomerEditor } from "./CustomerEditor";
import { WorkspaceLinks } from "./WorkspaceLinks";
import { OrganizationList, OverviewPage } from "./Directory";
import { AccessSettings, Administrators, History } from "./Controls";
import { MyAccount } from "./MyAccount";
import { tabs, type Tab, type Customer, type Details, type Operator } from "./options";

const UserDirectory=dynamic(()=>import("./UserDirectory"),{loading:()=> <Loading shape="table"/>});
const icons={dashboard:Home,users:UsersRound,inquiries:Inbox,list:Building2,features:Layers3,access:Settings2,staff:ShieldCheck,approvals:ScanFace,oauth:KeyRound,ota:CloudUpload,changes:ClipboardList,account:UserCircle2};
const sections=[["list","기본 정보·기능"],["branding","로고·강조색"],["access","주소·이용 정책"],["staff","관리자·사업장"],["approvals","기기 승인"],["changes","변경 이력"]] as const;
function route(hash:string){
  const [path="",search]=hash.slice(1).split("?");
  const [key="",view]=path.split("/");
  const org=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(key)?key:"";
  const sub=sections.find(([id])=>id===view)?.[0]??"list";
  const tab:Tab=org?(sub==="branding"?"list":sub):key==="new"?"list":tabs.find(([id])=>id===key)?.[0]??"dashboard";
  return {tab,org,creating:key==="new",sub,filters:new URLSearchParams(search)};
}

export default function Workspace({user,exit}:{user:Operator;exit:()=>void}) {
  const [hash,go]=useState(()=>location.hash);
  const {tab,org,creating,sub,filters}=route(hash);
  const [revision,refresh]=useState(0);
  const [message,notify]=useState("");
  const [created,added]=useState("");
  const [error,fail]=useState("");
  const drawer=useRef<HTMLDialogElement>(null);
  const main=useRef<HTMLElement>(null);
  const detail=useResource<Details>(org?"/organizations/"+org:null,revision,0,"platform");
  const record=detail.data?.organization;
  const props={revision,user};
  useEffect(()=>{
    const navigate=()=>{
      go(location.hash);notify("");added("");fail("");
      drawer.current?.close();
    };
    window.addEventListener("hashchange",navigate);
    return ()=>window.removeEventListener("hashchange",navigate);
  },[]);
  useEffect(()=>{
    window.scrollTo(0,0);
    main.current?.focus({preventScroll:true});
  },[hash]);
  useEffect(()=>{
    if(!message||created)return;
    const time=window.setTimeout(()=>notify(""),4200);
    return ()=>window.clearTimeout(time);
  },[message,created]);
  function leave(){
    history.replaceState(null,"",location.pathname);exit();
  }
  async function logout(){
    try{
      await request("/logout","POST",{},user.csrf,undefined,"platform");
      leave();
    }catch(err){fail(errorText(err));}
  }
  function reload(note:string){
    refresh(x=>x+1);notify(note);fail("");
  }
  function saved(row:Customer) {
    if(creating)added(row.slug);
    history.replaceState(null,"","#list");
    go("#list");reload(row.name+(creating?" 기관을 생성했습니다.":" 설정을 저장했습니다."));
  }
  const layout = useMenuPlacement(true);
  const counts = useResource<Partial<Record<Tab, number>>>("/menu-counts", revision, 15000, "platform");
  const items = tabs.map(([id, label, short, group]) => ({
    id, label, short, group, icon: icons[id], count: counts.data?.[id],
  }));
  return <WorkspaceFrame className="op-shell" placement={layout.placement} roleName="서비스 운영"
    current={items.find(item=>item.id===tab)?.label ?? ""}>
    <a className="skip" href="#op-content" onClick={event=>{event.preventDefault();main.current?.focus();}}>본문으로 이동</a>
    <header className="topbar">
      <button className="menu icon" aria-label="메뉴 열기" onClick={()=>drawer.current?.showModal()}><Menu/></button>
      <a className="brand-link" href="#dashboard" aria-label="MVPASS 서비스 운영 현황"><Brand operator/></a>
      <span className="op-badge">서비스 운영</span>
      <HeaderMenu items={items} current={tab} layout={layout}/>
      <div className="tools">
        <UnifiedSearch key={hash} area="platform" user={user} items={items}/>
        <DeskActions/>
        <button className="tool-button refresh-tool" aria-label="새로고침" data-tip="새로고침" onClick={()=>reload("최신 정보를 불러왔습니다.")}><RefreshCw/></button>
        <a className="tool-button" href="#changes" aria-label="운영 이력" data-tip="변경 이력"><ClipboardList/></a>
        <a className="tool-button quick-tool" href="#new" aria-label="새 기관 등록"><Plus/><span>기관 등록</span></a>
        <ToolPopup label="운영자 계정" className="account-tool" icon={<AccountLabel login={user.login}/>}>
          <div className="profile"><b>{user.login}</b><small>MVPASS 서비스 운영자</small></div>
          <a className="tool-choice" href="#account"><UserCircle2/>내 계정</a>
          <button className="tool-choice" type="button" onClick={logout}><LogOut/>로그아웃</button>
        </ToolPopup>
      </div>
    </header>
    <WorkspaceNavigation placement={layout.placement} drawer={drawer} items={items} current={tab} operator
      context={<div className="op-profile"><strong>{user.login}</strong><span>MVPASS 서비스 운영자</span></div>}>
      <a href="#new" className="btn primary" onClick={()=>drawer.current?.close()}><Plus/>기관 추가</a>
      <button className="btn" onClick={()=>{drawer.current?.close();reload("최신 정보를 불러왔습니다.");}}>새로고침</button>
      <button className="btn" onClick={()=>{drawer.current?.close();void logout();}}>로그아웃</button>
    </WorkspaceNavigation>
    <div className="workarea">
      <WindowStrip items={items} current={tab} route={hash} initial={["users"]}/>
      <main className="op-main" id="op-content" ref={main} tabIndex={-1}>
        {error&&<p className="notice error" role="alert">{error}</p>}
        {message&&<div className="op-success"><strong role="status">{message}</strong>
          {created&&<CustomerLinks slug={created}/>}
          <button aria-label="알림 닫기" className="icon" onClick={()=>{notify("");added("");}}><X/></button>
        </div>}
        {org||creating?<>
          <a className="op-back" href={"#"+(tab==="changes"?"list":tab)}><ArrowLeft aria-hidden size={17}/>{tab==="approvals" ? "전체 기기 승인" : "기관 목록"}</a>
          {creating?<CustomerEditor key="new" user={user} saved={saved} reload={()=>reload("")}/>:
          !record||!detail.data?<Loading shape="form" error={detail.error}/>:<>
            <div className="op-title op-organization"><div><div className="op-org-heading"><h1>{record.name}</h1>
              <Pill tone={record.enabled?"good":"warn"}>{record.enabled?"이용 중":"일시 중지"}</Pill></div>
              <p>{tenantLabel(record.slug)}.mvpass.kr · {user.plans[record.plan]}</p></div>
              <WorkspaceLinks org={record} detail/>
            </div>
            <nav aria-label="기관 세부 설정" className="op-sections">{sections.map(([key,text])=>
              <a key={key} aria-current={key===sub?"page":undefined} href={"#"+record.id+(key==="list"?"":"/"+key)}>{text}</a>
            )}</nav>
            <div key={record.id+"-"+record.revision+sub}>
              {sub==="list"&&<CustomerEditor user={user} details={detail.data} saved={saved} reload={()=>reload("")}/>}
              {sub==="branding"&&<OperatorBrandSettings org={record} {...props} onSaved={reload}/>}
              {sub==="access"&&<AccessSettings org={record} {...props} onSaved={reload}/>}
              {sub==="staff"&&<Administrators org={record} {...props} onSaved={reload}/>}
              {sub==="approvals"&&<FaceApprovals org={record} {...props} onSaved={reload}/>}
              {sub==="changes"&&<History org={record} {...props}/>}
            </div>
          </>}
        </>:tab==="dashboard"||tab==="features"?<OverviewPage {...props} counts={counts.data} key={hash} features={tab==="features"} initialTrends={filters.get("view")==="trends"}/>:
          tab==="users"?<UserDirectory key={hash} {...props} filters={filters} onSaved={reload}/>:
          tab==="approvals"?<FaceApprovals key={hash} {...props} initialDevice={filters.get("device")} initialStatus={filters.get("status")} onSaved={reload}/>:tab==="inquiries"?<Inquiries key={hash} {...props} onSaved={()=>refresh(x=>x+1)} initialReceipt={filters.get("receipt")} initialStatus={filters.get("status")}/>:tab==="oauth"?<SocialSettings {...props}/>:tab==="ota"?<Updates {...props}/>:tab==="changes"?<History {...props}/>:tab==="account"?<MyAccount {...props} logout={logout} exit={leave} onChanged={reload}/>:
            <OrganizationList {...props} key={hash} mode={tab} filters={filters}/>}
      </main>
    </div>
  </WorkspaceFrame>;
}
