"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { errorText, request, textField } from "@/lib/api";
import {ServiceDesk} from "./SignupStatus";
import PasswordField from "./PasswordField";

export type RecoveryMode="lookup"|"reset";
type Props = {
  mode:RecoveryMode; organization:string;
  back:()=>void; complete:(login?:string)=>void;
};

export function Recovery({mode,organization,back,complete}:Props) {
  const [error,fail]=useState("");
  const [busy,wait]=useState(false);
  const [found,show]=useState("");
  const reset=mode==="reset";
  const title=reset?"비밀번호 재설정":"아이디 찾기";

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const root=event.currentTarget;
    const form=new FormData(root);
    const code=textField(form,"code").toUpperCase().replaceAll(/[- ]/g,"");
    if(!/^[A-HJ-NP-Z2-9]{16}$/.test(code)){
      fail("발급받은 영문과 숫자 16자리를 확인해 주세요.");
      event.currentTarget.querySelector<HTMLInputElement>("[name=code]")?.focus();
      return;
    }
    const password=form.get("password");
    if(reset&&password!==form.get("confirm")){
      fail("새 비밀번호가 서로 다릅니다.");
      event.currentTarget.querySelector<HTMLInputElement>("[name=confirm]")?.focus();
      return;
    }
    wait(true);fail("");
    try{
      if(reset){
        await request("/recovery/password","POST",{code,password},undefined,undefined,"member");
        if(root.isConnected)complete();
      }else{
        const result=await request<{login:string}>("/recovery/login","POST",{code},undefined,undefined,"member");
        show(result.login);
      }
    }catch(e){fail(errorText(e));}
    finally{wait(false);}
  }
  return <section className="member-access">
    <button type="button" className="link member-back" onClick={back} disabled={busy}><ArrowLeft size={18}/>로그인으로</button>
    <h2>{title}</h2>
    {found?<div className="member-found">
      <p role="status">회원님의 아이디는 <strong>{found}</strong>입니다.</p>
      <button className="btn primary" type="button" onClick={()=>complete(found)}>이 아이디로 로그인</button>
    </div>:<>
      <p className="access-intro"><b>{organization}</b> 담당자에게 본인 확인 후 {title} 코드를 요청하세요. 발급 후 10분 안에 한 번만 사용할 수 있어요.</p>
      <ServiceDesk/>
      <form className="member-form" onSubmit={submit}>
        <fieldset disabled={busy}>
          <label>일회용 코드<input name="code" required maxLength={19} spellCheck={false} autoCapitalize="characters"
            autoComplete="one-time-code" placeholder="영문과 숫자 16자리"/></label>
          {reset&&<>
            <PasswordField label="새 비밀번호" create/>
            <PasswordField label="새 비밀번호 확인" name="confirm" create/>
            <p className="muted">변경하면 모든 기기에서 로그아웃되고 기존 회원 QR은 만료됩니다.</p>
          </>}
        </fieldset>
        {error&&<p className="notice error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy}>{busy?"확인 중":reset?"비밀번호 변경":"아이디 확인"}</button>
      </form>
    </>}
  </section>;
}
