import { ExcelButton } from "./ExcelButton";
import { useState } from "react";
import { Plus } from "lucide-react";
import { errorText, koreanTime, localDate, query, request, textField, useResource } from "@/lib/api";
import { can } from "@/lib/features";
import { requestTimes } from "@/lib/applications";
import { formPayload, type FormDefinition, type ManagedEvent } from "@/lib/forms";
import type { Context } from "@/lib/types";
import { CalendarField } from "./CalendarField";
import { CatalogPhoto, PhotoChoice } from "./CatalogPhoto";
import { Empty, Loading, Modal, Pill } from "./Shared";
import { SiteChoice, enabledSites, type ManagementProps } from "./ApplicationSettings";
import { QuestionEditor } from "./QuestionEditor";

type Distribution={key:string;label:string;choices:Record<string,number>};
function Results({ctx,event,close}:{ctx:Context;event:ManagedEvent;close:()=>void}) {
  const [counts,set]=useState<Distribution[]>();
  const [busy,pending]=useState(false);
  const [error,fail]=useState("");
  return <Modal title="참가자 응답 집계" close={close}>
    {event.group_total>0&&<p>인원만 접수한 {event.group_total}명은 참석 수에 포함되며 개별 응답 집계에는 포함되지 않습니다.</p>}
    <p><strong>{event.name}</strong> · 신청 {event.registered}명 / 참석 {event.attended}명</p>
    <p>신청 취소와 보관 기간이 지난 응답을 제외합니다. 조회 이력이 감사 기록에 남습니다.</p>
    {!!counts?.length&&<ExcelButton ctx={ctx} group="responses" rows={[event]} site={event.site_id} name="참가자 응답 집계"/>}
    {counts?counts.length?counts.map((group,i)=><section key={group.key+i}>
      <h3>{group.label}</h3>
      <dl className="event-counts">{Object.entries(group.choices).map(([label,count])=>
        <div key={label}><dt>{label}</dt><dd>{count}명</dd></div>)}</dl>
    </section>):<Empty>집계할 선택 목록이나 확인란이 없습니다.</Empty>:
    <button type="button" className="btn primary" disabled={busy} onClick={async()=>{
      pending(true);fail("");
      try{set(await request<Distribution[]>("/events/"+event.site_id+"/"+event.id+"/results","POST",{},ctx.session.csrf));}
      catch(err){fail(errorText(err));}finally{pending(false);}
    }}>항목별 인원 확인</button>}
    {error&&<p className="notice error" role="alert">{error}</p>}
  </Modal>;
}

export function EventEditor({ctx,close,site,initial}:ManagementProps&{site:string;initial?:ManagedEvent}) {
  const [form,edit]=useState<FormDefinition>(initial??{revision:0,fields:[]});
  const [now]=useState(()=>Math.floor(Date.now()/60000)*60);
  const locked=!!(initial?.registered||initial?.waiting);
  const name=ctx.sites.find(s=>s.id===site)?.name;
  return <Modal title={initial?"행사 수정":"행사 등록"} save={initial?"변경 사항 저장":"행사 등록"} close={close} onSave={async data=>{
    const starts=locked&&initial?initial.starts:koreanTime(textField(data,"starts"));
    const ends=locked&&initial?initial.ends:koreanTime(textField(data,"ends"));
    if(!(ends>starts)||ends-starts>30*86400)throw Error("행사 종료 시각은 시작 이후 30일 이내로 선택하세요.");
    await request(initial?"/events/"+initial.id:"/events",initial?"PUT":"POST",{
      site_id:site,name:textField(data,"name"),location:textField(data,"location"),starts,ends,
      units:Number(data.get("units")),enabled:data.has("enabled"),photo:textField(data,"photo")||null,
      ...(can(ctx.session,"frontdesk")?{wait_limit:Number(data.get("wait_limit")),group_checkin:data.has("group_checkin")} : {}),
      ...formPayload(form),
    },ctx.session.csrf);
    close();ctx.refresh(initial?"행사 설정을 저장했습니다.":"행사를 등록했습니다.");
  }}>
    <p>{name}{locked?" · 신청자가 있어 이름, 장소, 일정은 변경할 수 없습니다.":""}</p>
    <label>행사 이름<input name="name" required readOnly={locked} maxLength={80} defaultValue={initial?.name}/></label>
    <label>행사 장소<input name="location" required readOnly={locked} maxLength={80} defaultValue={initial?.location}/></label>
    {locked&&initial?<p>{requestTimes(initial)}</p>:<>
      <label>시작 일시 (한국 시간)<CalendarField name="starts" label="시작 일시" timed required defaultValue={localDate(initial?.starts??now)}/></label>
      <label>종료 일시 (한국 시간)<CalendarField name="ends" label="종료 일시" timed required defaultValue={localDate(initial?.ends??now+7200)}/></label>
    </>}
    <label>참가 정원 (명)<input type="number" min={Math.max(1,initial?.registered??0)} max={100000} defaultValue={initial?.units??24} name="units" required/></label>
    <PhotoChoice value={initial?.photo}/>
    <label className="check"><input type="checkbox" name="enabled" defaultChecked={initial?.enabled??true}/>참가 신청 받기</label>
    {can(ctx.session,"frontdesk")?<fieldset className="desk-options">
      <legend>정원 마감과 현장 접수</legend>
      <label>최대 대기 인원 (명)<input type="number" min={0} max={10000} name="wait_limit" required defaultValue={initial?.wait_limit??0}/></label>
      <p>자리가 나면 접수 순서대로 확정합니다. 0명으로 바꾸면 추가 대기 신청을 닫고 기존 순서는 유지합니다. 자동 알림은 발송하지 않습니다.</p>
      <label className="check"><input type="checkbox" name="group_checkin" defaultChecked={initial?.group_checkin}/>키오스크에서 참석 인원만 등록 허용</label>
      <p>행사 중에만 이름과 연락처 없이 인원을 기록합니다. 정원과 참석 실적에 포함되며 대기자가 있을 때는 사용할 수 없습니다. 여러 명을 한 번에 받으려면 현장 입퇴장 설정에서 단체 입장을 켜세요.</p>
    </fieldset>:<p>접수와 동시에 신청이 확정됩니다.</p>}
    {can(ctx.session,"forms")&&<QuestionEditor kind="visitor" form={form} edit={edit}/>}
  </Modal>;
}

export function Events({ctx,select,initialSite,initialEvent}:{
  ctx:Context;select:(event:ManagedEvent)=>void;initialSite?:string;initialEvent?:string;
}) {
  const sites=enabledSites(ctx);
  const [site,choose]=useState(sites.find(s=>s.id===initialSite)?.id??sites[0]?.id??"");
  const [focus,setFocus]=useState(initialEvent);
  const [editing,edit]=useState<ManagedEvent|"new">();
  const [results,show]=useState<ManagedEvent>();
  const events=useResource<ManagedEvent[]>(site?"/events"+query({site_id:site}):null,ctx.revision,15000);
  const writer=ctx.session.role!=="auditor";
  const rows=focus?events.data?.filter(e=>e.id===focus):events.data;
  if(!sites.length)return <Empty>행사를 열 사업장을 먼저 활성화하세요.</Empty>;
  return <section className="surface event-list">
    <div className="toolbar"><SiteChoice value={site} sites={sites} choose={s=>{setFocus(undefined);choose(s);}}/>
      <ExcelButton ctx={ctx} group="events" rows={rows} site={site} name="행사 현황"/>
      {focus&&<button className="link" onClick={()=>setFocus(undefined)}>전체 행사 보기</button>}
      {writer&&<button className="btn primary" onClick={()=>edit("new")}><Plus/>행사 등록</button>}</div>
    {!rows?<Loading error={events.error}/>:!rows.length?<Empty>등록한 행사가 없습니다.</Empty>:
      <div className="table-scroll" role="region" aria-label="행사 목록" tabIndex={0}><table className="record-list">
        <thead><tr><th>행사</th><th>일정과 장소</th><th>신청 / 정원</th><th>참석</th><th>접수</th><th>관리</th></tr></thead>
        <tbody>{rows.map(event=>{
          const ended=event.ends*1000<=(events.updated??0);
          return <tr key={event.id}>
            <td data-label="행사"><div className="event-identity"><CatalogPhoto photo={event.photo} small/><strong>{event.name}</strong></div></td>
            <td data-label="일정과 장소">{requestTimes(event)}<small>{event.location}</small></td>
            <td data-label="신청 / 정원">{event.registered} / {event.units}명{event.waiting>0&&<small>대기 {event.waiting}명</small>}</td>
            <td data-label="참석">{event.attended}명{event.group_total>0&&<small>인원 접수 {event.group_total}명 포함</small>}</td>
            <td data-label="접수"><Pill tone={event.enabled&&!ended&&event.registered<event.units?"good":""}>
              {ended?"종료":!event.enabled?"중지":event.registered<event.units?"접수 중":event.wait_limit>event.waiting?"대기 접수":"마감"}</Pill></td>
            <td data-label="관리"><div className="actions">
              <button className="link" onClick={()=>select(event)}>참가자</button>
              {writer&&can(ctx.session,"forms")&&<button className="link" onClick={()=>show(event)}>응답 집계</button>}
              {writer&&<button className="link" onClick={()=>edit(event)}>수정</button>}
            </div></td>
          </tr>;
        })}</tbody>
      </table></div>}
    {editing&&<EventEditor ctx={ctx} site={site} close={()=>edit(undefined)} initial={editing==="new"?undefined:editing}/>}
    {results&&<Results ctx={ctx} event={results} close={()=>show(undefined)}/>}
  </section>;
}
