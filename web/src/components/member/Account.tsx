"use client";

import dynamic from "next/dynamic";
import { useState, type FormEvent, type ReactNode } from "react";
import { Check } from "lucide-react";
import { providers, type SocialConnection } from "@/lib/social";
import {saveBeforeRedirect,type MemberSelection} from "@/lib/memberSelection";
import { SignInChoices } from "./SocialSignIn";
import { LoginPreferences } from "../LoginPreferences";
import PasswordField from "./PasswordField";
import {Credentials,LinkConsent} from "./AccountFields";
import { ReceiptProof, SignupStatus } from "./SignupStatus";
import { useAccountTrail } from "./useAccountTrail";
import { errorText, request, textField } from "@/lib/api";
import type {PortalOptions} from "@/lib/servicePolicy";
import type { Kind } from "@/lib/applications";
import { PortalLoading } from "./Portal";
import type { EnrollmentResult } from "../center/Enrollment";

const Signup=dynamic(()=>import("./Signup"),{loading:()=> <PortalLoading shape="form"/>});
const Recovery=dynamic(()=>import("./Recovery").then(m=>m.Recovery),{loading:()=> <PortalLoading shape="form"/>});

export interface Member extends PortalOptions {
  name:string;
  site:string;
  csrf:string;
  qr:boolean;
  room_companions?:boolean;
  clubs?:boolean;
  kinds:Kind[];
  history_kinds?:Kind[];
  visit_purposes?:("attendance"|"reservation")[];
  expires_at:number;
  site_id?:string;
}

type AccountProps = {guestSites?:ReactNode;selection?:MemberSelection;signup?:boolean;link?: SocialConnection; cancelLink?:()=>void; csrf?:string; organization:string; slug:string; enter:(m:Member)=>void; branch?:string; start?:"login"|"signup"};

function savedId(key:string){
  try{
    const value=window.localStorage.getItem(key)??"";
    return /^[a-zA-Z0-9._-]{1,64}$/.test(value)?value:"";
  }catch{return "";}
}

function remember(key:string,value:string){
  try{
    if(value)window.localStorage.setItem(key,value);
    else window.localStorage.removeItem(key);
  }catch{
    // Private browsing may prohibit storage. Authentication still works.
  }
}

export function Account({guestSites,organization,slug,enter,branch,selection,start="login",signup=true,link:pending,cancelLink,csrf}:AccountProps) {
  const key="mvpass.member."+slug+".login";
  const [initial,prefill]=useState(()=>savedId(key));
  const [save,toggle]=useState(!!initial);
  const [autoLogin,keepLogin]=useState(pending?.auto_login ?? true);
  const [result,received]=useState<EnrollmentResult>();
  const [linked,completed]=useState(false);
  const link=linked?undefined:pending;
  const [error,fail]=useState("");
  const [busy,wait]=useState(false);

  const {mode,step,open,back,finish,edit}=useAccountTrail(start,()=>fail(""));
  async function login(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const data=new FormData(e.currentTarget);
    const id=textField(data,"login");
    wait(true);fail("");
    try{
      const person=await request<Member>(link?"/oauth/connect":"/login","POST",{
        login:link?.signed_in?undefined:id,password:data.get("password"),ticket:link?.ticket,consent:link?"member-social-v1":undefined,
        auto_login:link?.signed_in?undefined:autoLogin,
      },csrf,undefined,"member");
      if(!link?.signed_in)remember(key,save?id:"");
      enter(person);
    }catch(err){fail(errorText(err));}finally{wait(false);}
  }

  if(mode==="signup")return <Signup link={link} organization={organization} branch={branch} step={step}
    advance={next=>open("signup",next)} back={back} edit={edit}
    complete={res=>{if(link)completed(true);received(res);finish("sent");}}/>;
  if(mode==="status")return <SignupStatus back={()=>back()}/>;
  if(mode==="lookup"||mode==="reset")return <Recovery mode={mode} organization={organization} back={()=>back()}
    complete={found=>{
      if(found){prefill(found);toggle(found===savedId(key));}
      finish(found?"login":"changed");
    }}/>;

  return <><section className="member-access member-signin">
    <h2>{link?providers[link.provider].name+" 계정 연결":"회원 로그인"}</h2>
    {selection&&!link&&mode==="login"&&<p className="social-info">
      로그인 후 선택한 {selection.kind==="room"?"공간 예약을":"물품 대여를"} 이어갈 수 있어요.
    </p>}
    {link&&<p className="social-info">{link.signed_in?"현재 로그인한 회원의 비밀번호를 입력해 주세요.":organization+" 회원이라면 기존 아이디로 한 번만 로그인해 주세요."+(signup?" 처음이라면 아래에서 회원가입을 진행해 주세요.":"")}</p>}
    {mode==="sent"&&result&&(result.pending_days||result.state==="active")&&<div className="yc-enrolled" role="status">
      {result.state==="active"?<><strong>가입이 완료됐습니다.</strong><p>회원번호 <b>{result.number}</b></p><p>회원번호는 로그인 후 내 정보에서도 확인할 수 있습니다.</p></>:<><strong>법정대리인 동의 확인을 기다리고 있어요.</strong><p>{result.pending_days}일 이내에 지점 담당자에게 동의 증빙을 제출해 주세요. 승인 후 로그인하면 회원번호를 확인할 수 있습니다.</p></>}
    </div>}
    {mode==="sent"&&!result?.pending_days&&result?.state!=="active"&&<p className="notice" role="status"><Check aria-hidden size={16}/> 가입 신청을 받았습니다. 관리자가 승인하면 로그인할 수 있습니다.</p>}
    {mode==="sent"&&result?.receipt&&result.expires_at&&<ReceiptProof code={result.receipt} expires={result.expires_at}/>}
    {mode==="changed"&&<p className="notice" role="status"><Check aria-hidden size={16}/> 비밀번호가 변경되었습니다. 새 비밀번호로 로그인하세요.</p>}
    <form className="member-form" onSubmit={login}>
      <fieldset disabled={busy}>
        {link?.signed_in?<PasswordField/>:<><Credentials initial={initial}/>
        <LoginPreferences busy={busy} autoLogin={autoLogin} onChange={keepLogin}>
          <label className="check">
            <input type="checkbox" checked={save} onChange={e=>{
              toggle(e.target.checked);
              if(!e.target.checked){remember(key,"");prefill("");}
            }}/>아이디 저장
          </label>
        </LoginPreferences></>}
        {link&&<LinkConsent link={link}/>}
      </fieldset>
      {error&&<p className="notice error" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy}>{busy?"확인 중":link?"확인하고 연결하기":"로그인"}</button>
    </form>
    {!link?.signed_in&&<><div className="member-recovery">
      <button type="button" disabled={busy} onClick={()=>open("lookup")}>아이디 찾기</button>
      <button type="button" disabled={busy} onClick={()=>open("reset")}>비밀번호 재설정</button>
      {!link&&!(mode==="sent"&&result?.state==="active")&&<button type="button" disabled={busy} onClick={()=>open("status")}>가입 신청 확인</button>}
    </div>
    {!link&&<SignInChoices autoLogin={autoLogin} beforeRedirect={()=>saveBeforeRedirect(slug,selection)}/>}
    {signup?<div className="member-join">
      <button type="button" className="btn" disabled={busy} onClick={()=>open("signup")}>회원가입</button>
    </div>:<p className="signup-closed">현재 온라인 회원가입 접수가 닫혀 있습니다.</p>}</>}
    {link&&<button type="button" className="link social-cancel" disabled={busy} onClick={cancelLink}>연결하지 않고 돌아가기</button>}
  </section>
    {!link&&guestSites}
  </>;
}
