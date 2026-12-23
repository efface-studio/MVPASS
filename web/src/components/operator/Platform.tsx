"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Building2, ClipboardList, CloudUpload, Grip, Home, KeyRound, Layers3, LogOut, Menu, Plus, RefreshCw, Settings2, ShieldCheck, UserCircle2, X } from "lucide-react";
import { errorText, request, textField, useResource } from "@/lib/api";
import { origin } from "@/lib/publicSite";
import { Brand, Loading, Pill } from "../Shared";
import { DirectorySearch, ToolPopup } from "../ConsoleTools";
import { OperatorBrandSettings } from "../BrandSettings";
import { CustomerLinks } from "./CustomerLinks";
import { SocialSettings } from "./SocialSettings";
import { Updates } from "./Updates";
import { CustomerEditor } from "./CustomerEditor";
import { OrganizationList, OverviewPage } from "./Directory";
import { AccessSettings, Administrators, History, MyAccount } from "./Controls";
import { tabs, type Tab, type Customer, type Details, type Operator } from "./options";

function Login({done}:{done:(user:Operator)=>void}) {
  const base = typeof location!=="undefined" && location.hostname==="admin.mvpass.kr" ? origin : "";
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState("");
  async function login(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy)return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      done(await request<Operator>("/login","POST",{login:textField(form,"login"),password:form.get("password")},undefined,undefined,"platform"));
    }catch(err){fail(errorText(err));setBusy(false);}
  }
  return <main className="signin op-signin"><section className="sign-panel">
    <form method="post" onSubmit={login}>
      <a className="sign-brand" href={base+"/home"} aria-label="MVPASS 서비스 소개"><Brand operator/></a>
      <h1>서비스 운영자 로그인</h1>
      <p className="muted">MVPASS 운영자 전용입니다. <a className="op-link" href={base+"/admin"}>기관 관리자 로그인</a></p>
      <label>운영자 아이디<input name="login" required autoComplete="username" maxLength={64}/></label>
      <label>비밀번호<input name="password" type="password" required autoComplete="current-password" maxLength={256}/></label>
      {error && <p className="notice error" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy}>{busy?"확인 중":"로그인"}<ArrowRight aria-hidden/></button>
    </form>
  </section></main>;
}

export function Platform() {
  const [user,set]=useState<Operator|null>();
  useEffect(()=>{
    const ctrl = new AbortController();
    const logout=()=>set(null);
    window.addEventListener("mvpass:platform:logout",logout);
    request<Operator>("/me","GET",undefined,undefined,ctrl.signal,"platform")
      .then(value=>{ if(!ctrl.signal.aborted)set(value); })
      .catch(()=>{ if(!ctrl.signal.aborted)set(null); });
    return ()=>{ctrl.abort();window.removeEventListener("mvpass:platform:logout",logout);};
  },[]);
  if(user===undefined)return <Loading/>;
  return user?<Workspace user={user} exit={()=>set(null)}/>:<Login done={set}/>;
}

const icons={dashboard:Home,list:Building2,features:Layers3,access:Settings2,staff:ShieldCheck,oauth:KeyRound,ota:CloudUpload,changes:ClipboardList,account:UserCircle2};
const sections=[["list","기본 정보·기능"],["branding","로고·강조색"],["access","주소·이용 정책"],["staff","관리자·사업장"],["changes","변경 이력"]] as const;
function route(hash:string){
  const [path="",search]=hash.slice(1).split("?");
  const [key="",view]=path.split("/");
  const org=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(key)?key:"";
  const sub=sections.find(([id])=>id===view)?.[0]??"list";
  const tab:Tab=org?(sub==="branding"?"list":sub):key==="new"?"list":tabs.find(([id])=>id===key)?.[0]??"dashboard";
  return {tab,org,creating:key==="new",sub,filters:new URLSearchParams(search)};
}

function Workspace({user,exit}:{user:Operator;exit:()=>void}) {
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
  const links=<nav aria-label="운영 메뉴">{tabs.map(([key,label,short])=>{
    const Icon=icons[key];
    return <a key={key} href={"#"+key} aria-label={label} aria-current={tab===key?"page":undefined}
      onClick={()=>drawer.current?.close()}>
      <span className="rail-icon"><Icon aria-hidden/></span><span className="nav-short" aria-hidden>{short}</span>
      <span className="nav-full">{label}</span>
    </a>;
  })}</nav>;
  return <div className="shell op-shell">
    <a className="skip" href="#op-content" onClick={event=>{event.preventDefault();main.current?.focus();}}>본문으로 이동</a>
    <header className="topbar">
      <button className="menu icon" aria-label="메뉴 열기" onClick={()=>drawer.current?.showModal()}><Menu/></button>
      <a className="brand-link" href="#dashboard" aria-label="MVPASS 서비스 운영 현황"><Brand operator/></a>
      <span className="op-badge">서비스 운영</span>
      <div className="tools">
        <DirectorySearch subject="기관" placeholder="기관명 또는 기관 주소 검색" onSearch={value=>{
          location.hash="list?q="+encodeURIComponent(value.replace(/^https?:\/\//i,"").replace(/\.mvpass\.kr(?:\/.*)?$/i,""));
        }}/>
        <button className="tool-button refresh-tool" aria-label="새로고침" data-tip="새로고침" onClick={()=>reload("최신 정보를 불러왔습니다.")}><RefreshCw/></button>
        <a className="tool-button" href="#changes" aria-label="운영 이력" data-tip="변경 이력"><ClipboardList/></a>
        <a className="tool-button quick-tool" href="#new" aria-label="새 기관 등록"><Plus/><span>기관 등록</span></a>
        <ToolPopup label="운영자 계정" className="account-tool" icon={<span className="avatar">{user.login.charAt(0).toUpperCase()}</span>}>
          <div className="profile"><b>{user.login}</b><small>MVPASS 서비스 운영자</small></div>
          <a className="tool-choice" href="#account"><UserCircle2/>내 계정</a>
          <button className="tool-choice" type="button" onClick={logout}><LogOut/>로그아웃</button>
        </ToolPopup>
      </div>
    </header>
    <aside className="rail">
      <button className="rail-toggle" aria-label="전체 메뉴" aria-haspopup="dialog" onClick={()=>drawer.current?.showModal()}><Grip/></button>
      {links}
    </aside>
    <dialog className="drawer" ref={drawer} aria-label="전체 운영 메뉴">
      <header><Brand operator/><button className="icon" aria-label="메뉴 닫기" onClick={()=>drawer.current?.close()}><X/></button></header>
      <div className="op-profile"><strong>{user.login}</strong><span>MVPASS 서비스 운영자</span></div>
      {links}
      <a href="#new" className="btn primary" onClick={()=>drawer.current?.close()}><Plus/>기관 추가</a>
      <button className="btn" onClick={()=>{drawer.current?.close();void logout();}}>로그아웃</button>
    </dialog>
    <div className="workarea">
      <main className="op-main" id="op-content" ref={main} tabIndex={-1}>
        {error&&<p className="notice error" role="alert">{error}</p>}
        {message&&<div className="op-success"><strong role="status">{message}</strong>
          {created&&<CustomerLinks slug={created}/>}
          <button aria-label="알림 닫기" className="icon" onClick={()=>{notify("");added("");}}><X/></button>
        </div>}
        {org||creating?<>
          <a className="op-back" href={"#"+(tab==="changes"?"list":tab)}><ArrowLeft aria-hidden size={17}/>기관 목록</a>
          {creating?<CustomerEditor key="new" user={user} saved={saved} reload={()=>reload("")}/>:
          !record||!detail.data?<Loading error={detail.error}/>:<>
            <div className="op-title"><div><h1>{record.name}</h1><p>{record.slug}.mvpass.kr · {user.plans[record.plan]}</p></div>
              <Pill tone={record.enabled?"good":"warn"}>{record.enabled?"이용 중":"일시 중지"}</Pill>
            </div>
            <nav aria-label="기관 세부 설정" className="op-sections">{sections.map(([key,text])=>
              <a key={key} aria-current={key===sub?"page":undefined} href={"#"+record.id+(key==="list"?"":"/"+key)}>{text}</a>
            )}</nav>
            <div key={record.id+"-"+record.revision+sub}>
              {sub==="list"&&<CustomerEditor user={user} details={detail.data} saved={saved} reload={()=>reload("")}/>}
              {sub==="branding"&&<OperatorBrandSettings org={record} {...props} onSaved={reload}/>}
              {sub==="access"&&<AccessSettings org={record} {...props} onSaved={reload}/>}
              {sub==="staff"&&<Administrators org={record} {...props} onSaved={reload}/>}
              {sub==="changes"&&<History org={record} {...props}/>}
            </div>
          </>}
        </>:tab==="dashboard"||tab==="features"?<OverviewPage {...props} key={tab} features={tab==="features"}/>:
          tab==="oauth"?<SocialSettings {...props}/>:tab==="ota"?<Updates {...props}/>:tab==="changes"?<History {...props}/>:tab==="account"?<MyAccount user={user} logout={logout} exit={leave}/>:
            <OrganizationList {...props} key={hash} mode={tab} filters={filters}/>}
      </main>
    </div>
  </div>;
}
