"use client";

import { ExcelButton } from "./ExcelButton";
import { useState } from "react";
import { Check, RefreshCw, Settings } from "lucide-react";
import { errorText, koreanTime, localDate, query, request, stamp, textField, useResource } from "@/lib/api";
import {followUps, type FollowUp} from "@/lib/signupStatus";
import { can } from "@/lib/features";
import type { Answer } from "@/lib/forms";
import type { Context, Page } from "@/lib/types";
import { enabledSites, PortalManager, SiteChoice } from "./ApplicationSettings";
import { CalendarField } from "./CalendarField";
import { AnswerRows } from "./QuestionFields";
import { Empty, Loading, Modal, Pager, Pill } from "./Shared";
import { MembershipRecovery } from "./MembershipRecovery";
import {Picker} from "./Picker";

type Account={id:string;name:string;login:string;requested_at:number;employee_no?:string;member_number?:string;guardian?:boolean;linked?:boolean;receipt_expires?:number;follow_up?:FollowUp|null};
type Review={login:string;name:string;answers:Answer[];agreed_at?:number;channel?:"web"|"kiosk"|"existing";
  center?:{birth:string;gender:string;resident:boolean;area:string;pending_days:number;guardian:{name:string;relationship:string}}};
type Config={signup_open:boolean;member_intake:boolean;help_phone?:string;help_desk?:string};
type Action={kind:"follow";account:Account}|{kind:"portal"}|{kind:"recovery";account:Account}|{kind:"review";account:Account;details:Review}|{kind:"remove";account:Account}|{kind:"settings";data:Config};

export function Memberships({ctx,close}:{ctx:Context;close:()=>void}){
  const sites=enabledSites(ctx);
  const [chosen,choose]=useState("");
  const site=sites.find(s=>s.id===chosen)?.id??sites[0]?.id;
  const [action,show]=useState<Action>();
  const [page,move]=useState(0);
  const [pending,filter]=useState(true);
  const [existing,link]=useState(false);
  const [busy,wait]=useState(false);
  const [error,fail]=useState("");
  const [refresh,tick]=useState(0);
  const [end]=useState(()=>localDate(Math.floor(Date.now()/1000)+365*86400));
  const path="/members/"+site;
  const {data,error:loadError}=useResource<Page<Account>&Config>(site?path+query({pending:String(pending),offset:20*page}):null,ctx.revision+refresh);
  const csrf=ctx.session.csrf;
  const center=can(ctx.session,"member_profile");
  const rules=ctx.session.operations;
  const registered=action?.kind==="remove"&&!!action.account.member_number;
  function back(){show(undefined);fail("");link(false);}
  function done(msg:string){back();move(0);ctx.refresh(msg);}
  if(action?.kind==="portal")return <PortalManager ctx={ctx} close={back} initialSite={site}/>;
  if(action?.kind==="recovery")return <MembershipRecovery path={path} account={action.account} csrf={csrf} close={back}/>;
  if(action?.kind==="follow")return <Modal key="follow" title="가입 보완 안내" close={back} save="안내 저장" onSave={async form=>{
    await request(path+"/"+action.account.id+"/follow-up","PUT",{reason:textField(form,"reason")||null},csrf);
    done("가입 확인 화면에 안내를 반영했습니다.");
  }}>
    <strong>{action.account.name} · {action.account.login}</strong>
    <p>신청자가 가입 확인 코드로 조회하면 선택한 항목과 지점 연락처가 표시됩니다.</p>
    <Picker label="보완 항목" name="reason" defaultValue={action.account.follow_up??""}
      options={[{value:"",label:"보완 요청 해제 · 승인 대기"},...Object.entries(followUps).map(([value,label])=>({value,label}))]}/>
  </Modal>;
  if(action?.kind==="settings"){
    const {data:settings}=action;
    return <Modal key="settings" title="회원 웹 설정" close={back} save="설정 저장" onSave={async form=>{
      const phone=textField(form,"phone");
      if(phone&&(!/^\+?[0-9][0-9 ()-]{5,22}[0-9]$/.test(phone)||phone.replace(/\D/g,"").length<7))throw new Error("전화번호는 숫자 7자리 이상으로 입력하세요.");
      await request(path,"PUT",{signup_open:form.has("signup"),help_phone:phone,help_desk:textField(form,"desk"),
        member_intake:can(ctx.session,"online")?form.has("intake"):settings.member_intake},csrf);
      done("회원 웹 설정을 저장했습니다.");
    }}>
      <strong>{sites.find(s=>s.id===site)?.name}</strong>
      <label className="check"><input type="checkbox" name="signup" defaultChecked={settings.signup_open}/>회원가입 신청 받기</label>
      {can(ctx.session,"kiosk_join")&&<p className="muted">현장 회원가입은 이 설정과 키오스크 접수를 모두 켜면 사용할 수 있습니다.</p>}
      <p>{center?`만 ${rules?.guardian_age}세 이상은 본인이 동의한 뒤 바로 가입합니다. 그 미만은 법정대리인 동의 증빙을 확인한 뒤 승인하세요.`:"이 사업장 이름과 가입 양식을 기관 웹에 공개합니다. 관리자가 승인한 회원만 로그인할 수 있습니다."}</p>
      <label>회원 문의 전화 (선택)<input name="phone" type="tel" inputMode="tel" defaultValue={settings.help_phone}
        maxLength={24} placeholder="지점 대표번호"/></label>
      <label>방문 안내 (선택)<input name="desk" defaultValue={settings.help_desk} maxLength={100} placeholder="예시 1층 안내 데스크"/></label>
      <p className="muted">입력한 정보는 가입 접수를 중지해도 회원 웹에 공개됩니다. 개인 연락처는 입력하지 마세요. 방문 안내가 비어 있으면 가입 접수 중에만 사업장 위치를 표시합니다.</p>
      {can(ctx.session,"online")&&<>
        <label className="check"><input type="checkbox" name="intake" defaultChecked={settings.member_intake}/>로그인한 회원의 이용 신청 받기</label>
        <p>대관·행사·대여 중 사용 중인 기능을 회원에게 표시합니다. 비회원용 신청 링크는 신청 관리에서 따로 설정합니다.</p>
      </>}
    </Modal>;
  }
  if(action?.kind==="remove")return <Modal key="remove" title={pending?"가입 신청을 반려할까요?":registered?"회원 탈퇴를 처리할까요?":"웹 계정 연결을 해제할까요?"}
    close={back} danger save={pending?"신청 반려":registered?"탈퇴 처리":"연결 해제"} onSave={async()=>{
      await request(path+"/"+action.account.id+"?pending="+pending,"DELETE",undefined,csrf);
      done(pending?"가입 신청을 반려했습니다.":registered?"탈퇴 처리했습니다.":"웹 계정 연결을 해제했습니다.");
    }}>
    <strong>{action.account.name} · {action.account.login}</strong>
    <p>{pending?action.account.linked?"추가 등록 신청만 삭제됩니다. 기존 로그인 계정은 유지됩니다.":"가입 신청 정보가 삭제됩니다. 다시 가입하려면 새로 신청해야 합니다.":registered?"회원의 요청을 먼저 확인하세요. 가입 정보와 회원번호가 삭제되고 예정된 공간 예약은 취소됩니다. 계정 복구는 불가능합니다.":"로그인 계정과 발급한 QR이 삭제됩니다. 사용자 정보와 기존 출석·신청 기록은 유지됩니다."}</p>
  </Modal>;
  if(action?.kind==="review"&&action.details.center){
    if(!center)return <Modal title="동의 절차 일시 중지" close={back}><p>회원번호 발급 기능을 다시 켠 뒤 승인할 수 있습니다.</p></Modal>;
    const review=action.details;
    const detail=review.center;
    if(!detail?.guardian)return <Modal title="신청 정보 확인" close={back}><p>법정대리인 동의 정보를 확인할 수 없습니다. 가입을 다시 요청해 주세요.</p></Modal>;
    return <Modal key="guardian" title="법정대리인 동의 확인" close={back} save="확인 후 승인" onSave={async form=>{
      const result=await request<{number:string}>(path+"/"+action.account.id+"/guardian","POST",{
        method:textField(form,"method"),reference:textField(form,"reference"),verified:form.has("verified")
      },csrf);
      done("가입을 승인했습니다. 회원번호 "+result.number);
    }}>
      <dl className="application-details">
        <div><dt>이용자</dt><dd>{review.name} · {review.login}</dd></div>
        <div><dt>생년월일</dt><dd>{detail.birth}</dd></div>
        <div><dt>성별·거주지</dt><dd>{detail.gender} · {detail.resident?detail.area:"타 지역"}</dd></div>
        <div><dt>법정대리인</dt><dd>{detail.guardian.name} ({detail.guardian.relationship})</dd></div>
        <div><dt>동의 일시</dt><dd>{localDate(review.agreed_at??action.account.requested_at).replace("T"," ")} · {review.channel==="kiosk"?"키오스크":"회원 웹"}</dd></div>
        <AnswerRows answers={review.answers}/>
      </dl>
      <label>동의 증빙 종류<Picker name="method" label="동의 증빙 종류" placeholder="확인한 증빙 선택" required options={[
        {value:"signed_form",label:"서명된 동의서"},{value:"verified_electronic",label:"본인 확인을 거친 전자 동의서"}]}/></label>
      <label>증빙 관리번호<input name="reference" placeholder="센터 내부 관리번호" required minLength={2} maxLength={64} autoComplete="off"/>
        <small>전화번호나 주민등록번호를 입력하지 마세요. 한글, 영문, 숫자, 마침표, 밑줄, 하이픈, /만 사용할 수 있습니다.</small></label>
      <label className="check"><input type="checkbox" required name="verified"/>법정대리인의 신원과 관계, 동의 증빙을 확인했습니다.</label>
    </Modal>;
  }
  if(action?.kind==="review")return <Modal key="review" title="회원가입 승인" close={back} save="가입 승인" onSave={async form=>{
    await request(path+"/"+action.account.id+"/approve","POST",{
      employee_no:textField(form,"number"),affiliation:textField(form,"affiliation"),existing,
      ends:existing?0:koreanTime(textField(form,"ends"))
    },csrf);
    done("가입을 승인했습니다. 회원이 웹에서 로그인할 수 있습니다.");
  }}>
    <dl className="application-details">
      <div><dt>이름</dt><dd>{action.details.name}</dd></div>
      <div><dt>아이디</dt><dd>{action.details.login}</dd></div>
      <AnswerRows answers={action.details.answers}/>
    </dl>
    <label className="check"><input type="checkbox" checked={existing} onChange={e=>link(e.target.checked)}/>기존 사용자와 연결</label>
    <label>사용자 번호<input key={String(existing)} name="number" pattern="[a-zA-Z0-9._\-]+" maxLength={64} required defaultValue={existing?"":action.account.login}/></label>
    {existing?<p>이름과 사용자 번호, 사업장의 이용 권한을 확인해 연결합니다. 기존 이용 기간과 가입 응답을 유지합니다.</p>:<>
      <label>소속 (선택)<input name="affiliation" maxLength={80}/></label>
      <label>이용 종료 (한국 시간)<CalendarField label="회원 이용 종료" name="ends" defaultValue={end} timed required/></label>
      <p>승인 시점부터 이용할 수 있습니다. 얼굴 정보와 출입 권한은 등록하지 않습니다.</p>
    </>}
    <label className="check"><input type="checkbox" required/>신청자 본인과 사용자 정보를 확인했습니다.</label>
  </Modal>;
  return <Modal key="list" title="회원 웹 관리" inspector close={close}>
    {sites.length>1&&<SiteChoice sites={sites} value={site??""} choose={id=>{choose(id);move(0);fail("");}}/>}
    {!data?<Loading shape="list" error={loadError}/>:<>
      <div className="member-tools">
        <strong>{sites.find(s=>s.id===site)?.name}</strong>
        <Pill tone={data.signup_open?"good":""}>{data.signup_open?"가입 접수 중":"가입 중지"}</Pill>
        {can(ctx.session,"kiosk_join")&&<button type="button" className="btn" disabled={busy} onClick={()=>show({kind:"portal"})}>키오스크 접수 설정</button>}
        <div className="export-actions">
          <ExcelButton ctx={ctx} name={pending?"가입대기":"회원계정"} path={path+query({pending:String(pending),excel:"true"})}/>
          <button type="button" className="btn" disabled={busy} onClick={()=>show({kind:"settings",data})}><Settings/>회원 웹 설정</button>
        </div>
      </div>
      <div className="apply-kinds" role="group" aria-label="회원 계정 상태">
        {["승인 대기","승인된 회원"].map((label,i)=><button type="button" key={label} disabled={busy} aria-pressed={pending===(i===0)}
          onClick={()=>{filter(i===0);move(0);fail("");}}>{label}</button>)}
        <button type="button" aria-label="회원 목록 새로고침" disabled={busy} onClick={()=>tick(n=>n+1)}><RefreshCw size={17}/></button>
      </div>
      {pending&&<p>{center?`만 ${rules?.guardian_age}세 미만은 법정대리인 동의 증빙을 확인하세요. 신규 신청은 ${rules?.pending_days}일 이내에 승인하지 않으면 파기됩니다.`:"신청일로부터 30일 이내에 가입을 승인하거나 반려해 주세요."}</p>}
      {error&&<p className="notice error" role="alert">{error}</p>}
      {data.items.length===0?<Empty>{pending?"승인을 기다리는 신청이 없습니다.":"연결된 웹 계정이 없습니다."}</Empty>:
        <ul className="member-requests">{data.items.map(a=><li key={a.id}>
          <strong>{a.name} · {a.login}<small>{pending?stamp(a.requested_at)+" 신청":a.member_number?"회원번호 "+a.member_number:"사용자 번호 "+a.employee_no}</small></strong>
          {pending&&a.receipt_expires&&<button type="button" className="link" disabled={busy} aria-haspopup="dialog"
            onClick={()=>show({kind:"follow",account:a})}>{a.follow_up?"보완 요청 중":"보완 안내"}</button>}
          {!pending&&<button type="button" className="btn" disabled={busy} onClick={()=>show({kind:"recovery",account:a})}>계정 찾기</button>}
          <button type="button" className="link" disabled={busy} onClick={()=>show({kind:"remove",account:a})}>{pending?"반려":a.member_number?"탈퇴 처리":"연결 해제"}</button>
          {pending&&<button type="button" className="btn" disabled={busy} onClick={async()=>{
            wait(true);fail("");
            try{
              const details=await request<Review>(path+"/"+a.id+"/review","POST",{},csrf);
              show({kind:"review",account:a,details});
            } catch(err){fail(errorText(err));}finally{wait(false);}
          }}><Check/>검토</button>}
        </li>)}</ul>}
      <Pager total={data.total} page={page} size={20} set={move}/>
    </>}
  </Modal>;
}
