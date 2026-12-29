import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { request, segment, textField } from "@/lib/api";
import { Modal } from "../Shared";
import { CopyValue } from "../CopyValue";
import { CalendarField } from "../CalendarField";
import PasswordField from "../member/PasswordField";
import { updated } from "./options";

export const roles = { manager:"계정 관리자", staff:"운영 담당자" };
export const states = { active:"이용 중", disabled:"중지", invited:"초대 중", expired:"초대 만료" };

export interface TeamMember {
  id: string;
  login: string;
  self: boolean;
  revision: number;
  status: keyof typeof states;
  role: keyof typeof roles;
  sessions: number;
  last_login: string | null;
  handoff_until: string | null;
  reviewed_at: string | null;
  review_due: string | null;
  due: boolean;
}

const operations = {
  invite:["초대 코드 재발급","기존 코드를 무효화하고 새 코드를 발급합니다."],
  recover:["복구 코드 발급","본인이 비밀번호를 새로 설정할 수 있습니다. 기존 복구 코드는 만료됩니다."],
  revoke:["코드 회수","발급한 코드로는 더 이상 비밀번호를 설정할 수 없습니다."],
  enable:["이용 재개","계정 사용 중지를 해제합니다. 처음 사용하는 계정은 초대 코드가 필요합니다."],
  disable:["이용 중지","모든 접속을 종료하고 로그인을 차단합니다. 발급한 코드는 무효가 됩니다."],
  logout:["접속 종료","이 계정이 로그인한 모든 기기에서 로그아웃합니다."],
  promote:["계정 관리 권한 부여","다른 운영자를 초대하거나 이용 상태와 권한을 바꿀 수 있습니다. 다시 로그인해야 합니다."],
  demote:["계정 관리 권한 해제","운영자 계정 변경과 목록 다운로드 권한을 제거합니다. 다시 로그인해야 합니다."],
  review:["권한 검토 완료","현재 계정의 역할과 담당 업무가 일치하는지 확인하고 검토일을 기록합니다."],
} as const;
type Action = keyof typeof operations;
type Code = {code:string; login:string; expires_at:string};
type Props = { target:TeamMember | "new"; csrf:string; close:()=>void; saved:(note:string)=>void };

function choices(member: TeamMember): Action[] {
  if(member.status==="disabled") return ["enable"];
  const result: Action[]=[];
  if(member.status==="active"){
    if(member.sessions) result.push("logout");
    if(member.role==="staff") result.push("recover");
    result.push(member.role==="staff"?"promote":"demote","review");
  } else {
    result.push("invite");
  }
  if(member.handoff_until) result.push("revoke");
  result.push("disable");
  return result;
}

export function OperatorAccount({target, csrf, close, saved}:Props) {
  const [operation, select] = useState<Action>();
  const [issued, setCode] = useState<Code>();
  const [date, setDate] = useState("");
  const [today] = useState(()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10));
  if (issued) {
    return <Modal key="issued" title={operation==="recover"?"운영자 복구 코드":"운영자 초대 코드"}
      close={()=>saved("코드를 발급했습니다. 사용 전에는 계정 관리에서 회수할 수 있습니다.")}>
      <p><strong>{issued.login}</strong> 님이 운영자 로그인 화면의 ‘초대 수락 · 계정 복구’에서 비밀번호를 설정할 수 있습니다.</p>
      <CopyValue label="일회용 코드" value={issued.code}/>
      <p>이 창을 닫으면 코드를 다시 볼 수 없습니다. 본인에게만 전달하세요.</p>
      <p>만료 시각 <time dateTime={issued.expires_at}>{updated(issued.expires_at)}</time></p>
    </Modal>;
  }
  if (target!=="new" && !operation) {
    return <Modal key="select" inspector title={target.login+" 관리"} close={close}>
      <section className="inspector-section">
        <dl className="details">
          <dt>권한</dt><dd>{roles[target.role]}</dd>
          <dt>계정 상태</dt><dd>{states[target.status]}</dd>
          <dt>접속 기기</dt><dd>{target.sessions}대</dd>
          <dt>최근 로그인</dt><dd>{target.last_login?updated(target.last_login):"기록 없음"}</dd>
          <dt>마지막 검토</dt><dd>{target.reviewed_at?updated(target.reviewed_at):"기록 없음"}</dd>
          <dt>다음 검토</dt><dd>{target.review_due || "미지정"}</dd>
          {target.handoff_until && <><dt>코드 만료</dt><dd>{updated(target.handoff_until)}</dd></>}
        </dl>
      </section>
      <div className="op-team-options">{choices(target).map(action=>
        <button key={action} className={action==="disable"?"negative":undefined} type="button"
          onClick={()=>select(action)}>{operations[action][0]}<ChevronRight size={17} aria-hidden/></button>)}
      </div>
    </Modal>;
  }
  const [title,detail]:readonly [string,string] = operation ? operations[operation] :
    ["운영자 초대","새 운영자는 기관 업무와 서비스 설정에 접근할 수 있습니다. 운영자 계정 관리 권한은 별도로 부여합니다."];
  return <Modal key={operation || "new"} title={title} close={close}
    save={target==="new"?"초대 코드 발급":title}
    danger={operation==="disable" || operation==="revoke" || operation==="demote" || operation==="logout"}
    extra={operation && <button type="button" className="link" onClick={()=>select(undefined)}>이전</button>}
    onSave={async form=>{
      const identity={current:String(form.get("current")??""),verified:form.has("verified")};
      const result=target==="new" ?
        await request<Code>("/operators","POST",{...identity,login:textField(form,"login")},csrf,undefined,"platform") :
        await request<Code|{action:Action}>("/operators/"+segment(target.id),"PUT",{
          ...identity,action:operation,revision:target.revision,
          ...(operation==="review" && {review_due:date || null}),
        },csrf,undefined,"platform");
      if("code" in result) setCode(result);
      else saved("운영자 계정에 변경 사항을 적용했습니다.");
    }}>
    <div className="staff-fields">
      {target==="new" ? <label>운영자 아이디<input name="login" required maxLength={64} pattern="[a-zA-Z0-9._\\-]+"
        autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="영문, 숫자, 마침표, 밑줄, 붙임표"/></label> :
        <p><strong>{target.login}</strong> · {roles[target.role]}</p>}
      <p>{detail}</p>
      {operation==="review" && <div className="op-review-date"><span>다음 검토일 (선택)</span>
        <CalendarField label="다음 검토일" name="review_due" available={day=>day>today} value={date} onChange={setDate}/>
        {date && <button className="link" type="button" onClick={()=>setDate("")}>지정 해제</button>}
      </div>}
      <PasswordField label="내 비밀번호" name="current"/>
      <label className="op-team-confirm"><input name="verified" type="checkbox" required/>
        {target==="new" || operation==="recover" || operation==="invite" ?
          "코드를 전달할 당사자의 신원과 담당 업무를 확인했습니다." : "대상 계정과 변경 내용을 확인했습니다."}</label>
    </div>
  </Modal>;
}
