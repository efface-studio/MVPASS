"use client";

import { useRef, useState, type FormEvent } from "react";
import { Link2, Plus } from "lucide-react";
import { errorText, koreanTime, localDate, query, request, segment, textField, useResource } from "@/lib/api";
import {
  applicationKinds, kindOrder, newReceipt, readSubmission, requestStatus, requestTimes,
  type Applicant, type Application, type Kind, type ManagedAsset, type RequestAction, type RequestState,
} from "@/lib/applications";
import type { Context, Filter, Page } from "@/lib/types";
import { CalendarField } from "./CalendarField";
import { ApplicationFields } from "./ApplicationFields";
import { enabledSites, PortalManager, ResourceList, SiteChoice, type ManagementProps } from "./ApplicationSettings";
import { Picker } from "./Picker";
import { Empty, Loading, Modal, Pager, Pill } from "./Shared";

const size = 25;
const states: RequestState[] = ["pending","approved","in_use","completed","declined","canceled","expired"];
const tone = {pending:"warn", approved:"info", in_use:"good", completed:"", expired:"", canceled:"", declined:"bad"};
const endpoint = (row: Application) => "/applications/"+segment(row.site_id)+"/"+segment(row.id);

function StaffForm({ctx,kind,close,manage}:ManagementProps & {kind:Kind;manage:()=>void}) {
  const sites=enabledSites(ctx);
  const [site,choose]=useState(sites[0]?.id??"");
  const assets=useResource<ManagedAsset[]>(kind==="visitor"?null:"/resources"+query({site_id:site}),ctx.revision);
  const available = (assets.data??[]).filter(a=>a.enabled && a.kind===kind);
  const ready = kind==="visitor" || available.length>0;
  const nonce=useRef("");
  const type=applicationKinds[kind];
  return <Modal title={type.title+" 신청 등록"} close={close} save="신청 접수" onSave={!ready ? undefined : async data=>{
    nonce.current ||= newReceipt();
    await request("/applications","POST",{...readSubmission(data,kind,nonce.current),site_id:site},ctx.session.csrf);
    close();ctx.refresh("신청을 접수했습니다. 일정을 확인하고 승인해 주세요.");
  }}>
    <SiteChoice sites={sites} value={site} choose={choose}/>
    {ready ? <ApplicationFields key={site} kind={kind} assets={available} staff organization={ctx.session.organization}/> :
      !assets.data ? <Loading error={assets.error}/> : <>
        <p>이 사업장에 등록된 {type.object} 항목이 없습니다. 장소와 물품을 등록하고 신청을 받아 주세요.</p>
        <button type="button" className="btn" onClick={manage}>장소·물품 관리</button>
      </>}
  </Modal>;
}

function ApplicationDetails({row}: {row:Application}) {
  const type=applicationKinds[row.kind];
  return <>
    <dl className="application-details">
      <div><dt>사업장</dt><dd>{row.site_name}</dd></div>
      {row.name && <div><dt>신청자</dt><dd>{row.name}{row.affiliation && " · "+row.affiliation}</dd></div>}
      {row.resource_name && <div><dt>{type.object}</dt><dd>{row.resource_name} · {row.quantity}{type.unit}</dd></div>}
      <div><dt>이용 일시</dt><dd>{requestTimes(row)}</dd></div>
      <div><dt>접수 일시</dt><dd>{localDate(row.submitted_at).replace("T"," ")} · {row.source==="public"?"온라인":"관리자"}</dd></div>
      {row.started_at && <div><dt>{type.start}</dt><dd>{localDate(row.started_at).replace("T"," ")}</dd></div>}
      {row.finished_at && <div><dt>{type.finish}</dt><dd>{localDate(row.finished_at).replace("T"," ")}</dd></div>}
    </dl>
  </>;
}

function RequestDetails({ctx,row,close}: ManagementProps & {row:Application}) {
  const [contact,set] = useState<Applicant>();
  const [error,fail] = useState("");
  const [loading,busy] = useState(false);
  const type=applicationKinds[row.kind];
  return <Modal title={type.title+" · "+requestStatus(row.kind,row.state)} close={close}>
    <ApplicationDetails row={row}/>
    {contact ? <dl className="application-details request-private">
      <div><dt>연락처</dt><dd>{contact.phone}</dd></div>
      {contact.host && <div><dt>방문 대상</dt><dd>{contact.host}</dd></div>}
      {contact.purpose && <div><dt>{row.kind==="visitor"?"방문":"이용"} 목적</dt><dd>{contact.purpose}</dd></div>}
    </dl> : row.name && ctx.session.role!=="auditor" && <>
      <p>업무에 필요한 경우에만 조회하세요. 조회 이력은 감사 기록에 남습니다.</p>
      <button className="btn" type="button" disabled={loading} onClick={async()=>{
        busy(true);fail("");
        try { set(await request<Applicant>(endpoint(row)+"/contact","POST",{},ctx.session.csrf)); }
        catch(err) { fail(errorText(err)); }
        finally { busy(false); }
      }}>{loading?"확인 중":"연락처·상세 정보 확인"}</button>
      {error && <p role="alert" className="notice error">{error}</p>}
    </>}
  </Modal>;
}

interface Action { row:Application; action:RequestAction }
function ConfirmAction({ctx,row,action,close}:ManagementProps & Action) {
  const type=applicationKinds[row.kind];
  const title={approve:"신청 승인",decline:"신청 반려",cancel:"신청 취소",start:type.start,finish:type.finish}[action];
  const danger=action==="decline" || action==="cancel";
  return <Modal title={title} close={close} save={title} danger={danger} onSave={async()=>{
    await request(endpoint(row)+"/action","POST",{action},ctx.session.csrf);
    close();ctx.refresh(title+" 처리를 마쳤습니다.");
  }}>
    <ApplicationDetails row={row}/>
    {danger && <p className="negative">이 작업은 되돌릴 수 없습니다. 신청자 정보가 즉시 삭제됩니다.</p>}
    {action==="approve" && row.kind!=="visitor" && <p>승인할 때 다른 신청과 시간이 겹치는지, 이용 가능한 수량이 충분한지 다시 확인합니다.</p>}
    {action==="finish" && row.kind==="item" && <p>대여한 물품 {row.quantity}개를 모두 돌려받았는지 확인해 주세요.</p>}
  </Modal>;
}

function RequestRows({ctx,rows,now}: {ctx:Context; rows:Application[]; now:number}) {
  const [view,open] = useState<Application>();
  const [change,act] = useState<Action>();
  const canEdit=ctx.session.role!=="auditor";
  return <>
    <div className="table-scroll" role="region" aria-label="신청 내역 표" tabIndex={0}>
      <table><thead><tr>
        <th>이용 일시</th><th>신청자</th><th>신청 내역</th><th>사업장</th><th>상태</th><th>{canEdit?"처리":"확인"}</th>
      </tr></thead>
      <tbody>{rows.map(row=>{
        const type=applicationKinds[row.kind];
        const time=requestTimes(row).split(" – ");
        const late=row.state==="in_use" && row.ends<=now;
        return <tr key={row.id}>
          <td><strong>{time[0]}</strong><small>{time[1]}까지</small></td>
          <td>{row.name ? <><strong>{row.name}</strong><small>{row.affiliation}</small></> : ctx.session.role==="auditor"?"비공개":"정보 삭제"}</td>
          <td>{row.resource_name??type.title}{row.kind!=="visitor" && <small>{row.quantity}{type.unit}</small>}</td>
          <td>{row.site_name}<small>{row.source==="public"?"온라인 신청":"관리자 접수"}</small></td>
          <td><Pill tone={late?"bad":tone[row.state]}>{requestStatus(row.kind,row.state)}</Pill>
            {late && <small className="negative">{row.kind==="item"?"반납 지연":"시간 초과"}</small>}</td>
          <td><div className="actions">
            {canEdit && row.state==="pending" && <>
              <button className="link" onClick={()=>act({row,action:"approve"})}>승인</button>
              <button className="link negative" onClick={()=>act({row,action:"decline"})}>반려</button>
            </>}
            {canEdit && row.state==="approved" && <>
              <button className="link" disabled={now<row.starts} title={now<row.starts?"이용 시작 시각부터 처리할 수 있습니다":undefined}
                onClick={()=>act({row,action:"start"})}>{type.start}</button>
              <button className="link negative" onClick={()=>act({row,action:"cancel"})}>취소</button>
            </>}
            {canEdit && row.state==="in_use" && <button className="link" onClick={()=>act({row,action:"finish"})}>{type.finish}</button>}
            <button className="link request-more" onClick={()=>open(row)}>상세</button>
          </div></td>
        </tr>;
      })}</tbody></table>
    </div>
    {view && <RequestDetails ctx={ctx} row={view} close={()=>open(undefined)}/>}
    {change && <ConfirmAction ctx={ctx} {...change} close={()=>act(undefined)}/>}
  </>;
}

function RequestList({ctx,kind,filter,add}: {ctx:Context; kind:Kind; filter:Filter; add:()=>void}) {
  const [criteria,set] = useState({state:filter.requestState??"",day:"",resource_id:""});
  const [page,turn] = useState(0);
  const start=criteria.day?koreanTime(criteria.day+"T00:00"):undefined;
  const options=useResource<ManagedAsset[]>(kind==="visitor"?null:"/resources"+query({site_id:ctx.site}),ctx.revision);
  const data=useResource<Page<Application>>("/applications"+query({
    kind,site_id:ctx.site,state:criteria.state,resource_id:criteria.resource_id,
    starts:start,ends:start!==undefined ? start+86400 : undefined,limit:size,offset:page*size,
  }),ctx.revision,10000);
  const type=applicationKinds[kind];
  const [reset,clear] = useState(0);
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    set({state:textField(form,"state"),day:textField(form,"day"),resource_id:textField(form,"resource_id")});turn(0);
  }
  return <section className="surface request-list">
    <div className="toolbar">
      <form className="actions wrap" key={reset} onSubmit={submit}>
        <CalendarField label="이용 날짜" name="day" defaultValue={criteria.day}/>
        {kind!=="visitor" && <Picker label={type.object+" 필터"} name="resource_id" defaultValue={criteria.resource_id}
          options={[{value:"",label:kind==="room"?"전체 장소":"전체 물품"},
            ...(options.data??[]).filter(r=>r.kind===kind).map(r=>({value:r.id,label:(ctx.site?"":r.site_name+" · ")+r.name}))]}/>}
        <Picker label="신청 상태" name="state" defaultValue={criteria.state}
          options={[{value:"",label:"전체 상태"},...states.map(state=>({value:state,label:requestStatus(kind,state)}))]}/>
        <button type="submit" className="btn">조회</button>
        {(criteria.state || criteria.day || criteria.resource_id) && <button type="button" className="link"
          onClick={()=>{set({state:"",day:"",resource_id:""});turn(0);clear(n=>n+1);}}>초기화</button>}
      </form>
      {ctx.session.role!=="auditor" && enabledSites(ctx).length>0 && <button className="btn primary" onClick={add}><Plus/>{type.title} 등록</button>}
    </div>
    {options.error && <Loading error={options.error}/>}
    {!data.data ? <Loading error={data.error}/> : data.data.items.length ?
      <RequestRows ctx={ctx} rows={data.data.items} now={Math.floor((data.updated??0)/1000)}/> :
      <Empty>{page || criteria.state || criteria.day || criteria.resource_id?"조건에 맞는 신청이 없습니다.":type.title+" 신청 내역이 없습니다."}</Empty>}
    {data.data && <Pager page={page} size={size} total={data.data.total} set={turn}/>}
  </section>;
}

export function Applications({ctx,filter}: {ctx:Context;filter:Filter}) {
  const [tab,select] = useState<Kind|"resources">(filter.kind??"room");
  const enabled=ctx.session.role!=="auditor" && enabledSites(ctx).length>0;
  const [modal,show] = useState<"links"|"new"|undefined>(enabled && filter.add?"new":undefined);
  const close=()=>show(undefined);
  return <div className="applications">
    <div className="application-nav">
      <div className="apply-kinds" role="group" aria-label="신청 관리 구분">
        {kindOrder.map(k=><button key={k} aria-pressed={k===tab} onClick={()=>select(k)}>
          {k==="visitor"?"외부 방문객":applicationKinds[k].title}</button>)}
        <button aria-pressed={tab==="resources"} onClick={()=>select("resources")}>장소·물품 관리</button>
      </div>
      {enabled && <button className="btn" onClick={()=>show("links")}><Link2/>신청 링크</button>}
    </div>
    {ctx.session.role!=="auditor" && !enabled && <p className="notice">활성 사업장을 선택하거나 등록하면 신청을 접수할 수 있습니다.</p>}
    {tab==="resources" ? <ResourceList ctx={ctx}/> : <>
      <RequestList ctx={ctx} kind={tab} key={tab} filter={filter.kind===tab?filter:{}} add={()=>show("new")}/>
      {modal==="new" && <StaffForm ctx={ctx} kind={tab} close={close} manage={()=>{select("resources");close();}}/>}
    </>}
    {modal==="links" && <PortalManager ctx={ctx} close={close}/>}
  </div>;
}
