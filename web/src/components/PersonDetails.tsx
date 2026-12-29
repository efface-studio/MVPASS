import { Building2, ChevronDown, ChevronRight, History, ScanFace, ShieldAlert, UserRoundCheck } from "lucide-react";
import { tenantLabel } from "@/lib/tenantAddress";
import { localDate } from "@/lib/api";
import { allowed, can } from "@/lib/features";
import type { Context, Permission, Person } from "@/lib/types";
import { CopyValue } from "./CopyValue";
import { Modal, Pill } from "./Shared";

export type PersonAction = "add" | "edit" | "permission" | "detach" | "ticket" | "connect" | "erase" | "remove";

// Permissions describe the source of an enrollment, not how many devices have a copy.
export function FaceRegistration({memberships}: {memberships: Permission[]}) {
  if (memberships.some(p => p.enrolled)) return <Pill tone="good">등록됨</Pill>;
  if (memberships.some(p => p.shared_enrolled)) return <Pill tone="info">다른 사업장 공유</Pill>;
  if (memberships.some(p => p.local_enrolled)) return <Pill>기기 내 등록</Pill>;
  return <Pill>미등록</Pill>;
}

type Props = {
  ctx: Context;
  person: Person;
  close: () => void;
  command: (action: PersonAction) => void;
  answers: () => void;
};

export function PersonDetails({ctx,person,close,command,answers}: Props) {
  const {session,devices,site} = ctx;
  const owner = session.role === "owner", writer = session.role !== "auditor";
  const face = can(session,"face");
  const memberships = person.permissions.filter(p => !site || p.site_id === site);
  const filter = {user_id:person.id,label:person.name};
  const ticket = writer && devices.some(d => !d.local_sync && d.state === "paired" && (!site || d.site_id === site));
  const link = writer && person.enabled && person.affiliation && memberships.some(p =>
    p.enabled && p.service_only && !p.local_enrolled &&
    devices.some(d => d.local_sync && d.site_id === p.site_id && d.state === "paired"));
  const visits = allowed(session,"visits");
  const bookings = writer && can(session,"reservation");
  const signup = writer && can(session,"forms") && memberships.length > 0;

  return <Modal inspector title={person.name} close={close}>
    <section className="inspector-section">
      <h3>사용자 정보<Pill tone={person.enabled ? "good" : ""}>{person.enabled ? "활성" : "중지"}</Pill></h3>
      <dl className="details">
        {session.platform&&<><dt>기관</dt><dd>{session.organization}<small>{tenantLabel(session.slug)}.mvpass.kr</small></dd></>}
        {owner&&can(session,"member")&&<><dt>회원 아이디</dt><dd>{person.web_login||"미연결"}</dd></>}
        <dt>사용자 번호</dt><dd><CopyValue label="사용자 번호" value={person.employee_no}/></dd>
        {can(session,"audit") && <><dt>대상 ID</dt><dd><CopyValue label="대상 ID" value={person.id}/></dd></>}
        <dt>소속</dt><dd>{person.affiliation || "소속 없음"}</dd>
      </dl>
      {(visits || bookings) && <div className="detail-links">
        {visits && <button type="button" onClick={()=>ctx.go("visits",filter)}><UserRoundCheck/>출석·이용 기록<ChevronRight/></button>}
        {bookings && <button type="button" onClick={()=>ctx.go("bookings",filter)}><History/>예약 내역<ChevronRight/></button>}
      </div>}
      {(owner || signup) && <div className="detail-actions">
        {owner && <button type="button" aria-haspopup="dialog" onClick={()=>command("edit")}>정보 수정<ChevronRight/></button>}
        {signup && <button type="button" aria-haspopup="dialog" onClick={answers}>가입 응답<ChevronRight/></button>}
      </div>}
    </section>
    <section className="inspector-section person-access">
      <h3><Building2/>사업장 이용 권한</h3>
      {memberships.length ? <ul>{memberships.map(p=><li key={p.site_id}>
        <strong>{p.site_name}</strong>{face&&<FaceRegistration memberships={[p]}/>}{!p.enabled && <Pill>이용 중지</Pill>}
        <span>{localDate(p.starts).replace("T"," ")} – {localDate(p.ends).replace("T"," ")}</span>
      </li>)}</ul> : <p>등록된 사업장이 없습니다.</p>}
      {writer && <button type="button" className="btn" aria-haspopup="dialog" onClick={()=>command("permission")}>권한 설정</button>}
    </section>
    {face && <section className="inspector-section">
      <h3><ScanFace/>얼굴 등록<FaceRegistration memberships={memberships}/></h3>
      {memberships.some(p=>p.enrolled) && <p>같은 사업장에서 얼굴인식이 승인된 키오스크끼리 등록 정보를 동기화합니다. 같은 인식 모델을 사용하는 기기에서 이용할 수 있습니다.</p>}
      {memberships.some(p=>p.local_enrolled) && <p>기기에만 보관한 얼굴 정보는 다른 기기로 전송되지 않습니다.</p>}
      {memberships.some(p=>p.shared_enrolled) ? <p>다른 사업장에서 공유에 동의한 등록 정보가 있습니다. 호환되는 승인 기기에서 이용할 수 있습니다.</p> :
        session.operations?.face_sharing && <p>지점 간 공유에 동의하면 이용 권한이 있는 다른 사업장에서도 사용할 수 있습니다.</p>}
      {writer && <div className="detail-actions">
        {ticket && <button type="button" aria-haspopup="dialog" onClick={()=>command("ticket")}>얼굴 등록·재등록<ChevronRight/></button>}
        {link && <button type="button" aria-haspopup="dialog" onClick={()=>command("connect")}>기기 연결<ChevronRight/></button>}
        <button type="button" onClick={()=>ctx.go("logs",filter)}>인증 기록<ChevronRight/></button>
      </div>}
    </section>}
    {writer && (face || owner) && <details className="inspector-section inspector-fold person-remove">
      <summary><ShieldAlert/>{owner ? "소속 해제 및 삭제" : "생체정보 삭제"}<ChevronDown/></summary>
      <div className="detail-actions">
        {owner && <button type="button" aria-haspopup="dialog" onClick={()=>command("detach")}>소속 해제<ChevronRight/></button>}
        {face && <button type="button" aria-haspopup="dialog" onClick={()=>command("erase")}>생체정보 삭제<ChevronRight/></button>}
        {owner && <button type="button" aria-haspopup="dialog" onClick={()=>command("remove")}>사용자 삭제<ChevronRight/></button>}
      </div>
    </details>}
  </Modal>;
}
