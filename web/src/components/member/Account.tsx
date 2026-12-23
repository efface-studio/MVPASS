"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, Check, ChevronRight } from "lucide-react";
import { providers, type SocialConnection } from "@/lib/social";
import { SignInChoices } from "./SocialSignIn";
import PasswordField from "./PasswordField";
import { Recovery, type RecoveryMode } from "./Recovery";
import { errorText, request, textField, useResource } from "@/lib/api";
import type {PortalOptions,ProfileRules} from "@/lib/servicePolicy";
import type { Kind } from "@/lib/applications";
import { focusInvalidControl, readAnswers, type FormDefinition } from "@/lib/forms";
import { Picker } from "../Picker";
import { FormNotice, QuestionFields } from "../QuestionFields";
import { PortalLoading } from "./Portal";
import { EnrollmentFields,enrollment,type EnrollmentResult } from "../center/Enrollment";

export interface Member extends PortalOptions {
  name:string;
  site:string;
  csrf:string;
  qr:boolean;
  clubs?:boolean;
  kinds:Kind[];
  history_kinds?:Kind[];
  expires_at:number;
  site_id?:string;
}

type Choice={id:string;name:string;location:string}&({member_profile?:false}|({member_profile:true;today:string}&ProfileRules));

function Credentials({signup=false,initial=""}:{signup?:boolean;initial?:string}) {
  return <>
    <label>아이디<input name="login" autoComplete="username" autoCapitalize="none" spellCheck={false}
      defaultValue={initial} placeholder={signup?"영문, 숫자, 마침표, 밑줄, 하이픈":"아이디 입력"}
      pattern="[a-zA-Z0-9._\-]+" maxLength={64} required/></label>
    <PasswordField create={signup}/>
  </>;
}

function Signup({organization,branch,back,complete,link}:{link?:SocialConnection;organization:string;branch?:string;back:()=>void;complete:(response?:EnrollmentResult)=>void}){
  const sites=useResource<Choice[]>("/signup",0,0,"member");
  const [selection,choose]=useState("");
  const [error,fail]=useState("");
  const [busy,wait]=useState(false);
  const selected=sites.data?.find(s=>s.id===(selection||branch))??sites.data?.[0];
  const id=selected?.id;
  const rules=selected?.member_profile?selected:undefined;
  const today=rules?.today;
  const form=useResource<FormDefinition>(id?"/signup/"+id:null,0,0,"member");
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!id||busy||!form.data)return;
    if(focusInvalidControl(e.currentTarget)){fail("필수 정보와 입력 형식을 확인해 주세요.");return;}
    const data=new FormData(e.currentTarget);
    wait(true);fail("");
    try {
      const signup={site_id:id,login:textField(data,"login"),password:data.get("password"),
        name:textField(data,"name"),form:readAnswers(data),consent:"web-members-v1",center:rules?enrollment(data,rules.today,rules):undefined};
      const result=await request<EnrollmentResult>(link?"/oauth/register":"/signup","POST",
        link?{ticket:link.ticket,signup,consent:"member-social-v1"}:signup,undefined,undefined,"member");
      complete(rules?{...result,pending_days:rules.pending_days}:undefined);
    } catch(err){fail(errorText(err));}finally{wait(false);}
  }
  return <section className="member-access member-signup">
    <button type="button" className="link member-back" onClick={back} disabled={busy}><ArrowLeft size={18}/>로그인으로</button>
    <h2>{today?"회원가입":"회원가입 신청"}</h2>
    {link&&<p className="social-info">{providers[link.provider].name} 계정을 이 기관의 새 회원 정보에 연결합니다.</p>}
    {sites.data&&sites.data.length>0&&<p className="access-intro">{today?"실제 이용자의 정보를 입력해 주세요.":"가입 신청 후 담당자가 승인하면 로그인할 수 있어요."}</p>}
    {!sites.data?<PortalLoading error={sites.error}/>:!sites.data.length?<p className="member-missing">현재 가입 신청을 받는 사업장이 없습니다. 기관에 문의해 주세요.</p>:
      <form className="member-form" onSubmit={submit} noValidate>
        <fieldset disabled={busy}>
          {sites.data.length>1?<label>{today?"가입 지점":"가입 사업장"}<Picker label={today?"가입 지점":"가입 사업장"} value={id??""} onChange={choose} required
            options={sites.data.map(s=>({value:s.id,label:s.name+(s.location?" · "+s.location:"")}))}/></label>:
            selected?.name!==organization&&<p className="member-branch-label">{selected?.name}</p>}
          <Credentials signup/>
          {today&&<PasswordField create name="repeat" label="비밀번호 확인"/>}
          <h3 className="form-part">이용자 정보</h3>
          <label>{today?"실제 이용자 이름":"이름"}<input name="name" autoComplete={today?"off":"name"} maxLength={80} required placeholder="이름 입력"/></label>
          {!form.data?<PortalLoading error={form.error}/>:<>
            <FormNotice form={form.data}/>
            {link&&<LinkConsent link={link}/>}
            <QuestionFields key={id} form={form.data}/>
            {rules?<EnrollmentFields key={id+"-center"} rules={rules} today={rules.today} organization={organization} form={form.data}/>:<div className="request-consent" key={"consent-"+id}>
              <details><summary>개인정보 수집·이용 안내</summary>
                <p>{organization}에서 회원 확인과 서비스 제공을 위해 아이디, 비밀번호, 이름, 가입 사업장{form.data.fields.map(q=>" · "+q.label)} 정보를 받습니다. 선택 항목은 작성한 경우에만 수집합니다.</p>
                <p>승인 전에는 30일 동안 신청을 검토하며 반려하면 신청 정보를 삭제합니다. 승인 후 계정 정보는 계정을 해지할 때까지, 회원 정보와 가입 응답은 기관에서 사용자 등록을 삭제할 때까지 보관합니다. 동의를 거부할 수 있으며 이 경우 웹에서 가입하기 어렵습니다.</p>
              </details>
              <label className="check"><input type="checkbox" required/>개인정보 수집·이용에 동의합니다. (필수)</label>
            </div>}
          </>}
        </fieldset>
        {error&&<p className="notice error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy||!form.data}>{busy?"신청 중":today?"동의하고 가입하기":"가입 신청"}</button>
      </form>}
  </section>;
}

function LinkConsent({link}:{link:SocialConnection}) {
  return <label className="check social-consent">
    <input type="checkbox" required/>
    <span>{providers[link.provider].name} 계정 연결에 동의합니다.
      <small>로그인에 필요한 식별값을 기관별로 변환해 연결 해제 또는 회원 탈퇴 시까지 보관합니다.</small>
    </span>
  </label>;
}

type Mode = "login"|"signup"|"sent"|"changed"|RecoveryMode;
type AccountProps = {signup?:boolean;link?: SocialConnection; cancelLink?:()=>void; csrf?:string; organization:string; slug:string; enter:(m:Member)=>void; branch?:string; start?:"login"|"signup"};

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

export function Account({organization,slug,enter,branch,start="login",signup=true,link:pending,cancelLink,csrf}:AccountProps) {
  const key="mvpass.member."+slug+".login";
  const [initial,prefill]=useState(()=>savedId(key));
  const [save,toggle]=useState(!!initial);
  const [mode,show]=useState<Mode>(start);
  const [result,received]=useState<EnrollmentResult>();
  const [linked,completed]=useState(false);
  const link=linked?undefined:pending;
  const [error,fail]=useState("");
  const [busy,wait]=useState(false);

  function open(next:Mode){
    show(next);fail("");
    window.scrollTo({top:0});
  }
  async function login(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const data=new FormData(e.currentTarget);
    const id=textField(data,"login");
    wait(true);fail("");
    try{
      const person=await request<Member>(link?"/oauth/connect":"/login","POST",{
        login:link?.signed_in?undefined:id,password:data.get("password"),ticket:link?.ticket,consent:link?"member-social-v1":undefined
      },csrf,undefined,"member");
      if(!link?.signed_in)remember(key,save?id:"");
      enter(person);
    }catch(err){fail(errorText(err));}finally{wait(false);}
  }

  if(mode==="signup")return <Signup link={link} organization={organization} branch={branch} back={()=>open("login")} complete={res=>{if(link)completed(true);received(res);open("sent");}}/>;
  if(mode==="lookup"||mode==="reset")return <Recovery mode={mode} organization={organization} back={()=>open("login")}
    complete={found=>{
      if(found){prefill(found);toggle(found===savedId(key));}
      open(found?"login":"changed");
    }}/>;

  return <section className="member-access member-signin">
    <h2>{link?providers[link.provider].name+" 계정 연결":"회원 로그인"}</h2>
    {link&&<p className="social-info">{link.signed_in?"현재 로그인한 회원의 비밀번호를 입력해 주세요.":organization+" 회원이라면 기존 아이디로 한 번만 로그인해 주세요."+(signup?" 처음이라면 아래에서 회원가입을 진행해 주세요.":"")}</p>}
    {mode==="sent"&&result&&<div className="yc-enrolled" role="status">
      {result.state==="active"?<><strong>가입이 완료됐습니다.</strong><p>회원번호 <b>{result.number}</b></p><p>회원번호는 로그인 후 내 정보에서도 확인할 수 있습니다.</p></>:<><strong>법정대리인 동의 확인을 기다리고 있어요.</strong><p>{result.pending_days}일 이내에 지점 담당자에게 동의 증빙을 제출해 주세요. 승인 후 로그인하면 회원번호를 확인할 수 있습니다.</p></>}
    </div>}
    {mode==="sent"&&!result&&<p className="notice" role="status"><Check aria-hidden size={16}/> 가입 신청을 받았습니다. 관리자가 승인하면 로그인할 수 있습니다.</p>}
    {mode==="changed"&&<p className="notice" role="status"><Check aria-hidden size={16}/> 비밀번호가 변경되었습니다. 새 비밀번호로 로그인하세요.</p>}
    <form className="member-form" onSubmit={login}>
      <fieldset disabled={busy}>
        {link?.signed_in?<PasswordField/>:<><Credentials initial={initial}/>
        <label className="check remember-id">
          <input type="checkbox" checked={save} onChange={e=>{
            toggle(e.target.checked);
            if(!e.target.checked){remember(key,"");prefill("");}
          }}/>아이디 저장
        </label></>}
        {link&&<LinkConsent link={link}/>}
      </fieldset>
      {error&&<p className="notice error" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy}>{busy?"확인 중":link?"확인하고 연결하기":"로그인"}</button>
    </form>
    {!link?.signed_in&&<><div className="member-recovery">
      <button type="button" disabled={busy} onClick={()=>open("lookup")}>아이디 찾기</button>
      <button type="button" disabled={busy} onClick={()=>open("reset")}>비밀번호 재설정</button>
    </div>
    {!link&&<SignInChoices/>}
    {signup?<div className="member-join">
      <span>처음 이용하시나요?</span>
      <button type="button" className="link" disabled={busy} onClick={()=>open("signup")}>회원가입<ChevronRight size={16} aria-hidden/></button>
    </div>:<p className="signup-closed">현재 온라인 회원가입 접수가 닫혀 있습니다.</p>}</>}
    {link&&<button type="button" className="link social-cancel" disabled={busy} onClick={cancelLink}>연결하지 않고 돌아가기</button>}
  </section>;
}
