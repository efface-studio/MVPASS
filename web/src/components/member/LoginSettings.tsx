"use client";

import {useLayoutEffect, useRef, useState} from "react";
import {SessionDevices} from "../SessionDevices";
import {stamp} from "@/lib/api";
import {KeyRound, Monitor} from "lucide-react";
import {errorText,request} from "@/lib/api";
import {Modal} from "../Shared";
import PasswordField from "./PasswordField";
import type {Member} from "./Account";
import {SocialSettings} from "./SocialSignIn";

interface Props {
  member:Member;
  refresh:(value:Member)=>void;
  changed:()=>void;
}

type Problem={field:"password"|"confirm";message:string};

export default function LoginSettings({member,refresh,changed}:Props){
  const [open,toggle]=useState(false);
  const [busy,wait]=useState(false);
  const [issue,report]=useState<Problem>();
  const [failure,fail]=useState("");
  const fields=useRef<HTMLFieldSetElement>(null);

  useLayoutEffect(()=>{
    if(!issue&&!failure)return;
    const name=issue?.field??"current";
    const field=fields.current?.querySelector<HTMLInputElement>('input[name="'+name+'"]');
    field?.focus({preventScroll:true});
    field?.closest(".member-secret")?.scrollIntoView({block:"nearest",behavior:"instant"});
  },[issue,failure]);

  function clear(){
    report(undefined);
    fail("");
  }

  async function save(form:FormData){
    const group=fields.current;
    if(!group||busy)return;
    function invalid(field:Problem["field"],message:string){
      report({field,message});
    }
    const current=form.get("current");
    const password=String(form.get("password")??"");
    if([...password.trim()].length<8)return invalid("password","새 비밀번호는 8자 이상 입력해 주세요.");
    if(current===password)return invalid("password","현재와 다른 비밀번호를 입력해 주세요.");
    if(password!==form.get("confirm"))return invalid("confirm","새 비밀번호가 서로 다릅니다.");
    fail("");wait(true);
    try {
      await request("/password","PUT",{current,password},member.csrf,undefined,"member");
      if(group.isConnected)changed();
    }catch(err){fail(errorText(err));}finally{wait(false);}
  }

  const [sessions,show]=useState(false);
  return <div className="member-login-settings" role="group" aria-label="로그인 설정">
    <button type="button" className="link" onClick={()=>{clear();toggle(true);}}>
      <KeyRound size={16} aria-hidden/>비밀번호 변경
    </button>
    <button type="button" className="link" aria-haspopup="dialog" onClick={()=>show(true)}>
      <Monitor size={16} aria-hidden/>로그인한 기기
    </button>
    {Number.isFinite(member.expires_at)&&<small>로그인 만료 {stamp(member.expires_at)}</small>}
    {sessions&&<SessionDevices area="member" csrf={member.csrf} close={()=>show(false)}/>}
    <SocialSettings member={member} refresh={refresh}/>
    {open&&<Modal title="비밀번호 변경" save="변경 후 로그아웃" close={()=>toggle(false)} onSave={save}>
      <div className="member-password-scroll">
        <fieldset ref={fields} className="member-change-password" disabled={busy} onInput={()=>{if(issue||failure)clear();}}>
          <p>이 기관에 로그인한 모든 기기에서 로그아웃됩니다.{member.qr&&" 발급한 회원 QR도 만료됩니다."}</p>
          <PasswordField label="현재 비밀번호" name="current"/>
          <PasswordField label="새 비밀번호" create error={issue?.field==="password"?issue.message:undefined}/>
          <PasswordField label="새 비밀번호 확인" name="confirm" create error={issue?.field==="confirm"?issue.message:undefined}/>
        </fieldset>
      </div>
      {failure&&<p className="notice error" role="alert">{failure}</p>}
    </Modal>}
  </div>;
}
