"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, Check, Eye, EyeOff } from "lucide-react";
import { errorText, request, textField, useResource } from "@/lib/api";
import type { Kind } from "@/lib/applications";
import { readAnswers, type FormDefinition } from "@/lib/forms";
import { Picker } from "../Picker";
import { FormNotice, QuestionFields } from "../QuestionFields";
import { Loading } from "../Shared";

export interface Member {
  name:string;
  site:string;
  csrf:string;
  qr:boolean;
  kinds:Kind[];
  expires_at:number;
}

type Choice={id:string;name:string;location:string};

function Credentials({signup=false}:{signup?:boolean}) {
  const [visible,toggle]=useState(false);
  return <>
    <label>아이디<input name="login" autoComplete="username" autoCapitalize="none" spellCheck={false}
      placeholder={signup?"영문, 숫자, 마침표, 밑줄, 하이픈":"아이디 입력"} pattern="[a-zA-Z0-9._\-]+" maxLength={64} required/></label>
    <label>비밀번호
      <span className="member-password">
        <input name="password" autoComplete={signup?"new-password":"current-password"} type={visible?"text":"password"}
          minLength={signup?8:1} required maxLength={256} placeholder={signup?"8자 이상":"비밀번호 입력"}/>
        <button className="icon" type="button" aria-label={visible?"비밀번호 숨기기":"비밀번호 보기"} onClick={()=>toggle(!visible)}>
          {visible?<EyeOff/>:<Eye/>}
        </button>
      </span>
    </label>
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
    const invalid=e.currentTarget.querySelector<HTMLElement>('[data-empty="true"],:invalid');
    if(invalid){invalid.focus();fail("필수 정보와 입력 형식을 확인해 주세요.");return;}
    const data=new FormData(e.currentTarget);
    wait(true);fail("");
    try {
      await request("/signup","POST",{site_id:id,login:textField(data,"login"),password:data.get("password"),
        name:textField(data,"name"),form:readAnswers(data),consent:"web-members-v1"},undefined,undefined,"member");
      complete();
    } catch(err){fail(errorText(err));}finally{wait(false);}
  }
  return <section>
    <button type="button" className="link" onClick={back} disabled={busy}><ArrowLeft/>로그인으로</button>
    <h2>회원가입 신청</h2>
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

export function Account({organization,enter}:{organization:string;enter:(m:Member)=>void}) {
  const [mode,show]=useState<"login"|"signup"|"sent">("login");
  const [error,fail]=useState("");
  const [busy,wait]=useState(false);
  async function login(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    const data=new FormData(e.currentTarget);
    wait(true);fail("");
    try{
      enter(await request<Member>("/login","POST",{login:textField(data,"login"),password:data.get("password")},undefined,undefined,"member"));
    }catch(err){fail(errorText(err));}finally{wait(false);}
  }
  if(mode==="signup")return <Signup organization={organization} back={()=>show("login")} complete={()=>{show("sent");window.scrollTo({top:0});}}/>;
  return <section className="member-access">
    <h2>회원 로그인</h2>
    {mode==="sent"&&<p className="notice" role="status"><Check aria-hidden size={16}/> 가입 신청을 받았습니다. 관리자가 승인하면 로그인할 수 있습니다.</p>}
    <form className="member-form" onSubmit={login}>
      <fieldset disabled={busy}><Credentials/></fieldset>
      {error&&<p className="notice error" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy}>{busy?"로그인 중":"로그인"}</button>
      <button type="button" className="btn" disabled={busy} onClick={()=>{show("signup");fail("");}}>회원가입</button>
    </form>
  </section>;
}
