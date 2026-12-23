"use client";

import { useEffect, useState } from "react";
import { request, stamp } from "@/lib/api";
import { Modal, Secret } from "./Shared";

type Purpose = "login"|"password";
type Issued = { code:string; expires_at:number; purpose:Purpose };
type Props = {
  path:string; csrf:string; close:()=>void;
  account:{id:string; login:string; name:string; employee_no?:string};
};

export function MembershipRecovery({path,csrf,account,close}:Props) {
  const [issued,setIssued]=useState<Issued>();
  const [purpose,choose]=useState<Purpose>("login");
  useEffect(()=>{
    if(!issued)return;
    const expires=issued.expires_at*1000;
    const timer=window.setTimeout(()=>setIssued(undefined),Math.max(0,expires-Date.now()));
    const check=()=>{if(Date.now()>=expires)setIssued(undefined);};
    document.addEventListener("visibilitychange",check);
    return ()=>{window.clearTimeout(timer);document.removeEventListener("visibilitychange",check);};
  },[issued]);
  const titles={login:"아이디 찾기",password:"비밀번호 재설정"};
  if(issued)return <Modal key="issued" title={titles[issued.purpose]+" 코드"} close={close}>
    <p><strong>{account.name}</strong> · 사용자 번호 {account.employee_no}</p>
    <Secret value={issued.code}/>
    <p>만료 시각 {stamp(issued.expires_at,false)} (한국 시간)</p>
    <p>본인에게만 전달해 주세요. 회원 로그인 화면에서 ‘{titles[issued.purpose]}’를 선택하고 코드를 한 번 사용할 수 있습니다.</p>
    <p className="muted">창을 닫으면 코드를 다시 확인할 수 없습니다.</p>
  </Modal>;
  return <Modal key="issue" title="회원 계정 찾기" close={close} save="코드 발급" onSave={async form=>{
    if(!form.has("verified"))throw Error("회원 본인을 확인해 주세요.");
    const result=await request<Omit<Issued,"purpose">>(path+"/"+account.id+"/recovery","POST",
      {purpose,verified:true},csrf);
    setIssued({...result,purpose});
  }}>
    <p><strong>{account.name} · {account.login}</strong><br/>사용자 번호 {account.employee_no}</p>
    <fieldset className="recovery-purpose">
      <legend>코드 용도</legend>
      {(["login","password"] as const).map(value=>
        <label key={value}><input name="purpose" type="radio" value={value}
          checked={value===purpose} onChange={()=>choose(value)}/>{titles[value]}</label>)}
    </fieldset>
    <p>코드는 발급 후 10분 동안 한 번만 사용할 수 있습니다. 같은 용도로 다시 발급하면 이전 코드는 만료됩니다.</p>
    {purpose==="password"&&<p className="notice">회원이 비밀번호를 변경하면 로그인한 기기에서 로그아웃되고 기존 회원 QR이 만료됩니다.</p>}
    <label className="check" key={purpose}><input type="checkbox" name="verified" required/>기관의 본인 확인 절차를 거쳐 회원과 요청 내용을 확인했습니다.</label>
  </Modal>;
}
