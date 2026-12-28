import { useState } from "react";
import { request, stamp, textField } from "@/lib/api";
import { Modal } from "../Shared";
import { CopyValue } from "../CopyValue";
import PasswordField from "../member/PasswordField";
import { Picker } from "../Picker";
import type { Customer } from "./options";

export const adminRoles={owner:"조직 관리자",manager:"사업장 관리자",auditor:"조회 담당자"};
type Role=keyof typeof adminRoles;
export type Administrator={id:string;login:string;enabled:boolean;role:Role;site_id:string|null;site_name:string|null;sessions:number};
export type PendingCode=Pick<Administrator,"id"|"login"|"role"|"site_id"> & {recovery:boolean;expires_at:string};
export type StaffTask = {action:"invite"} | {action:"revoke";target:PendingCode}
  | {action:"manage";target:Administrator;oneOwner:boolean};
type Props = {
  task:StaffTask;
  org:Customer;
  sites:{id:string;name:string;enabled:boolean}[];
  csrf:string;
  close:()=>void;
  saved:(message:string)=>void;
};
type Issued={code:string;expires_at:string;login:string};
const labels={invite:"초대 코드 발급",role:"권한 변경",recovery:"복구 코드 발급",revoke:"코드 회수"};

export function StaffCodes({task,org,sites,csrf,close,saved}:Props) {
  const [role,setRole]=useState<Role>("target" in task?task.target.role:"auditor");
  const [site,setSite]=useState("target" in task?task.target.site_id??"":"");
  const [issued,show]=useState<Issued>();
  const [recovery,toggle]=useState(task.action==="manage"&&task.oneOwner);
  const action=task.action==="manage"?(recovery?"recovery":"role"):task.action;
  const editing=action==="invite"||action==="role";
  const title=task.action==="manage"?task.target.login+" 관리":action==="invite"?"직원 초대":"발급 코드 회수";
  if(issued) return <Modal title={action==="invite"?"초대 코드":"복구 코드"} key="issued"
    close={()=>saved("코드가 발급됐습니다. 사용 전까지 회수할 수 있습니다.")}>
    <p><strong>{org.name} · {issued.login}</strong></p>
    <p>관리자 로그인 화면의 ‘초대 수락 · 계정 복구’에서 사용하세요. 이 코드는 지금만 표시됩니다. 본인에게만 안전하게 전달하세요.</p>
    <CopyValue label="일회용 코드" value={issued.code}/>
    <p>{stamp(Date.parse(issued.expires_at)/1000)}까지 한 번만 사용할 수 있습니다.</p>
  </Modal>;
  return <Modal key="details" title={title} close={close} save={labels[action]} danger={action==="revoke"}
    onSave={async form=>{
      if(!form.has("verified"))throw new Error("대상자와 변경 내용을 확인해 주세요.");
      const login=task.action==="invite"?textField(form,"login"):task.target.login;
      if(!/^[a-zA-Z0-9._-]{1,64}$/.test(login))throw new Error("아이디는 영문, 숫자, 점, 밑줄, 하이픈을 사용하세요.");
      if(editing&&role!=="owner"&&!site)throw new Error("담당 사업장을 선택하세요.");
      const body={action,revision:org.revision,login,verified:true,current:form.get("current"),
        ...("target" in task && {target:task.target.id}),...(editing&&{role,site_id:role==="owner"?null:site})};
      const result=await request<Partial<Issued>>("/organizations/"+org.id+"/staff-codes","POST",body,csrf,undefined,"platform");
      if(result.code&&result.expires_at)show({code:result.code,expires_at:result.expires_at,login});
      else saved(action==="role"?"관리자 권한을 변경하고 해당 계정을 로그아웃했습니다.":"코드를 회수했습니다.");
    }}>
    <div className="staff-fields">
      <strong>{org.name}{"target" in task&&" · "+task.target.login}</strong>
      {task.action==="manage" && (task.oneOwner?<p>마지막 조직 관리자는 역할을 변경할 수 없습니다.</p>:
        <Picker label="관리 작업" value={action} onChange={value=>toggle(value==="recovery")}
          options={[{value:"role",label:"역할과 담당 사업장 변경"},{value:"recovery",label:"비밀번호 재설정 코드 발급"}]}/>)}
      {task.action==="invite"&&<label>관리자 아이디<input name="login" required maxLength={64} autoComplete="off" autoCapitalize="none"/></label>}
      {editing&&<>
        <div>역할<Picker label="역할" value={role} options={Object.entries(adminRoles).map(([value,label])=>({value,label}))}
          onChange={value=>{if(value==="owner"||value==="manager"||value==="auditor")setRole(value);}}/></div>
        {role==="owner"?<p>조직 관리자는 모든 사업장의 회원과 운영 설정을 관리합니다.</p>:
          <div>담당 사업장<Picker label="담당 사업장" value={site} onChange={setSite} placeholder="사업장 선택" required
            options={sites.filter(s=>s.enabled).map(s=>({value:s.id,label:s.name}))}/></div>}
      </>}
      <p>{action==="invite"?"24시간 동안 유효합니다. 다시 발급하면 같은 아이디의 이전 코드는 만료됩니다.":
        action==="role"?"저장 즉시 이 관리자의 기존 로그인과 관리용 키, 미사용 설치 링크를 해제합니다.":
        action==="recovery"?"15분 안에 본인이 비밀번호를 설정하면 기존 접속이 모두 종료됩니다. 새 코드를 발급하면 이전 코드는 만료됩니다.":
        "회수하면 더 이상 이 코드를 사용할 수 없습니다."}</p>
      <label className="staff-claim"><input name="verified" type="checkbox" required/>대상자 본인과 변경할 내용을 확인했습니다.</label>
      <PasswordField name="current" label="내 운영자 비밀번호"/>
    </div>
  </Modal>;
}
