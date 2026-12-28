"use client";

import {useState,type FormEvent} from "react";
import {EnrollmentFields,enrollment} from "./Enrollment";
import {focusInvalidControl} from "@/lib/forms";
import {errorText,localDate,request,textField,useResource} from "@/lib/api";
import {Modal} from "../Shared";
import {PortalLoading} from "../member/Portal";
import type {Member} from "../member/Account";
import PasswordField from "../member/PasswordField";

interface Profile {
  number:string;area:string;linked:boolean;joined_at:number;birth:string;gender:"남"|"여";resident:boolean;
  consent:"guardian"|"self";agreed_at:number;channel:"web"|"kiosk"|"existing";verified_at:number|null;
}

type Incomplete={state:"pending"|"incomplete";today:string};

export function MemberInfo({member,organization,exit}:{member:Member;organization:string;exit:()=>void}){
  const [revision,refresh]=useState(0);
  const {data,error}=useResource<Profile|Incomplete>("/profile",revision,0,"member");
  const [confirm,ask]=useState(false);
  const [editing,edit]=useState(false);
  const [failure,fail]=useState("");
  const [busy,pending]=useState(false);
  const rules=member.operations;
  if(!rules)return <p>기관 설정이 변경되었습니다. 화면을 새로 열어 주세요.</p>;
  if(!data)return <PortalLoading shape="detail" error={error} retry={()=>refresh(r=>r+1)}/>;
  if("state" in data){
    if(data.state==="pending")return <section className="yc-profile">
      <h2>법정대리인 동의 확인 중</h2>
      <p>가입한 지점에서 증빙을 확인한 후 회원번호가 발급됩니다. 기존 계정으로 계속 로그인할 수 있습니다.</p>
      <button type="button" className="btn" onClick={()=>refresh(r=>r+1)}>확인 상태 새로고침</button>
    </section>;
    const save=async(e:FormEvent<HTMLFormElement>)=>{
      e.preventDefault();
      if(busy||focusInvalidControl(e.currentTarget))return;
      pending(true);fail("");
      try {
        const payload=enrollment(new FormData(e.currentTarget),data.today,rules);
        await request("/profile","POST",payload,member.csrf,undefined,"member");
        refresh(r=>r+1);
      }catch(e){fail(errorText(e));}finally{pending(false);}
    };
    return <section className="yc-profile">
      <h2>회원번호 발급</h2>
      <p>{member.site} · {member.name} 님의 기존 계정에 이용자 정보를 등록합니다.</p>
      <form className="member-form" onSubmit={save} noValidate>
        <fieldset disabled={busy}>
          <EnrollmentFields today={data.today} rules={rules} organization={organization}/>
          {failure&&<p className="notice error" role="alert">{failure}</p>}
          <button className="btn primary" type="submit">동의하고 등록하기</button>
        </fieldset>
      </form>
    </section>;
  }
  return <section className="yc-profile">
    <h2>내 정보</h2>
    <p className="yc-number">회원번호 <b>{data.number}</b></p>
    {member.modules?.includes("facility_visit")&&rules.number_lookup&&<p>휴대전화가 없을 때는 키오스크에서 이 번호로 공간 이용을 등록하세요.</p>}
    <dl className="application-details">
      <div><dt>이름</dt><dd>{member.name}</dd></div>
      <div><dt>가입 지점</dt><dd>{member.site}</dd></div>
      <div><dt>생년월일</dt><dd>{data.birth}</dd></div>
      <div><dt>성별</dt><dd>{data.gender}</dd></div>
      <div><dt>{data.area} 거주</dt><dd>{data.resident?"예":"아니요"}</dd></div>
      <div><dt>가입일</dt><dd>{localDate(data.joined_at).slice(0,10)}</dd></div>
    </dl>
    {data.area!==rules.area&&<p role="status">거주지 기준이 {rules.area}(으)로 변경되었습니다. 다음 이용 전에 거주 여부를 확인해 주세요.</p>}
    <button type="button" className="btn" onClick={()=>edit(true)}>거주 여부 변경</button>
    {editing&&<Modal title={rules.area+" 거주 여부"} close={()=>edit(false)} save="저장" onSave={async form=>{
      await request("/residency","POST",{area:rules.area,resident:form.get("resident")==="yes",agree:form.has("agree")},member.csrf,undefined,"member");
      edit(false);refresh(r=>r+1);
    }}>
      <p>다음 방문부터 변경한 거주 정보가 이용 실적에 반영됩니다. 지난 이용 기록은 유지됩니다.</p>
      <fieldset><legend>{rules.area}에 거주하시나요?</legend>
        <label className="check"><input type="radio" name="resident" value="yes" required/>예</label>
        <label className="check"><input type="radio" name="resident" value="no" required/>아니요</label>
      </fieldset>
      <label className="check"><input type="checkbox" name="agree" required/>변경한 거주 정보를 탈퇴 시까지 이용 실적 집계에 사용하는 데 동의합니다.</label>
    </Modal>}
    <h2>개인정보 동의 관리</h2>
    <p>회원 확인과 예약, 실제 이용 실적 집계를 위해 가입 정보를 탈퇴 시까지 보관합니다. 가입 정보 수정은 지점에 요청해 주세요.</p>
    <dl className="application-details">
      <div><dt>필수 동의</dt><dd>{data.consent==="guardian"?"법정대리인":"본인"} · {data.channel==="kiosk"?"키오스크":"회원 웹"}</dd></div>
      <div><dt>동의 일시</dt><dd>{localDate(data.agreed_at).replace("T"," ")}</dd></div>
      {data.verified_at&&<div><dt>승인 일시</dt><dd>{localDate(data.verified_at).replace("T"," ")}</dd></div>}
    </dl>
    <button className="link" type="button" onClick={()=>ask(true)}>동의 철회 및 회원 탈퇴</button>
    {confirm&&<Modal title="회원 탈퇴" close={()=>ask(false)} save="동의 철회 및 탈퇴" danger onSave={async form=>{
      await request("/withdraw","POST",{login:textField(form,"login"),password:form.get("password"),agree:form.has("agree")},member.csrf,undefined,"member");
      exit();
    }}>
      <p>즉시 회원 자격이 종료되고 모든 기기에서 로그아웃됩니다. 이후 공간 예약은 취소되며 회원번호와 QR은 더 이상 사용할 수 없습니다.</p>
      {data.linked&&<p>기관에서 별도로 관리하는 기존 사용자 정보는 유지됩니다.</p>}
      <p>가입 정보는 삭제됩니다. 이용 실적은 회원 계정과의 연결을 끊고, 기존 신청 내역은 신청 시 안내한 보관 기간을 따릅니다.</p>
      <label>아이디<input name="login" autoComplete="username" required maxLength={64}/></label>
      <PasswordField/>
      <label className="check"><input type="checkbox" name="agree" required/>탈퇴 후 복구할 수 없음을 확인했습니다.</label>
    </Modal>}
  </section>;
}
