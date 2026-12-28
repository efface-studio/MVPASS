"use client";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { SignupStep } from "./useAccountTrail";
import { ArrowLeft } from "lucide-react";
import { providers, type SocialConnection } from "@/lib/social";
import { errorText, request, textField, useResource } from "@/lib/api";
import type {ProfileRules} from "@/lib/servicePolicy";
import { focusInvalidControl, invalidControl, readAnswers, type FormDefinition } from "@/lib/forms";
import { Picker } from "../Picker";
import { FormNotice, QuestionFields } from "../QuestionFields";
import { PortalLoading } from "./Portal";
import { applicantAge, EnrollmentConsent, enrollment, PersonalFields, type EnrollmentResult } from "../center/Enrollment";
import PasswordField from "./PasswordField";
import {Credentials,LinkConsent} from "./AccountFields";

type Choice={id:string;name:string;location:string}&({member_profile?:false}|({member_profile:true;today:string}&ProfileRules));

function siteName(site:Choice) {
  return site.name+(site.location?" · "+site.location:"");
}

const steps=["계정 정보","이용자 정보","동의 및 가입"] as const;
type Props={
  link?:SocialConnection; organization:string; branch?:string;
  step:SignupStep; advance:(next:SignupStep)=>void; back:(step?:SignupStep)=>void; edit:()=>void;
  complete:(response?:EnrollmentResult)=>void;
};

function inputError(node:HTMLElement|null) {
  if(node?.closest(".social-consent"))return "간편 로그인 계정 연결에 동의해 주세요.";
  switch(node?.getAttribute("name")){
    case "login":return "아이디는 영문, 숫자, 마침표, 밑줄, 하이픈으로 입력해 주세요.";
    case "password":return "비밀번호를 8자 이상 입력해 주세요.";
    case "repeat":return "비밀번호를 한 번 더 입력해 주세요.";
    case "name":return "실제 이용자의 이름을 입력해 주세요.";
    case "birth":return "생년월일을 연도부터 여덟 자리로 입력해 주세요.";
    case "gender":return "성별을 선택해 주세요.";
    case "resident":return "거주 여부를 선택해 주세요.";
    case "guardian":return "법정대리인 이름을 입력해 주세요.";
    case "relation":return "법정대리인과 이용자의 관계를 입력해 주세요.";
    case "agreed":return "개인정보 수집·이용 동의가 필요합니다.";
    default:return "필수 정보와 입력 형식을 확인해 주세요.";
  }
}

export default function Signup({organization,branch,step,advance,back,edit,complete,link}:Props){
  const sites=useResource<Choice[]>("/signup",0,0,"member");
  const [selection,choose]=useState("");
  const [issue,report]=useState<{step:SignupStep;message:string}>();
  const error=issue?.step===step?issue.message:"";
  function fail(message:string,at:SignupStep=step){report(message?{step:at,message}:undefined);}
  const [busy,wait]=useState(false);
  const selected=sites.data?.find(s=>s.id===(selection||branch))??sites.data?.[0];
  const id=selected?.id;
  const rules=selected?.member_profile?selected:undefined;
  const invalidField=useRef<HTMLElement|null>(null);
  const [digits,setDigits]=useState("");
  const heading=useRef<HTMLHeadingElement>(null);
  const form=useResource<FormDefinition>(id?"/signup/"+id:null,0,0,"member");
  const applicant=rules?applicantAge(digits,rules.today,rules):undefined;
  const last=!rules||step===2;
  const siteTitle=rules?"가입 지점":"가입 사업장";

  useLayoutEffect(()=>{
    // Move focus before the next keystroke, including on browser Back/Forward.
    const invalid=invalidField.current;
    invalidField.current=null;
    if(invalid)invalid.focus();
    else heading.current?.focus({preventScroll:true});
  },[step]);

  function checkStep(root:HTMLFormElement,data:FormData){
    function problem(node:HTMLElement|null,message=inputError(node)){
      const section=node?.closest<HTMLFieldSetElement>("fieldset[data-step]");
      if(section?.hidden){
        const previous=section.dataset.step==="0"?0:1;
        fail(message,previous);
        invalidField.current=node;
        back(previous);
      }else {
        fail(message);
        node?.focus();
      }
      return false;
    }
    const invalid=invalidControl(root);
    if(invalid)return problem(invalid);
    const field=(name:string)=>root.querySelector<HTMLInputElement>('[name="'+name+'"]');
    const login=textField(data,"login");
    const password=String(data.get("password")??"");
    if([...password.trim()].length<8||password===login||password===login.toLowerCase()){
      return problem(field("password"),"비밀번호는 아이디와 다르게 8자 이상 입력해 주세요.");
    }
    if(password!==data.get("repeat")){
      return problem(field("repeat"),"비밀번호 확인이 일치하지 않습니다.");
    }
    if(step>0){
      const validName=(key:string)=>{
        const value=textField(data,key).normalize("NFC");
        return /\p{L}/u.test(value)&&!/[^\p{L} ·.'’-]/u.test(value);
      };
      if(!validName("name"))return problem(field("name"),"실제 이용자의 이름을 문자로 입력해 주세요.");
      if(!applicant)return problem(field("birth"),"생년월일을 다시 확인해 주세요.");
      if(step===2&&applicant.child){
        if(!validName("guardian"))return problem(field("guardian"),"법정대리인 이름을 문자로 입력해 주세요.");
        const relation=textField(data,"relation");
        if(!/\p{L}/u.test(relation)||/\p{Nd}/u.test(relation)){
          return problem(field("relation"),"법정대리인과 이용자의 관계를 문자로 입력해 주세요.");
        }
      }
    }
    return true;
  }

  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(!id||busy||!form.data)return;
    const root=e.currentTarget;
    const data=new FormData(root);
    if(rules){
      if(!checkStep(root,data))return;
      if(step<2){fail("");advance(step===0?1:2);return;}
    }else if(focusInvalidControl(root)){
      fail("필수 정보와 입력 형식을 확인해 주세요.");
      return;
    }
    wait(true);fail("");
    try {
      const signup={track_status:true,site_id:id,login:textField(data,"login"),password:data.get("password"),
        name:textField(data,"name"),form:readAnswers(data),consent:"web-members-v1",center:rules?enrollment(data,rules.today,rules):undefined};
      const result=await request<EnrollmentResult>(link?"/oauth/register":"/signup","POST",
        link?{ticket:link.ticket,signup,consent:"member-social-v1"}:signup,undefined,undefined,"member");
      if(root.isConnected)complete(rules?{...result,pending_days:rules.pending_days}:result);
    } catch(err){fail(errorText(err));}finally{wait(false);}
  }
  return <section className="member-access member-signup" data-guided={!!rules}>
    <div className="signup-top">
      <button type="button" className="link member-back" onClick={()=>{fail("");back();}} disabled={busy}>
        <ArrowLeft size={18} aria-hidden/>{step?"이전":"로그인으로"}
      </button>
      {rules&&<span>회원가입 <b>{step+1}</b> / {steps.length}</span>}
    </div>
    {rules&&<ol className="signup-progress" aria-label="회원가입 순서">
      {steps.map((title,i)=><li key={title} data-active={i<=step} aria-current={i===step?"step":undefined}>
        <span>{title}</span>
      </li>)}
    </ol>}
    <h2 ref={heading} tabIndex={-1}>{rules?steps[step]:sites.data?"회원가입 신청":"회원가입"}</h2>
    {link&&step===0&&<p className="social-info">{providers[link.provider].name} 계정을 이 기관의 새 회원 정보에 연결합니다.</p>}
    {!!sites.data?.length&&!rules&&<p className="access-intro">가입 신청 후 담당자가 승인하면 로그인할 수 있어요.</p>}
    {!sites.data?<PortalLoading shape="form" error={sites.error} retry={sites.retry}/>:!sites.data.length?<p className="member-missing">현재 가입 신청을 받는 사업장이 없습니다. 기관에 문의해 주세요.</p>:
      <form className="member-form" onSubmit={submit} noValidate onInput={edit} onChange={()=>{edit();if(error)fail("");}}>
        <fieldset data-step="0" disabled={busy} hidden={step!==0}>
          {sites.data.length>1&&selected?<label>{siteTitle}<Picker label={siteTitle+" · "+siteName(selected)} value={id} required
            onChange={value=>{edit();choose(value);setDigits("");fail("");}}
            options={sites.data.map(s=>({value:s.id,label:siteName(s)}))}/></label>:
            selected?.name!==organization&&<p className="member-branch-label">{selected?.name}</p>}
          <Credentials signup/>
          {rules&&<PasswordField create name="repeat" label="비밀번호 확인"/>}
        </fieldset>
        {!form.data?<PortalLoading shape="form" error={form.error} retry={form.retry}/>:<>
          <fieldset key={id} data-step="1" hidden={!!rules&&step!==1} disabled={busy||!!rules&&step===0}>
            {!rules&&<h3 className="form-part">이용자 정보</h3>}
            <label>{rules?"실제 이용자 이름":"이름"}<input name="name" autoComplete={rules?"off":"name"} maxLength={80} required placeholder="이름 입력"/></label>
            {rules&&<PersonalFields digits={digits} set={setDigits} applicant={applicant} rules={rules}/>}
            <FormNotice form={form.data}/>
            <QuestionFields form={form.data}/>
          </fieldset>
          {last&&<fieldset key={"consent-"+id+"-"+applicant?.birth} disabled={busy}>
            {rules&&applicant?<>
              {!applicant.child&&<p className="access-intro">{rules.name} 가입을 마치면 회원번호가 바로 발급됩니다.</p>}
              <EnrollmentConsent rules={rules} organization={organization} form={form.data} child={applicant.child}/>
            </>:
              !rules&&<div className="request-consent">
                <details><summary>개인정보 수집·이용 안내</summary>
                  <p>{organization}에서 회원 확인과 서비스 제공을 위해 아이디, 비밀번호, 이름, 가입 사업장{form.data.fields.filter(q=>q.visible).map(q=>" · "+q.label)} 정보를 받습니다. 선택 항목은 작성한 경우에만 수집합니다.</p>
                  <p>승인 전에는 30일 동안 신청을 검토하며 반려하면 신청 정보를 삭제합니다. 승인 후 계정 정보는 계정을 해지할 때까지, 회원 정보와 가입 응답은 기관에서 사용자 등록을 삭제할 때까지 보관합니다. 동의를 거부할 수 있으며 이 경우 웹에서 가입하기 어렵습니다.</p>
                </details>
                <label className="check"><input type="checkbox" required/>개인정보 수집·이용에 동의합니다. (필수)</label>
              </div>}
            {link&&<LinkConsent link={link}/>}
          </fieldset>}
        </>}
        {error&&<p className="notice error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy||!form.data}>{busy?"신청 중":!last?"다음":rules?"동의하고 가입하기":"가입 신청"}</button>
      </form>}
  </section>;
}
