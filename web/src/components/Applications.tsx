"use client";

import { ReturnDialog, ReturnHistory, held } from "./RentalReturns";
import { ExcelButton } from "./ExcelButton";
import type { LoadSlots } from "@/lib/booking";
import { SpaceBoard } from "./center-admin/SpaceBoard";
import { FacilityReport } from "./center-admin/FacilityReport";
import "./center-admin/admin.css";
import { RentalSettings } from "./RentalSettings";
import { FrontDesk } from "./FrontDesk";
import { useReceiptClock } from "./useReceiptClock";
import { ReceiptActions, ReceiptPolicy } from "./ReceiptActions";
import { RentalDetails } from "./RentalFields";
import { BookingSettings } from "./BookingSettings";
import { CenterIntervalSettings } from "./CenterIntervalSettings";
import { useEffect, useCallback, useRef, useState, type FormEvent } from "react";
import { can } from "@/lib/features";
import { applicationActions, applicationTabs, type ApplicationSetup, type ApplicationTab } from "@/lib/applicationNavigation";
import type { ManagedEvent } from "@/lib/forms";
import { bands, roleLabel } from "@/lib/roomParty";
import { AnswerRows } from "./QuestionFields";
import { FormEditor } from "./QuestionEditor";
import { Events } from "./Events";
import { Link2, Plus } from "lucide-react";
import { errorText, koreanTime, localDate, query, request, segment, textField, useResource } from "@/lib/api";
import {
  applicationKinds, applicationStatus, available, intakeSource, newReceipt, readSubmission, requestStatus, requestTimes,
  type Applicant, type Application, type Kind, type Intake, type ManagedAsset, type RequestAction, type RequestState,
} from "@/lib/applications";
import type { Context, Filter, Page, Person } from "@/lib/types";
import { CalendarField } from "./CalendarField";
import { ApplicationFields } from "./ApplicationFields";
import { enabledSites, PortalManager, ResourceList, SiteChoice, type ManagementProps } from "./ApplicationSettings";
import { Picker } from "./Picker";
import { Empty, Loading, Modal, Pager, Pill } from "./Shared";

const declineOptions=[
  {value:"contact",label:"기관에 문의해 주세요"},
  {value:"schedule",label:"이용 시간 변경 필요"},
  {value:"capacity",label:"인원 또는 수량 초과"},
  {value:"eligibility",label:"신청 대상에 해당하지 않음"},
  {value:"incomplete",label:"신청 정보 보완 필요"},
  {value:"policy",label:"기관 이용 조건 미충족"},
];
const noticeLabel={desk:"직접 안내 필요",member:"회원 알림 미확인",seen:"회원 확인",checked:"담당자 안내 완료"};
const size = 25;
const states: RequestState[] = ["waiting","pending","approved","in_use","completed","declined","canceled","expired"];
const tone = {waiting:"warn",pending:"warn", approved:"info", in_use:"good", completed:"", expired:"", canceled:"", declined:"bad"};
const endpoint = (row: Application) => "/applications/"+segment(row.site_id)+"/"+segment(row.id);

function StaffMember({ctx,site,select}:{ctx:Context;site:string;select:(person?:Person)=>void}){
  const [input,edit]=useState("");
  const [term,search]=useState("");
  const [value,choose]=useState("");
  useEffect(()=>{
    const timer=setTimeout(()=>search(input.trim()),220);
    return ()=>clearTimeout(timer);
  },[input]);
  const result=useResource<Page<Person>>(term?"/people"+query({site_id:site,q:term,limit:50}):null,ctx.revision);
  const eligible=result.data?.items.filter(p=>p.enabled&&p.permissions.some(x=>x.site_id===site&&x.enabled))??[];
  return <div className="person-picker">
    <label>확인한 회원 찾기 (선택)<input type="search" value={input} maxLength={80} placeholder="이름, 소속, 사용자 번호" autoComplete="off"
      onChange={e=>{edit(e.target.value);select();choose("");}}/></label>
    {term&&(!result.data?<Loading shape="line" error={result.error}/>:<label>신청 회원<Picker label="신청 회원" value={value}
       onChange={v=>{choose(v);select(eligible.find(p=>p.id===v));}}
       options={[{value:"",label:"비회원 접수"},...eligible.map(p=>({value:p.id,label:[p.name,p.affiliation,p.employee_no].filter(Boolean).join(" · ")}))]}/></label>)}
    <small>회원으로 접수하면 해당 회원의 이용 한도와 소속별 조건이 적용됩니다.</small>
  </div>;
}

function StaffForm({ctx,kind,close,manage}:ManagementProps & {kind:Kind;manage:()=>void}) {
  const sites=enabledSites(ctx);
  const [site,choose]=useState(sites[0]?.id??"");
  const [person,select]=useState<Person>();
  const loadSlots=useCallback<LoadSlots>((data,signal)=>request("/booking-slots/"+site+query({member_id:person?.id??""}),"POST",data,ctx.session.csrf,signal),[site,ctx.session.csrf,person?.id]);
  const catalog=useResource<Intake>(site?"/intake/"+site:null,ctx.revision);
  const ready=catalog.data&&available(catalog.data,kind);
  const nonce=useRef("");
  const type=applicationKinds[kind];
  return <Modal title={kind==="visitor"?"행사 참가자 등록":type.title+" 신청 등록"} close={close} save="신청 접수" onSave={!ready ? undefined : async data=>{
    nonce.current ||= newReceipt();
    await request("/applications","POST",{...readSubmission(data,kind,nonce.current),site_id:site,member_id:person?.id},ctx.session.csrf);
    close();ctx.refresh(kind==="visitor"?"행사 참가자를 등록했습니다.":"신청을 접수했습니다. 목록에서 처리 상태를 확인하세요.");
  }}>
    <SiteChoice sites={sites} value={site} choose={s=>{choose(s);select(undefined);}}/>
    {ready&&kind!=="visitor"&&can(ctx.session,"member")&&<StaffMember key={"person-"+site} ctx={ctx} site={site} select={select}/>}
    {ready && catalog.data ? <ApplicationFields loadSlots={loadSlots} key={site+(person?.id??"")} member={!!person} applicant={person} kind={kind} intake={catalog.data} staff organization={ctx.session.organization}/> :
      !catalog.data ? <Loading shape="form" error={catalog.error}/> : kind==="visitor"?<>
        <p>신청을 받는 행사가 없습니다. 행사를 등록하고 접수를 시작하세요.</p>
        <button type="button" className="btn" onClick={manage}>행사 관리</button>
      </>:<>
        <p>이 사업장에 등록된 {type.object} 항목이 없습니다. 항목을 등록하고 신청을 받아 주세요.</p>
        <button type="button" className="btn" onClick={manage}>장소·물품 관리</button>
      </>}
  </Modal>;
}

function ApplicationDetails({row}: {row:Application}) {
  const type=applicationKinds[row.kind];
  return <>
    <dl className="application-details">
      <div><dt>사업장</dt><dd>{row.site_name}</dd></div>
      {row.decision&&<div><dt>반려 안내</dt><dd>{row.decision}</dd></div>}
      {row.notification&&<div><dt>대기 확정</dt><dd>{noticeLabel[row.notification]}</dd></div>}
      {row.name && <div><dt>신청자</dt><dd>{row.name}{row.affiliation && " · "+row.affiliation}</dd></div>}
      {row.event_name && <div><dt>행사</dt><dd>{row.event_name} · {row.event_location}</dd></div>}
      {row.resource_name && <div><dt>{type.object}</dt><dd>{row.resource_name} · {row.quantity}{type.unit}</dd></div>}
      {row.rental?<RentalDetails row={row}/>:<div><dt>이용 일시</dt><dd>{requestTimes(row)}</dd></div>}
      <ReceiptPolicy row={row}/>
      <div><dt>접수 일시</dt><dd>{localDate(row.submitted_at).replace("T"," ")} · {intakeSource[row.source]}</dd></div>
      {row.started_at && !row.event_id && <div><dt>{type.start}</dt><dd>{localDate(row.started_at).replace("T"," ")}</dd></div>}
      {row.finished_at && <div><dt>{type.finish}</dt><dd>{localDate(row.finished_at).replace("T"," ")}</dd></div>}
    </dl>
  </>;
}

export function RequestDetails({ctx,row,close}: ManagementProps & {row:Application}) {
  const now=useReceiptClock([row]);
  const [contact,set] = useState<Applicant>();
  const [error,fail] = useState("");
  const [loading,busy] = useState(false);
  const type=applicationKinds[row.kind];
  return <Modal title={type.title+" · "+applicationStatus(row)} inspector close={close}>
    <ApplicationDetails row={row}/>
    {ctx.session.role!=="auditor"&&<ReceiptActions entry={row} staff now={now}
      load={(data,signal)=>request(endpoint(row)+"/slots","POST",data,ctx.session.csrf,signal)}
      send={body=>request(endpoint(row)+"/adjust","POST",body,ctx.session.csrf)}
      done={()=>{close();ctx.refresh("변경된 이용 조건을 저장했습니다.");}}/>}
    {contact ? <dl className="application-details request-private">
      <div><dt>연락처</dt><dd>{contact.phone||"미수집"}</dd></div>
      <AnswerRows answers={contact.answers}/>
      {contact.companions?.map((person,i)=><div key={i}>
        <dt>동반자 {i+1}</dt>
        <dd>{[roleLabel[person.role],person.member?"회원 확인":null,person.name,person.phone,person.band&&bands[person.band]].filter(Boolean).join(" · ")}</dd>
      </div>)}
      {contact.host && <div><dt>방문 대상</dt><dd>{contact.host}</dd></div>}
      {contact.purpose && <div><dt>{row.kind==="visitor"?"방문":"이용"} 목적</dt><dd>{contact.purpose}</dd></div>}
    </dl> : row.name!==null && ctx.session.role!=="auditor" && <>
      <p>업무에 필요한 경우에만 조회하세요. 조회 이력은 감사 기록에 남습니다.</p>
      <button className="btn" type="button" disabled={loading} onClick={async()=>{
        busy(true);fail("");
        try { set(await request<Applicant>(endpoint(row)+"/contact","POST",{},ctx.session.csrf)); }
        catch(err) { fail(errorText(err)); }
        finally { busy(false); }
      }}>{loading?"확인 중":"연락처·상세 정보 확인"}</button>
    </>}
    {!!contact?.companions?.length&&<div className="export-actions">
      <span>동반자 {contact.companions.length}명</span>
      <ExcelButton ctx={ctx} name="대관 동반자" path={endpoint(row)+"/companions.xlsx"}/>
    </div>}
    {ctx.session.role!=="auditor"&&(row.notification==="member"||row.notification==="desk")&&<>
      <p>문자 알림은 발송되지 않습니다. 직접 참가자에게 안내한 뒤 완료로 표시해 주세요.</p>
      <button type="button" className="btn" disabled={loading} onClick={async()=>{
        busy(true);fail("");
        try{
          await request(endpoint(row)+"/follow-up","POST",{},ctx.session.csrf);
          close();ctx.refresh("대기 확정 안내를 완료했습니다.");
        }catch(err){fail(errorText(err));}finally{busy(false);}
      }}>직접 안내 완료</button>
    </>}
    {error&&<p className="notice error" role="alert">{error}</p>}
  </Modal>;
}

interface Action { row:Application; action:RequestAction }
export function ConfirmAction({ctx,row,action,close}:ManagementProps & Action) {
  const type=applicationKinds[row.kind];
  const title={approve:"신청 승인",decline:"신청 반려",cancel:"신청 취소",start:type.start,finish:type.finish,attend:"참석 확인"}[action];
  if(action==="finish"&&row.kind==="item"&&row.returns)return <ReturnDialog ctx={ctx} row={row} close={close}/>;
  const danger=action==="decline" || action==="cancel";
  return <Modal title={title} close={close} save={title} danger={danger} onSave={async form=>{
    const reason=action==="decline"?textField(form,"reason"):undefined;
    await request(endpoint(row)+"/action","POST",{action,reason,version:row.version},ctx.session.csrf);
    close();ctx.refresh(title+" 처리를 마쳤습니다.");
  }}>
    <ApplicationDetails row={row}/>
    {action==="decline"&&<label>신청자에게 표시할 반려 사유
      <Picker label="반려 사유" name="reason" options={declineOptions} defaultValue="contact" required/>
      <small>신청 내역에 사유와 재신청 안내가 남습니다.</small>
    </label>}
    {danger && <p className="negative">이 작업은 되돌릴 수 없습니다. 신청자 정보가 즉시 삭제됩니다.</p>}
    {action==="approve" && row.kind!=="visitor" && <p>승인할 때 다른 신청과 시간이 겹치는지, 이용 가능한 수량이 충분한지 다시 확인합니다.</p>}
    {action==="finish" && row.kind==="item" && <p>대여한 물품 {row.quantity}개{row.rental?.linked_name&&"와 "+row.rental.linked_name+" "+(row.rental.linked_count??1)+"개"}를 모두 돌려받았는지 확인해 주세요.</p>}
  </Modal>;
}

function RequestRows({ctx,rows,now}: {ctx:Context; rows:Application[]; now:number}) {
  const [view,open] = useState<Application>();
  const [change,act] = useState<Action>();
  const [restore,repair]=useState<Application>();
  const canEdit=ctx.session.role!=="auditor";
  const [selection,select]=useState<Application[]>([]);
  const [review,confirm]=useState(false);
  const base=selection[0];
  const targets=canEdit?rows.filter(r=>r.state==="pending"&&r.kind!=="visitor"):[];
  const eligible=(row:Application)=>!base||base.site_id===row.site_id&&base.kind===row.kind;
  const current=targets.filter(eligible);
  function selected(row:Application){return selection.some(item=>item.id===row.id);}
  return <>
    {!!(targets.length||selection.length)&&<div className="batch-actions">
      <label className="check"><input type="checkbox" disabled={!current.length}
        checked={!!current.length&&current.every(selected)}
        onChange={event=>{
          const first=base??current[0];
          select(event.target.checked&&first?current.filter(r=>r.site_id===first.site_id&&r.kind===first.kind):[]);
        }}/>이 페이지 승인 대기 선택</label>
      <span>{base?base.site_name+" · "+selection.length+"건":"같은 사업장·종류끼리 선택"}</span>
      <button type="button" className="btn" disabled={!base} onClick={()=>confirm(true)}>선택 승인</button>
    </div>}
    {review&&base&&<Modal title="선택한 신청 승인" close={()=>confirm(false)} save={selection.length+"건 승인"} onSave={async()=>{
      const result=await request<{approved:number;held:number;skipped:number;duplicate:number}>(
        "/applications/"+segment(base.site_id)+"/approve-batch","POST",
        {kind:base.kind,rows:selection.map(({id,version})=>({id,version}))},ctx.session.csrf);
      confirm(false);select([]);
      ctx.refresh("승인 "+result.approved+"건 · 보류 "+result.held+"건 · 변경 또는 처리됨 "+result.skipped+"건 · 중복 "+result.duplicate+"건");
    }}>
      <strong>{base.site_name} · {applicationKinds[base.kind].title}</strong>
      <p>접수 순서대로 시간을 확인하고, 정원이나 재고가 부족하면 해당 건만 보류합니다.</p>
      <ul className="batch-review">{selection.map(item=><li key={item.id}>
        <strong>{item.resource_name} · {item.quantity}{applicationKinds[item.kind].unit}</strong>
        <span>{item.name||"이름 없음"} · {requestTimes(item)}</span>
      </li>)}</ul>
    </Modal>}
    <div className="table-scroll" role="region" aria-label="신청 내역 표" tabIndex={0}>
      <table className="record-list"><thead><tr>
        <th>이용 일시</th><th>신청자</th><th>신청 내역</th><th>사업장</th><th>상태</th><th>{canEdit?"처리":"확인"}</th>
      </tr></thead>
      <tbody>{rows.map(row=>{
        const type=applicationKinds[row.kind];
        const time=requestTimes(row.pickup_until&&!row.started_at?{starts:row.starts,ends:row.pickup_until}:row).split(" – ");
        const late=row.state==="in_use" && row.ends+(row.overdue_grace??0)*60<=now;
        return <tr key={row.id}>
          <td data-label="이용 일시">{canEdit&&row.state==="pending"&&row.kind!=="visitor"?
            <label className="check batch-pick"><input type="checkbox" disabled={!eligible(row)} checked={selected(row)}
              aria-label={[row.name||row.resource_name,time[0],"승인 선택"].join(" ")}
              onChange={e=>select(e.target.checked?[...selection,row]:selection.filter(item=>item.id!==row.id))}/>
              <strong>{time[0]}</strong></label>:<strong>{time[0]}</strong>}<small>{time[1]}까지</small></td>
          <td data-label="신청자">{row.name ? <><strong>{row.name}</strong><small>{row.affiliation}</small></> : ctx.session.role==="auditor"?"비공개":row.name===""?"이름 미수집":"정보 삭제"}</td>
          <td data-label="신청 내역">{row.event_name??row.resource_name??type.title}{row.kind!=="visitor" && <small>{row.quantity}{type.unit}{row.rental?.linked_name&&" + "+row.rental.linked_name+" "+(row.rental.linked_count??1)+"개"}</small>}</td>
          <td data-label="사업장">{row.site_name}<small>{intakeSource[row.source]}</small></td>
          <td data-label="상태"><Pill tone={late?"bad":tone[row.state]}>{applicationStatus(row)}</Pill>
            {row.returns&&row.state==="in_use"&&<small>미반납 {row.returns.main.remaining}개{row.returns.linked&&" · 연계 "+row.returns.linked.remaining+"개"}</small>}
            {held(row)>0&&<small className="negative">점검·분실 {held(row)}개</small>}
            {row.notification&&<small>{noticeLabel[row.notification]}</small>}
            {late && <small className="negative">{row.kind==="item"?"반납 지연":"시간 초과"}</small>}</td>
          <td data-label={canEdit?"처리":"확인"}><div className="actions">
            {canEdit && row.state==="pending" && <>
              <button className="link" onClick={()=>act({row,action:"approve"})}>승인</button>
              <button className="link negative" onClick={()=>act({row,action:"decline"})}>반려</button>
            </>}
            {canEdit&&row.state==="waiting"&&<button className="link negative" onClick={()=>act({row,action:"cancel"})}>대기 취소</button>}
            {canEdit && row.state==="approved" && <>
              <button className="link" disabled={now<(row.start_from??row.starts)} title={now<(row.start_from??row.starts)?"이용 시작 시각부터 처리할 수 있습니다":undefined}
                onClick={()=>act({row,action:row.event_id?"attend":"start"})}>{type.start}</button>
              {(!row.event_id||now<row.ends)&&<button className="link negative" onClick={()=>act({row,action:"cancel"})}>취소</button>}
            </>}
            {canEdit && row.state==="in_use" && <button className="link" onClick={()=>act({row,action:"finish"})}>{type.finish}</button>}
            {canEdit&&held(row)>0&&<button type="button" aria-haspopup="dialog" className="link" onClick={()=>repair(row)}>수리·회수</button>}
            <button className="link request-more" onClick={()=>open(row)}>상세</button>
          </div></td>
        </tr>;
      })}</tbody></table>
    </div>
    {view && <RequestDetails ctx={ctx} row={view} close={()=>open(undefined)}/>}
    {restore&&<ReturnDialog ctx={ctx} row={restore} restore close={()=>repair(undefined)}/>}
    {change && <ConfirmAction ctx={ctx} {...change} close={()=>act(undefined)}/>}
  </>;
}

function RequestList({ctx,kind,filter,add,event,clearEvent}: {ctx:Context; kind:Kind; filter:Filter; add:()=>void;event?:ManagedEvent;clearEvent:()=>void}) {
  const [criteria,set] = useState({state:filter.requestState??"",day:"",resource_id:""});
  const [page,turn] = useState(0);
  const start=criteria.day?koreanTime(criteria.day+"T00:00"):undefined;
  const options=useResource<ManagedAsset[]>(kind==="visitor"?null:"/resources"+query({site_id:ctx.site}),ctx.revision);
  const [reminders,follow]=useState(false);
  const [unavailable,heldOnly]=useState(false);
  const [ledger,ledgerOpen]=useState(false);
  const criteriaForList={
    reminders:reminders?"true":undefined,
    unavailable:unavailable?"true":undefined,
    kind,site_id:ctx.site,event_id:event?.id,state:criteria.state,resource_id:criteria.resource_id,
    legacy:kind==="room"&&can(ctx.session,"facility_visit")?"true":undefined,
    starts:start,ends:start!==undefined ? start+86400 : undefined,
  };
  const data=useResource<Page<Application>>("/applications"+query({...criteriaForList,limit:size,offset:page*size}),ctx.revision,10000);
  const type=applicationKinds[kind];
  const [reset,clear] = useState(0);
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    set({state:textField(form,"state"),day:textField(form,"day"),resource_id:textField(form,"resource_id")});turn(0);follow(false);
  }
  return <section className="surface request-list">
    {event&&<button className="link" onClick={clearEvent}>{event.name} · 전체 행사 보기</button>}
    <div className="toolbar">
      <form className="actions wrap" key={reset} onSubmit={submit}>
        <CalendarField label="이용 날짜" name="day" defaultValue={criteria.day}/>
        {kind!=="visitor" && <Picker label={type.object+" 필터"} name="resource_id" defaultValue={criteria.resource_id}
          options={[{value:"",label:kind==="room"?"전체 장소":"전체 물품"},
            ...(options.data??[]).filter(r=>r.kind===kind).map(r=>({value:r.id,label:(ctx.site?"":r.site_name+" · ")+r.name}))]}/>}
        <Picker label="신청 상태" name="state" defaultValue={criteria.state}
          options={[{value:"",label:"전체 상태"},...states.filter(state=>kind!=="visitor"?state!=="waiting":["waiting","approved","completed","canceled","expired"].includes(state)).map(state=>({value:state,label:requestStatus(kind,state)}))]}/>
        <button type="submit" className="btn">조회</button>
        {kind==="visitor"&&<button type="button" className={"btn"+(reminders?" primary":"")} aria-pressed={reminders}
          onClick={()=>{set({state:"",day:"",resource_id:""});turn(0);clear(n=>n+1);follow(!reminders);}}>대기 확정 미확인</button>}
        {(criteria.state || criteria.day || criteria.resource_id) && <button type="button" className="link"
          onClick={()=>{set({state:"",day:"",resource_id:""});heldOnly(false);turn(0);clear(n=>n+1);}}>초기화</button>}
      </form>
      <div className="export-actions request-actions">
        {kind==="item"&&<div className="actions">
          <button type="button" className={"btn"+(unavailable?" primary":"")} aria-pressed={unavailable}
            onClick={()=>{heldOnly(!unavailable);turn(0);}}>점검·분실만</button>
          <button type="button" className="btn" aria-haspopup="dialog" onClick={()=>ledgerOpen(true)}>반납 이력</button>
        </div>}
        <div className="export-actions">
          <ExcelButton ctx={ctx} name={kind==="visitor"?"행사신청자":type.title} path={"/applications"+query({...criteriaForList,excel:"true"})}/>
          {!(kind==="room"&&can(ctx.session,"facility_visit"))&&ctx.session.role!=="auditor" && enabledSites(ctx).length>0 && <button className="btn primary" onClick={add}><Plus/>{kind==="visitor"?"참가자":type.title} 등록</button>}
        </div>
      </div>
    </div>
    {kind==="item"&&ledger&&<ReturnHistory ctx={ctx} close={()=>ledgerOpen(false)} resource={criteria.resource_id}/>}
    {options.error && <Loading error={options.error}/>}
    {!data.data ? <Loading error={data.error}/> : data.data.items.length ?
      <RequestRows key={query(criteriaForList)+"/"+page} ctx={ctx} rows={data.data.items} now={Math.floor((data.updated??0)/1000)}/> :
      <Empty>{unavailable?"현재 조건에 맞는 점검·분실 물품이 없습니다.":reminders?"확정을 알릴 신청이 없습니다.":page || criteria.state || criteria.day || criteria.resource_id?"조건에 맞는 신청이 없습니다.":type.title+" 내역이 없습니다."}</Empty>}
    {data.data && <Pager page={page} size={size} total={data.data.total} set={turn}/>}
  </section>;
}

function LegacyRooms({ctx}:{ctx:Context}){
  const [open,setOpen]=useState(false);
  const records=useResource<Page<Application>>("/applications"+query({kind:"room",legacy:"true",site_id:ctx.site,limit:1}),ctx.revision);
  return records.data?.total?<details className="yc-legacy" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>이전 방식으로 접수한 대관 내역 {records.data.total}건</summary>
    {open&&<RequestList ctx={ctx} kind="room" filter={{}} add={()=>{}} clearEvent={()=>{}}/>}
  </details>:records.error?<p role="alert">{records.error}</p>:null;
}

export function LinkedApplication({ctx,job,action,close}: ManagementProps & {
  job: NonNullable<Filter["application"]>; action?: RequestAction;
}) {
  const {data,error}=useResource<Page<Application>>("/applications"+query({
    site_id:job.site_id,kind:job.kind,ref:job.id,limit:1,
  }),ctx.revision);
  if(!data)return <Modal title="신청 확인" close={close}><Loading shape="detail" error={error}/></Modal>;
  const row=data.items[0];
  if(!row||row.id!==job.id||row.site_id!==job.site_id||row.kind!==job.kind||row.version!==job.version||
     (action&&row.state!==(action==="finish"?"in_use":action==="start"?"approved":"pending"))){
    return <Modal title="신청 내역이 바뀌었습니다" close={close}>
      <p>기한이 지났거나 다른 담당자가 처리했을 수 있습니다. 최신 내역을 확인해 주세요.</p>
    </Modal>;
  }
  if(action&&ctx.session.role!=="auditor")return <ConfirmAction ctx={ctx} row={row} action={action} close={close}/>;
  return <RequestDetails ctx={ctx} row={row} close={close}/>;
}

export function Applications({ctx,filter}: {ctx:Context;filter:Filter}) {
  const tabs = applicationTabs(ctx.session);
  const center = can(ctx.session,"facility_visit");
  const initial = filter.resource_id ? "resources" : filter.event_id ? "events" :
    filter.application?.kind ?? filter.applicationTab ?? filter.kind;
  const [tab,change] = useState<ApplicationTab>(tabs.find(t=>t.id===initial)?.id ?? tabs[0]?.id ?? "visitor");
  const [linked,inspect] = useState(filter.application);
  const [event,focus] = useState<ManagedEvent>();
  const enabled = ctx.session.role!=="auditor" && enabledSites(ctx).length>0;
  const actions = enabled ? applicationActions(ctx.session, tab) : [];
  const [modal,show] = useState<"new"|ApplicationSetup|undefined>(()=>
    enabled && filter.add ? "new" : actions.find(item=>item.id===filter.setup)?.id);
  const close=()=>show(undefined);
  const select=(next:typeof tab)=>{change(next);focus(undefined);};
  return <div className={center?"applications yc-apps":"applications"}>
    <div className="application-nav">
      <div className="apply-kinds" role="group" aria-label="신청 관리 구분">
        {tabs.map(({id,label})=><button key={id} aria-pressed={id===tab} onClick={()=>select(id)}>{label}</button>)}
      </div>
      {actions.length>0&&<div className="actions" role="group" aria-label="신청 설정">
        {actions.map(({id,label})=><button key={id} className="btn" onClick={()=>show(id)}>
          {id==="links"&&<Link2/>}{label}
        </button>)}
      </div>}
    </div>
    {linked && <LinkedApplication ctx={ctx} job={linked} close={()=>inspect(undefined)}/>}
    {ctx.session.role!=="auditor" && !enabled && <p className="notice">활성 사업장을 선택하거나 등록하면 신청을 접수할 수 있습니다.</p>}
    {center&&tab==="room"?<>
      <SpaceBoard key={ctx.site} ctx={ctx}/>
      <LegacyRooms key={"old-"+ctx.site} ctx={ctx}/>
    </>:tab==="facilities"?<FacilityReport key={ctx.site} ctx={ctx}/>:tab==="desk"?<FrontDesk ctx={ctx} key={ctx.site}/>:tab==="events"?<Events ctx={ctx} initialSite={filter.site_id} initialEvent={filter.event_id} select={row=>{change("visitor");focus(row);}}/>:tab==="resources" ? <ResourceList ctx={ctx} initialId={filter.resource_id} initialName={filter.query}/> : <>
      <RequestList ctx={ctx} kind={tab} key={event?.id??tab} filter={filter.kind===tab?filter:{}} event={event} clearEvent={()=>focus(undefined)} add={()=>show("new")}/>
      {modal==="new" && <StaffForm ctx={ctx} kind={tab} close={close} manage={()=>{select(tab==="visitor"?"events":"resources");close();}}/>}
    </>}
    {modal==="rental"&&<RentalSettings ctx={ctx} close={close}/>}
    {modal==="booking"&&(center ? <CenterIntervalSettings ctx={ctx} close={close}/> : <BookingSettings ctx={ctx} close={close}/>)}
    {modal==="links" && <PortalManager ctx={ctx} close={close}/>}
    {modal==="form" && (tab==="room"||tab==="item") && <FormEditor ctx={ctx} kind={tab} close={close}/>}
  </div>;
}
