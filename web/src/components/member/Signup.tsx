"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { providers, type SocialConnection } from "@/lib/social";
import { errorText, request, textField, useResource } from "@/lib/api";
import type {ProfileRules} from "@/lib/servicePolicy";
import { focusInvalidControl, readAnswers, type FormDefinition } from "@/lib/forms";
import { Picker } from "../Picker";
import { FormNotice, QuestionFields } from "../QuestionFields";
import { PortalLoading } from "./Portal";
import { EnrollmentFields,enrollment,type EnrollmentResult } from "../center/Enrollment";
import PasswordField from "./PasswordField";
import {Credentials,LinkConsent} from "./AccountFields";

type Choice={id:string;name:string;location:string}&({member_profile?:false}|({member_profile:true;today:string}&ProfileRules));

export default function Signup({organization,branch,back,complete,link}:{link?:SocialConnection;organization:string;branch?:string;back:()=>void;complete:(response?:EnrollmentResult)=>void}){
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
