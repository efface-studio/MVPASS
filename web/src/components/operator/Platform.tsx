"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Building2, ChevronRight, LogOut, Plus, Search } from "lucide-react";
import { errorText, query, request, textField, useResource } from "@/lib/api";
import { origin } from "@/lib/publicSite";
import { Brand, Empty, Loading, Pager, Pill } from "../Shared";
import { CustomerLinks } from "./CustomerLinks";
import { CustomerEditor } from "./CustomerEditor";
import { updated, type Customer, type Details, type Operator } from "./options";

type Directory = {items:Customer[]; total:number; all_count:number; active:number};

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

function Workspace({user,exit}:{user:Operator;exit:()=>void}) {
  const [view,go]=useState("list");
  const [page,setPage]=useState(0);
  const [q,search]=useState("");
  const [status,filter]=useState("");
  const [revision,refresh]=useState(0);
  const [message,notify]=useState("");
  const [created,added]=useState("");
  const [error,fail]=useState("");
  const listing=view==="list";
  const creating=view==="new";
  const list=useResource<Directory>(listing?"/organizations"+query({q,enabled:status,offset:page*25}):null,revision,0,"platform");
  const detail=useResource<Details>(listing||creating?null:"/organizations/"+view,revision,0,"platform");
  useEffect(()=>{
    const route=()=>{
      const hash=location.hash.slice(1);
      go(hash==="new"||/^[a-f0-9-]{36}$/.test(hash)?hash:"list");
      notify(""); added(""); fail("");
    };
    route();
    window.addEventListener("hashchange",route);
    return ()=>window.removeEventListener("hashchange",route);
  },[]);
  useEffect(()=>{
    window.scrollTo(0,0);
    document.querySelector<HTMLElement>(".op-main")?.focus({preventScroll:true});
  },[view]);
  async function logout(){
    try{
      await request("/logout","POST",{},user.csrf,undefined,"platform");
      history.replaceState(null,"",location.pathname);
      exit();
    }catch(err){fail(errorText(err));}
  }
  function saved(row:Customer) {
    if(creating){search("");filter("");setPage(0);added(row.slug);}
    history.replaceState(null,"",location.pathname);
    go("list");refresh(x=>x+1);
    notify(row.name+(creating?" 기관을 생성했습니다.":" 설정을 저장했습니다."));
    window.scrollTo(0,0);
  }
  return <div className="op-shell">
    <a className="skip" href="#op-content" onClick={event=>{event.preventDefault();document.getElementById("op-content")?.focus();}}>본문으로 이동</a>
    <header className="op-header"><div>
      <a href="#list" aria-label="MVPASS 기관 목록"><Brand operator/><span>서비스 운영</span></a>
      <div className="actions"><span>{user.login}</span><button type="button" className="btn" onClick={logout}><LogOut aria-hidden/>로그아웃</button></div>
    </div></header>
    <main className="op-main" id="op-content" tabIndex={-1}>
      {error && <p className="notice error" role="alert">{error}</p>}
      {listing ? <>
        <div className="op-title">
          <div><h1>기업·기관 관리</h1>
            <p>기관을 등록하고 사용할 기능을 설정하세요.</p></div>
          <a className="btn primary" href="#new"><Plus aria-hidden/>기관 추가</a>
        </div>
        {message && <div className="op-success"><strong role="status">{message}</strong>{created&&<CustomerLinks slug={created}/>}</div>}
        <div className="op-tools">
          <div role="group" aria-label="이용 상태">
            {[["","전체",list.data?.all_count],["true","이용 중",list.data?.active],["false","일시 중지",list.data&&list.data.all_count-list.data.active]].map(([id,title,count])=>
              <button type="button" key={String(id)} aria-pressed={id===status} onClick={()=>{filter(String(id));setPage(0);}}>{title}<span>{count}</span></button>
            )}
          </div>
          <form className="search" role="search" onSubmit={e=>{e.preventDefault();setPage(0);search(textField(new FormData(e.currentTarget),"keyword").replace(/^https:\/\//i,"").replace(/\.mvpass\.kr(?:\/.*)?$/i,""));}}>
            <Search aria-hidden size={16}/><input name="keyword" maxLength={80} defaultValue={q} type="search" aria-label="기관명 또는 기관 주소" placeholder="기관명 또는 기관 주소" onChange={e=>{if(!e.target.value){search("");setPage(0);}}}/>
            <button type="submit" className="btn">검색</button>
          </form>
        </div>
        {!list.data ? <Loading error={list.error}/> : <>
          {list.data.items.length?<div className="op-directory">
            <div aria-hidden="true" className="op-row op-columns"><span>기업·기관명 / 기관 주소</span><span>등급</span><span>사용 기능</span><span>상태</span><span>최근 변경</span><span/></div>
            <ul aria-label="기관 목록">{list.data.items.map(row=><li key={row.id}>
              <a className="op-row" href={"#"+row.id}>
                <span className="op-name"><Building2 aria-hidden/><span><strong>{row.name}</strong><small>{row.slug}.mvpass.kr</small></span></span>
                <span>{user.plans[row.plan]}</span><span>{row.features.length}개 기능</span>
                <span><Pill tone={row.enabled?"good":"warn"}>{row.enabled?"이용 중":"일시 중지"}</Pill></span>
                <time dateTime={row.updated_at}>{updated(row.updated_at)}</time><ChevronRight aria-hidden size={18}/>
              </a>
            </li>)}</ul>
          </div>:<Empty>{q||status?"조건에 맞는 기관이 없습니다.":"등록된 기관이 없습니다. 기관 추가를 눌러 첫 기관을 개설하세요."}</Empty>}
          <Pager total={list.data.total} page={page} size={25} set={setPage}/>
        </>}
      </> : <>
        <a className="op-back" href="#list"><ArrowLeft aria-hidden size={17}/>기관 목록</a>
        {creating || detail.data ? <CustomerEditor key={view+(detail.data?.organization.revision??"")} user={user} details={creating?undefined:detail.data} saved={saved} reload={()=>refresh(r=>r+1)}/> : <Loading error={detail.error}/>}
      </>}
    </main>
  </div>;
}
