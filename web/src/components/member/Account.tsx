"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, Check, ChevronRight } from "lucide-react";
import PasswordField from "./PasswordField";
import { Recovery, type RecoveryMode } from "./Recovery";
import { errorText, request, textField, useResource } from "@/lib/api";
import type { Kind } from "@/lib/applications";
import { focusInvalidControl, readAnswers, type FormDefinition } from "@/lib/forms";
import { Picker } from "../Picker";
import { FormNotice, QuestionFields } from "../QuestionFields";
import { Loading } from "../Shared";

export interface Member {
  name:string;
  site:string;
  csrf:string;
  qr:boolean;
  clubs?:boolean;
  kinds:Kind[];
  expires_at:number;
}

type Choice={id:string;name:string;location:string};

function Credentials({signup=false,initial=""}:{signup?:boolean;initial?:string}) {
  return <>
    <label>아이디<input name="login" autoComplete="username" autoCapitalize="none" spellCheck={false}
      defaultValue={initial} placeholder={signup?"영문, 숫자, 마침표, 밑줄, 하이픈":"아이디 입력"}
      pattern="[a-zA-Z0-9._\-]+" maxLength={64} required/></label>
    <PasswordField create={signup}/>
  </>;
}

function Signup({organization,back,complete}:{organization:string;back:()=>void;complete:()=>void}){
  const sites=useResource<Choice[]>("/signup",0,0,"member");
  const [selection,choose]=useState("");
  const [error,fail]=useState("");
  const [busy,wait]=useState(false);
  const id=selection||sites.data?.[0]?.id;
  const form=useResource<FormDefinition>(id?"/signup/"+id:null,0,0,"member");
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!id||busy||!form.data)return;
    if(focusInvalidControl(e.currentTarget)){fail("필수 정보와 입력 형식을 확인해 주세요.");return;}
    const data=new FormData(e.currentTarget);
    wait(true);fail("");
    try {
      await request("/signup","POST",{site_id:id,login:textField(data,"login"),password:data.get("password"),
        name:textField(data,"name"),form:readAnswers(data),consent:"web-members-v1"},undefined,undefined,"member");
      complete();
    } catch(err){fail(errorText(err));}finally{wait(false);}
  }
  return <section className="member-access member-signup">
    <button type="button" className="link member-back" onClick={back} disabled={busy}><ArrowLeft size={18}/>로그인으로</button>
    <h2>회원가입 신청</h2>
    {sites.data&&sites.data.length>0&&<p className="access-intro">가입할 사업장을 선택하고 정보를 입력하세요. 담당자가 승인하면 로그인할 수 있어요.</p>}
    {!sites.data?<Loading error={sites.error}/>:!sites.data.length?<p className="member-missing">현재 가입 신청을 받는 사업장이 없습니다. 기관에 문의해 주세요.</p>:
      <form className="member-form" onSubmit={submit} noValidate>
        <fieldset disabled={busy}>
          <label>가입 사업장<Picker label="가입 사업장" value={id??""} onChange={choose} required
            options={sites.data.map(s=>({value:s.id,label:s.name+(s.location?" · "+s.location:"")}))}/></label>
          <Credentials signup/>
          <label>이름<input name="name" autoComplete="name" maxLength={80} required placeholder="이름 입력"/></label>
          {!form.data?<Loading error={form.error}/>:<>
            <FormNotice form={form.data}/>
            <QuestionFields key={id} form={form.data}/>
            <div className="request-consent" key={"consent-"+id}>
              <details><summary>개인정보 수집·이용 안내</summary>
                <p>{organization}에서 회원 확인과 서비스 제공을 위해 아이디, 비밀번호, 이름, 가입 사업장{form.data.fields.map(q=>" · "+q.label)} 정보를 받습니다. 선택 항목은 작성한 경우에만 수집합니다.</p>
                <p>승인 전에는 30일 동안 신청을 검토하며 반려하면 신청 정보를 삭제합니다. 승인 후 계정 정보는 계정을 해지할 때까지, 회원 정보와 가입 응답은 기관에서 사용자 등록을 삭제할 때까지 보관합니다. 동의를 거부할 수 있으며 이 경우 웹에서 가입하기 어렵습니다.</p>
              </details>
              <label className="check"><input type="checkbox" required/>개인정보 수집·이용에 동의합니다. (필수)</label>
            </div>
          </>}
        </fieldset>
        {error&&<p className="notice error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy||!form.data}>{busy?"신청 중":"가입 신청"}</button>
      </form>}
  </section>;
}

type Mode = "login"|"signup"|"sent"|"changed"|RecoveryMode;
type AccountProps = {organization:string; slug:string; enter:(m:Member)=>void};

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

export function Account({organization,slug,enter}:AccountProps) {
  const key="mvpass.member."+slug+".login";
  const [initial,prefill]=useState(()=>savedId(key));
  const [save,toggle]=useState(!!initial);
  const [mode,show]=useState<Mode>("login");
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
      const person=await request<Member>("/login","POST",{login:id,password:data.get("password")},undefined,undefined,"member");
      remember(key,save?id:"");
      enter(person);
    }catch(err){fail(errorText(err));}finally{wait(false);}
  }

  if(mode==="signup")return <Signup organization={organization} back={()=>open("login")} complete={()=>open("sent")}/>;
  if(mode==="lookup"||mode==="reset")return <Recovery mode={mode} organization={organization} back={()=>open("login")}
    complete={found=>{
      if(found){prefill(found);toggle(found===savedId(key));}
      open(found?"login":"changed");
    }}/>;

  return <section className="member-access member-signin">
    <h2>회원 로그인</h2>
    {mode==="sent"&&<p className="notice" role="status"><Check aria-hidden size={16}/> 가입 신청을 받았습니다. 관리자가 승인하면 로그인할 수 있습니다.</p>}
    {mode==="changed"&&<p className="notice" role="status"><Check aria-hidden size={16}/> 비밀번호가 변경되었습니다. 새 비밀번호로 로그인하세요.</p>}
    <form className="member-form" onSubmit={login}>
      <fieldset disabled={busy}>
        <Credentials initial={initial}/>
        <label className="check remember-id">
          <input type="checkbox" checked={save} onChange={e=>{
            toggle(e.target.checked);
            if(!e.target.checked){remember(key,"");prefill("");}
          }}/>아이디 저장
        </label>
      </fieldset>
      {error&&<p className="notice error" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy}>{busy?"로그인 중":"로그인"}</button>
    </form>
    <div className="member-recovery">
      <button type="button" disabled={busy} onClick={()=>open("lookup")}>아이디 찾기</button>
      <button type="button" disabled={busy} onClick={()=>open("reset")}>비밀번호 재설정</button>
    </div>
    <div className="member-join">
      <span>처음 이용하시나요?</span>
      <button type="button" className="link" disabled={busy} onClick={()=>open("signup")}>회원가입<ChevronRight size={16} aria-hidden/></button>
    </div>
  </section>;
}
