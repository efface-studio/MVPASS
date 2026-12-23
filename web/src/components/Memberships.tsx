"use client";

import { useState } from "react";
import { Check, RefreshCw, Settings } from "lucide-react";
import { errorText, koreanTime, localDate, query, request, stamp, textField, useResource } from "@/lib/api";
import { can } from "@/lib/features";
import type { Answer } from "@/lib/forms";
import type { Context, Page } from "@/lib/types";
import { enabledSites, SiteChoice } from "./ApplicationSettings";
import { CalendarField } from "./CalendarField";
import { AnswerRows } from "./QuestionFields";
import { Empty, Loading, Modal, Pager, Pill } from "./Shared";
import { MembershipRecovery } from "./MembershipRecovery";

type Account={id:string;name:string;login:string;requested_at:number;employee_no?:string};
type Review={login:string;name:string;answers:Answer[]};
type Config={signup_open:boolean;member_intake:boolean};
type Action={kind:"recovery";account:Account}|{kind:"review";account:Account;details:Review}|{kind:"remove";account:Account}|{kind:"settings";data:Config};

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
  function back(){show(undefined);fail("");link(false);}
  function done(msg:string){back();move(0);ctx.refresh(msg);}
  if(action?.kind==="recovery")return <MembershipRecovery path={path} account={action.account} csrf={csrf} close={back}/>;
  if(action?.kind==="settings"){
    const {data:settings}=action;
    return <Modal key="settings" title="회원 웹 설정" close={back} save="설정 저장" onSave={async form=>{
      await request(path,"PUT",{signup_open:form.has("signup"),
        member_intake:can(ctx.session,"online")?form.has("intake"):settings.member_intake},csrf);
      done("회원 웹 설정을 저장했습니다.");
    }}>
      <strong>{sites.find(s=>s.id===site)?.name}</strong>
      <label className="check"><input type="checkbox" name="signup" defaultChecked={settings.signup_open}/>회원가입 신청 받기</label>
      <p>이 사업장 이름과 가입 양식을 기관 웹에 공개합니다. 관리자가 승인한 회원만 로그인할 수 있습니다.</p>
      {can(ctx.session,"online")&&<>
        <label className="check"><input type="checkbox" name="intake" defaultChecked={settings.member_intake}/>로그인한 회원의 이용 신청 받기</label>
        <p>대관·행사·대여 중 사용 중인 기능을 회원에게 표시합니다. 비회원용 신청 링크는 신청 관리에서 따로 설정합니다.</p>
      </>}
    </Modal>;
  }
  if(action?.kind==="remove")return <Modal key="remove" title={pending?"가입 신청을 반려할까요?":"웹 계정 연결을 해제할까요?"}
    close={back} danger save={pending?"신청 반려":"연결 해제"} onSave={async()=>{
      await request(path+"/"+action.account.id+"?pending="+pending,"DELETE",undefined,csrf);
      done(pending?"가입 신청을 반려했습니다.":"웹 계정 연결을 해제했습니다.");
    }}>
    <strong>{action.account.name} · {action.account.login}</strong>
    <p>{pending?"가입 신청 정보가 삭제됩니다. 다시 가입하려면 새로 신청해야 합니다.":"로그인 계정과 발급한 QR이 삭제됩니다. 사용자 정보와 기존 출석·신청 기록은 유지됩니다."}</p>
  </Modal>;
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
  return <Modal key="list" title="회원 웹 관리" close={close}>
    {sites.length>1&&<SiteChoice sites={sites} value={site??""} choose={id=>{choose(id);move(0);fail("");}}/>}
    {!data?<Loading error={loadError}/>:<>
      <div className="member-tools">
        <strong>{sites.find(s=>s.id===site)?.name}</strong>
        <Pill tone={data.signup_open?"good":""}>{data.signup_open?"가입 접수 중":"가입 중지"}</Pill>
        <button type="button" className="btn" disabled={busy} onClick={()=>show({kind:"settings",data})}><Settings/>회원 웹 설정</button>
      </div>
      <div className="apply-kinds" role="group" aria-label="회원 계정 상태">
        {["승인 대기","승인된 회원"].map((label,i)=><button type="button" key={label} disabled={busy} aria-pressed={pending===(i===0)}
          onClick={()=>{filter(i===0);move(0);fail("");}}>{label}</button>)}
        <button type="button" aria-label="회원 목록 새로고침" disabled={busy} onClick={()=>tick(n=>n+1)}><RefreshCw size={17}/></button>
      </div>
      {pending&&<p>신청일로부터 30일 이내에 가입을 승인하거나 반려해 주세요.</p>}
      {error&&<p className="notice error" role="alert">{error}</p>}
      {data.items.length===0?<Empty>{pending?"승인을 기다리는 신청이 없습니다.":"연결된 웹 계정이 없습니다."}</Empty>:
        <ul className="member-requests">{data.items.map(a=><li key={a.id}>
          <strong>{a.name} · {a.login}<small>{pending?stamp(a.requested_at)+" 신청":"사용자 번호 "+a.employee_no}</small></strong>
          {!pending&&<button type="button" className="btn" disabled={busy} onClick={()=>show({kind:"recovery",account:a})}>계정 찾기</button>}
          <button type="button" className="link" disabled={busy} onClick={()=>show({kind:"remove",account:a})}>{pending?"반려":"연결 해제"}</button>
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
