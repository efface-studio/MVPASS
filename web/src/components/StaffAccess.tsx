import { useState } from "react";
import { request, textField } from "@/lib/api";
import { sessionEvent } from "@/lib/session";
import { customerAddress } from "@/lib/tenantAddress";
import PasswordField from "./member/PasswordField";
import { Modal } from "./Shared";
import "./account-access.css";

function password(form: FormData) {
  const value=String(form.get("password") ?? "");
  if ([...value.trim()].length<8) throw new Error("새 비밀번호는 8자 이상 입력하세요.");
  if (value!==form.get("confirm")) throw new Error("새 비밀번호가 서로 다릅니다.");
  return value;
}

function NewPassword() {
  return <>
    <PasswordField label="새 비밀번호" create/>
    <PasswordField label="새 비밀번호 확인" name="confirm" create/>
  </>;
}

export function ChangeAdminPassword({csrf,close}:{csrf:string;close:()=>void}) {
  return <Modal title="비밀번호 변경" close={close} save="변경 후 로그아웃" onSave={async form=>{
    await request("/account/password","PUT",{current:form.get("current"),password:password(form)},csrf);
    window.dispatchEvent(new Event(sessionEvent("admin")));
  }}>
    <div className="staff-fields">
      <p>변경하면 이 관리자 계정으로 접속한 모든 브라우저에서 로그아웃됩니다.</p>
      <PasswordField label="현재 비밀번호" name="current"/>
      <NewPassword/>
    </div>
  </Modal>;
}

export function ActivateAccount({area,slug}:{area:"admin"|"platform";slug?:string}) {
  const [open,toggle]=useState(false);
  const [done,complete]=useState(false);
  const admin=area==="admin";
  return <>
    <button type="button" className="sign-assist" aria-haspopup="dialog" onClick={()=>{complete(false);toggle(true);}}>
      {admin?"초대 수락 · 계정 복구":"계정 복구"}
    </button>
    {done && <p role="status" className="notice">비밀번호가 설정되었습니다. 새 비밀번호로 로그인하세요.</p>}
    {open && <Modal title={admin?"초대 수락 및 계정 복구":"운영자 계정 복구"} close={()=>toggle(false)}
      save="비밀번호 설정" onSave={async form=>{
        const org=slug ?? textField(form,"organization");
        const data={
          ...(admin && {organization:slug ?? customerAddress(org)?.slug ?? org}),
          login:textField(form,"login"), code:textField(form,"code"), password:password(form),
        };
        await request("/activate","POST",data,undefined,undefined,area);
        toggle(false); complete(true);
      }}>
      <div className="staff-fields">
        <p>{admin?"서비스 운영자에게 본인 확인 후 받은 코드를 입력하세요. 초대 코드는 24시간, 비밀번호 재설정 코드는 15분 동안 유효합니다.":"서버 관리자가 본인 확인 후 발급한 일회용 복구 코드를 입력하세요. 발급 후 15분 동안 유효합니다."}</p>
        {admin && !slug && <label>조직 코드<input name="organization" autoComplete="organization" required maxLength={64}/></label>}
        <label>{admin?"관리자 아이디":"운영자 아이디"}<input name="login" required autoComplete="username" maxLength={64}/></label>
        <label>일회용 코드<input name="code" maxLength={100} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} required/></label>
        <NewPassword/>
      </div>
    </Modal>}
  </>;
}
