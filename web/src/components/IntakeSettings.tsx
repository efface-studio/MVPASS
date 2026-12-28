import { useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { query, useResource } from "@/lib/api";
import { can } from "@/lib/features";
import { formLabels, rules, type FormDefinition, type FormKind, type ManagedEvent } from "@/lib/forms";
import type { Context } from "@/lib/types";
import { enabledSites, SiteChoice } from "./ApplicationSettings";
import { EventEditor } from "./Events";
import { FormEditor } from "./QuestionEditor";
import { Empty, Loading } from "./Shared";

function Summary({form,signup}:{form:FormDefinition;signup?:boolean}) {
  const visible=form.fields.filter(f=>f.visible);
  return <span className="intake-summary">
    <span>{signup?"이름 필수":"이름 "+rules[form.name_rule??"required"]+" · 연락처 "+rules[form.phone_rule??"required"]}</span>
    {visible.length>0&&<span>{visible.map(f=>f.label+(f.required?" (필수)":"")).join(", ")}</span>}
  </span>;
}

function SiteForm({ctx,kind}:{ctx:Context;kind:FormKind}) {
  const [open,show]=useState(false);
  const form=useResource<FormDefinition>("/forms/"+ctx.site+"/"+kind,ctx.revision);
  return <>
    <button className="intake-row" disabled={!form.data} onClick={()=>show(true)}>
      <strong>{formLabels[kind]}</strong>
      {form.data?<Summary form={form.data} signup={kind==="signup"}/>:<Loading shape="line" error={form.error}/>}
      <span className="intake-edit">설정<ChevronRight size={16}/></span>
    </button>
    {open&&<FormEditor ctx={ctx} kind={kind} close={()=>show(false)}/>}
  </>;
}

function EventForms({ctx,site}:{ctx:Context;site:string}) {
  const [editing,edit]=useState<ManagedEvent|"new">();
  const events=useResource<ManagedEvent[]>("/events"+query({site_id:site}),ctx.revision);
  return <section className="surface">
    <header className="questions-header"><h2>행사 신청</h2>
      <button className="btn" onClick={()=>edit("new")}><Plus/>행사 등록</button>
    </header>
    <p>행사마다 다른 참가자 정보를 받을 수 있습니다.</p>
    {!events.data?<Loading error={events.error}/>:!events.data.length?<Empty>행사를 등록하면 이곳에서 신청 항목을 설정할 수 있습니다.</Empty>:
      events.data.map(event=>
        <button key={event.id} className="intake-row" onClick={()=>edit(event)}>
          <strong>{event.name}<small>{event.location}</small></strong>
          <Summary form={event}/>
          <span className="intake-edit">설정<ChevronRight size={16}/></span>
        </button>)}
    {editing&&<EventEditor ctx={ctx} site={site} close={()=>edit(undefined)} initial={editing==="new"?undefined:editing}/>}
  </section>;
}

export function IntakeSettings({ctx}:{ctx:Context}) {
  const sites=enabledSites(ctx);
  const [active,choose]=useState("");
  const site=sites.find(s=>s.id===active)?.id??sites[0]?.id;
  const kinds=(["signup","room","item"] as const).filter(k=>can(ctx.session,k==="signup"?"people":k));
  if(!site)return <section className="surface"><Empty>활성 사업장을 등록하면 수집 항목을 설정할 수 있습니다.</Empty></section>;
  return <div className="intake-settings">
    <div className="toolbar">
      <p>사업장별로 받을 정보와 필수 여부를 정하세요. 변경한 내용은 새로 작성하는 양식부터 적용됩니다.</p>
      {sites.length>1&&<SiteChoice sites={sites} value={site} choose={choose}/>}
    </div>
    {kinds.length>0&&<section className="surface" key={site}>
      <h2>{sites.find(s=>s.id===site)?.name} · 기본 양식</h2>
      {kinds.map(kind=><SiteForm ctx={{...ctx,site}} kind={kind} key={kind}/>)}
    </section>}
    {can(ctx.session,"visitor")&&<EventForms ctx={ctx} site={site} key={"events-"+site}/>}
  </div>;
}
