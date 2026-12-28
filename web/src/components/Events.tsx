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
    <div className="export-row">
      <p><strong className="block">{event.name}</strong>신청 {event.registered}명 / 참석 {event.attended}명</p>
      {!!counts?.length&&<ExcelButton ctx={ctx} group="responses" rows={[event]} site={event.site_id} name="참가자 응답 집계"/>}
    </div>
    <p>신청 취소와 보관 기간이 지난 응답을 제외합니다. 조회 이력이 감사 기록에 남습니다.</p>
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

const week=7*86400;
function RepeatWeeks({from}:{from:string}){
  const start=koreanTime(from);
  const [until,select]=useState(()=>localDate(start+3*week).slice(0,10));
  const [excluded,toggle]=useState<string[]>([]);
  const days=until?Math.floor((koreanTime(until+"T00:00")-koreanTime(from.slice(0,10)+"T00:00"))/86400):-1;
  const weeks=days<0||days>=364?[]:Array.from({length:Math.floor(days/7)+1},(_,i)=>localDate(start+i*week).slice(0,10));
  return <fieldset className="desk-options repeat-weeks">
    <legend>매주 같은 요일에 등록</legend>
    <label>반복 종료일<CalendarField label="반복 종료일" name="until" value={until} required
      onChange={next=>{select(next);toggle([]);}}/></label>
    {weeks.length?<>
      <p>총 {weeks.length-excluded.length}회 · 쉬는 날을 선택하면 등록에서 제외합니다.</p>
      <div className="week-options">{weeks.map(day=><label key={day} className="check">
        <input name="exclude" type="checkbox" value={day} checked={excluded.includes(day)}
          onChange={e=>toggle(e.target.checked?[...excluded,day]:excluded.filter(d=>d!==day))}/>
        {Number(day.slice(5,7))}월 {Number(day.slice(8))}일 제외
      </label>)}</div>
    </>:<p role="alert">첫 회차부터 최대 52주까지 선택하세요.</p>}
  </fieldset>;
}

export function EventEditor({ctx,close,site,initial,copy}:ManagementProps&{site:string;initial?:ManagedEvent;copy?:ManagedEvent}) {
  const preset=initial??copy;
  const [form,edit]=useState<FormDefinition>(preset?{...preset,revision:initial?.revision??0}:{revision:0,fields:[]});
  const [repeat,weekly]=useState(false);
  const [now]=useState(()=>Math.floor(Date.now()/60000)*60);
  const shift=copy?week*Math.max(1,Math.ceil((now-copy.starts)/week)):0;
  const [first,changeFirst]=useState(()=>localDate(preset?preset.starts+shift:now));
  const [last,changeLast]=useState(()=>localDate(preset?preset.ends+shift:now+7200));
  function moveStart(next:string){
    if(next&&first&&last&&next.slice(0,10)!==first.slice(0,10)){
      const duration=koreanTime(last)-koreanTime(first);
      if(duration>0)changeLast(localDate(koreanTime(next)+duration));
    }
    changeFirst(next);
  }
  const locked=!!(initial?.registered||initial?.waiting);
  const name=ctx.sites.find(s=>s.id===site)?.name;
  return <Modal title={initial?"행사 수정":copy?"행사 복제":"행사 등록"} save={initial?"변경 사항 저장":repeat?"회차별 등록":"행사 등록"} close={close} onSave={async data=>{
    const starts=locked&&initial?initial.starts:koreanTime(textField(data,"starts"));
    const ends=locked&&initial?initial.ends:koreanTime(textField(data,"ends"));
    if(!(ends>starts)||ends-starts>30*86400)throw Error("행사 종료 시각은 시작 이후 30일 이내로 선택하세요.");
    const event={
      site_id:site,name:textField(data,"name"),location:textField(data,"location"),starts,ends,
      units:Number(data.get("units")),enabled:data.has("enabled"),photo:textField(data,"photo")||null,
      ...(can(ctx.session,"frontdesk")?{wait_limit:Number(data.get("wait_limit")),group_checkin:data.has("group_checkin")} : {}),
      ...formPayload(form),
    };
    if(repeat&&!initial){
      const until=textField(data,"until");
      const exclude=data.getAll("exclude").map(String);
      if(!until||until<first.slice(0,10)||koreanTime(until+"T00:00")-koreanTime(first.slice(0,10)+"T00:00")>=52*week)throw Error("첫 회차부터 52주 안에 종료일을 지정해 주세요.");
      const result=await request<{items:unknown[]}>("/events/weekly","POST",{event,until,exclude},ctx.session.csrf);
      close();ctx.refresh("행사 "+result.items.length+"회를 등록했습니다.");
      return;
    }
    await request(initial?"/events/"+initial.id:"/events",initial?"PUT":"POST",event,ctx.session.csrf);
    close();ctx.refresh(initial?"행사 설정을 저장했습니다.":"행사를 등록했습니다.");
  }}>
    <p>{name}{locked?" · 신청자가 있어 이름, 장소, 일정은 변경할 수 없습니다.":""}</p>
    {copy&&<p>행사 설정과 신청 양식을 복사했습니다. 날짜를 확인해 주세요. 신청자와 출석 내역은 복사되지 않습니다.</p>}
    <label>행사 이름<input name="name" required readOnly={locked} maxLength={80} defaultValue={preset?.name}/></label>
    <label>행사 장소<input name="location" required readOnly={locked} maxLength={80} defaultValue={preset?.location}/></label>
    {locked&&initial?<p>{requestTimes(initial)}</p>:<>
      <label>시작 일시 (한국 시간)<CalendarField name="starts" label="시작 일시" timed required value={first} onChange={moveStart}/></label>
      <label>종료 일시 (한국 시간)<CalendarField name="ends" label="종료 일시" timed required value={last} onChange={changeLast}/></label>
    </>}
    {!initial&&<>
      <label className="check"><input type="checkbox" checked={repeat} onChange={e=>weekly(e.target.checked)}/>매주 반복 등록</label>
      {repeat&&first&&<RepeatWeeks from={first} key={first}/>}
    </>}
    <label>참가 정원 (명)<input type="number" min={Math.max(1,initial?.registered??0)} max={100000} defaultValue={preset?.units??24} name="units" required/></label>
    <PhotoChoice value={preset?.photo}/>
    <label className="check"><input type="checkbox" name="enabled" defaultChecked={preset?.enabled??true}/>참가 신청 받기</label>
    {can(ctx.session,"frontdesk")?<fieldset className="desk-options">
      <legend>정원 마감과 현장 접수</legend>
      <label>최대 대기 인원 (명)<input type="number" min={0} max={10000} name="wait_limit" required defaultValue={preset?.wait_limit??0}/></label>
      <p>자리가 나면 접수 순서대로 확정합니다. 0명으로 바꾸면 추가 대기 신청을 닫고 기존 순서는 유지합니다. 확정한 회원에게 회원 웹 알림을 표시합니다. 비회원과 미확인 건은 행사 신청에서 확인하세요.</p>
      <label className="check"><input type="checkbox" name="group_checkin" defaultChecked={preset?.group_checkin}/>키오스크에서 참석 인원만 등록 허용</label>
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
  const [copy,duplicate]=useState<ManagedEvent>();
  const events=useResource<ManagedEvent[]>(site?"/events"+query({site_id:site}):null,ctx.revision,15000);
  const writer=ctx.session.role!=="auditor";
  const rows=focus?events.data?.filter(e=>e.id===focus):events.data;
  if(!sites.length)return <Empty>행사를 열 사업장을 먼저 활성화하세요.</Empty>;
  return <section className="surface event-list">
    <div className="toolbar"><SiteChoice value={site} sites={sites} choose={s=>{setFocus(undefined);choose(s);}}/>
      <div className="export-actions">
        {focus&&<button className="link" onClick={()=>setFocus(undefined)}>전체 행사 보기</button>}
        <ExcelButton ctx={ctx} group="events" rows={rows} site={site} name="행사 현황"/>
        {writer&&<button className="btn primary" onClick={()=>edit("new")}><Plus/>행사 등록</button>}
      </div>
    </div>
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
              {writer&&<>
                <button className="link" onClick={()=>edit(event)}>수정</button>
                <button className="link" onClick={()=>duplicate(event)}>복제</button>
              </>}
            </div></td>
          </tr>;
        })}</tbody>
      </table></div>}
    {editing&&<EventEditor ctx={ctx} site={site} close={()=>edit(undefined)} initial={editing==="new"?undefined:editing}/>}
    {copy&&<EventEditor ctx={ctx} site={site} close={()=>duplicate(undefined)} copy={copy}/>}
    {results&&<Results ctx={ctx} event={results} close={()=>show(undefined)}/>}
  </section>;
}
