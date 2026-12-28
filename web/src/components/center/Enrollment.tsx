"use client";

import {useState} from "react";
import {textField} from "@/lib/api";
import type {ProfileRules} from "@/lib/servicePolicy";
import type {FormDefinition} from "@/lib/forms";

export interface EnrollmentResult {state:"active"|"pending";number?:string;pending_days?:number;receipt?:string;expires_at?:number}

function birthDate(digits:string) {
  if (!/^\d{8}$/.test(digits)) return "";
  const value=digits.slice(0,4)+"-"+digits.slice(4,6)+"-"+digits.slice(6);
  const day=new Date(value+"T00:00:00Z");
  return !Number.isNaN(day.getTime())&&day.toISOString().slice(0,10)===value?value:"";
}

function guardianRequired(birth:string,today:string,threshold:number){
  const years=Number(today.slice(0,4))-Number(birth.slice(0,4));
  return years-(today.slice(5)<birth.slice(5)?1:0)<threshold;
}

type Applicant={birth:string;child:boolean};

export function applicantAge(digits:string,today:string,rules:ProfileRules):Applicant|undefined {
  const birth=birthDate(digits);
  if(!birth||birth<"1900-01-01"||birth>today)return;
  return {birth,child:guardianRequired(birth,today,rules.guardian_age)};
}

export function enrollment(form:FormData,today:string,rules:ProfileRules){
  const applicant=applicantAge(textField(form,"birth"),today,rules);
  if(!applicant)throw Error("실제 이용자의 생년월일을 연도부터 여덟 자리로 입력해 주세요.");
  const {birth,child}=applicant;
  if(form.get("password")!==form.get("repeat"))throw Error("비밀번호 확인이 일치하지 않습니다.");
  if(!form.has("agreed"))throw Error("개인정보 수집·이용 동의가 필요합니다.");
  if(!form.has("resident"))throw Error("거주 여부를 선택해 주세요.");
  return {birth,area:rules.area,pending_days:rules.pending_days,gender:form.get("gender"),resident:form.get("resident")==="yes",
    consent:child?"guardian":"self",notice:"center-members-v1",
    guardian:child?{name:textField(form,"guardian"),relationship:textField(form,"relation"),agreed:true}:undefined};
}

function Choices({label,name,choices}:{label:string;name:string;choices:[string,string][]}){
  return <div className="yc-options" role="group" aria-label={label}>
    <strong>{label}</strong>
    {choices.map(([value,text])=><label key={value}>
      <input type="radio" name={name} value={value} required/><span>{text}</span>
    </label>)}
  </div>;
}

type ConsentProps={organization:string;form?:FormDefinition;rules:ProfileRules};

export function EnrollmentFields({today,...props}:ConsentProps&{today:string}){
  const [digits,set]=useState("");
  const applicant=applicantAge(digits,today,props.rules);
  return <>
    <PersonalFields digits={digits} set={set} applicant={applicant} rules={props.rules}/>
    {applicant&&<EnrollmentConsent key={applicant.birth} {...props} child={applicant.child}/>}
  </>;
}

export function PersonalFields({digits,set,applicant,rules}:{
  digits:string;set:(value:string)=>void;applicant?:Applicant;rules:ProfileRules;
}){
  return <>
    <label>실제 이용자의 생년월일
      <input type="text" name="birth" inputMode="numeric" autoComplete="off" maxLength={8} pattern="[0-9]{8}"
        required value={digits} onChange={e=>set(e.target.value.replace(/\D/g,"").slice(0,8))} placeholder="예시 20110409" aria-describedby="yc-birth-help"/>
      <small id="yc-birth-help">센터를 이용할 회원의 생년월일을 직접 입력해 주세요.</small>
    </label>
    <div aria-live="polite" className="yc-age">
      {applicant?<p>{applicant.child?`만 ${rules.guardian_age}세 미만이에요. 법정대리인 동의와 담당자 승인이 필요합니다.`:`만 ${rules.guardian_age}세 이상이에요. 본인이 동의하면 바로 가입됩니다.`}</p>:
        digits.length===8&&<p className="notice error">입력한 연도와 날짜를 확인해 주세요.</p>}
    </div>
    <Choices label="성별" name="gender" choices={[["남","남"],["여","여"]]}/>
    <Choices label={rules.area+"에 거주하시나요?"} name="resident" choices={[["yes","예"],["no","아니요"]]}/>
  </>;
}

export function EnrollmentConsent({organization,form,rules,child}:ConsentProps&{child:boolean}){
  return <section className="yc-approval">
    {child&&<>
      <h3>법정대리인 동의</h3>
      <p>법정대리인이 직접 작성해 주세요. 신청 후 {rules.pending_days}일 안에 지점 담당자에게 동의 증빙을 제출해 주세요. 확인 후 회원번호가 발급됩니다.</p>
      <label>법정대리인 이름<input name="guardian" autoComplete="off" required maxLength={80}/></label>
      <label>이용자와의 관계<input name="relation" autoComplete="off" placeholder="예시 부모" required maxLength={80}/></label>
    </>}
    <details className="request-consent">
      <summary>개인정보 수집·이용 안내</summary>
      <p>{organization}에서 회원 확인, 예약과 시설 이용 실적 집계를 위해 계정 정보, 이름, 가입 지점, 생년월일, 성별, {rules.area} 거주 여부{child?"와 법정대리인의 이름, 관계, 동의 확인 기록":""}{form?.fields.filter(q=>q.visible).map(q=>" · "+q.label)}을 수집합니다. 선택 항목은 작성한 경우에만 수집합니다.</p>
      <p>{child&&`승인 대기 정보는 최대 ${rules.pending_days}일 동안 보관하며 반려하면 바로 파기합니다. `}가입 정보는 탈퇴할 때까지 보관합니다. 동의를 거부할 수 있으며 필수 항목에 동의하지 않으면 가입할 수 없습니다.</p>
    </details>
    <label className="check"><input type="checkbox" name="agreed" required/>{child?"법정대리인으로서 위 이용자와 본인의":"본인의"} 개인정보 수집·이용에 동의합니다. (필수)</label>
  </section>;
}
