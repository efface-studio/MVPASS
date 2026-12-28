"use client";

import dynamic from "next/dynamic";
import {useEffect, useState, type FormEvent} from "react";
import {ArrowRight} from "lucide-react";
import {errorText,request,textField} from "@/lib/api";
import {origin} from "@/lib/publicSite";
import {Brand,Loading} from "../Shared";
import {SessionBoundary} from "../SessionBoundary";
import { ActivateAccount } from "../StaffAccess";
import PasswordField from "../member/PasswordField";
import {LoginPreferences} from "../LoginPreferences";
import type {Operator} from "./options";

const OrganizationWorkspace = dynamic(() => import("./OrganizationWorkspace"), { loading: () => <Loading shape="shell"/> });
const Workspace=dynamic(()=>import("./PlatformWorkspace"),{loading:()=> <Loading shape="shell"/>});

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
      done(await request<Operator>("/login","POST",{
        login:textField(form,"login"), password:form.get("password"), auto_login:form.has("auto_login"),
      },undefined,undefined,"platform"));
    }catch(err){fail(errorText(err));setBusy(false);}
  }
  return <main className="signin op-signin"><section className="sign-panel">
    <form method="post" onSubmit={login}>
      <a className="sign-brand" href={base+"/home"} aria-label="MVPASS 서비스 소개"><Brand operator/></a>
      <h1>서비스 운영자 로그인</h1>
      <p className="muted">MVPASS 운영자 전용입니다. <a className="op-link" href={base+"/admin"}>기관 관리자 로그인</a></p>
      <label>운영자 아이디<input name="login" required autoComplete="username" maxLength={64}/></label>
      <PasswordField toggleLabel="입력 내용"/>
      <LoginPreferences busy={busy} operator/>
      {error && <p className="notice error" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy}>{busy?"확인 중":"로그인"}<ArrowRight aria-hidden/></button>
    </form>
    <ActivateAccount area="platform"/>
  </section></main>;
}

export function Platform() {
  const [user,set]=useState<Operator|null>();
  useEffect(()=>{
    const ctrl = new AbortController();
    request<Operator>("/me","GET",undefined,undefined,ctrl.signal,"platform")
      .then(value=>{ if(!ctrl.signal.aborted)set(value); })
      .catch(()=>{ if(!ctrl.signal.aborted)set(null); });
    return ()=>ctrl.abort();
  },[]);
  if(user===undefined)return <Loading shape="shell"/>;
  const org = new URLSearchParams(location.search).get("workspace");
  if (user && org && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(org)) {
    return <OrganizationWorkspace key={org} org={org} user={user} />;
  }
  return user?<SessionBoundary area="platform" session={user} update={set}>
    <Workspace user={user} exit={()=>set(null)}/>
  </SessionBoundary>:<Login done={set}/>;
}
