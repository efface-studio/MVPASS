"use client";

import {useState} from "react";
import {localDate,request,textField,useResource} from "@/lib/api";
import {Loading,Modal} from "../Shared";
import type {Member} from "../member/Account";
import PasswordField from "../member/PasswordField";

interface Profile {
  number:string;joined_at:number;birth:string;gender:"남"|"여";resident:boolean;
  consent:"guardian"|"self";agreed_at:number;channel:"web"|"kiosk";verified_at:number|null;
}

export function MemberInfo({member,exit}:{member:Member;exit:()=>void}){
  const {data,error}=useResource<Profile>("/profile",0,0,"member");
  const [confirm,ask]=useState(false);
  if(!data)return <Loading error={error}/>;
  return <section className="yc-profile">
    <h2>내 정보</h2>
    <p className="yc-number">회원번호 <b>{data.number}</b></p>
    <p>휴대전화가 없을 때는 키오스크에서 이 번호로 공간 이용을 등록하세요.</p>
    <dl className="application-details">
      <div><dt>이름</dt><dd>{member.name}</dd></div>
      <div><dt>가입 지점</dt><dd>{member.site}</dd></div>
      <div><dt>생년월일</dt><dd>{data.birth}</dd></div>
      <div><dt>성별</dt><dd>{data.gender}</dd></div>
      <div><dt>중구 거주</dt><dd>{data.resident?"예":"아니요"}</dd></div>
      <div><dt>가입일</dt><dd>{localDate(data.joined_at).slice(0,10)}</dd></div>
    </dl>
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
      <p>가입 정보는 삭제됩니다. 이용 실적은 회원 계정과의 연결을 끊고, 기존 신청 내역은 신청 시 안내한 보관 기간을 따릅니다.</p>
      <label>아이디<input name="login" autoComplete="username" required maxLength={64}/></label>
      <PasswordField/>
      <label className="check"><input type="checkbox" name="agree" required/>탈퇴 후 복구할 수 없음을 확인했습니다.</label>
    </Modal>}
  </section>;
}
