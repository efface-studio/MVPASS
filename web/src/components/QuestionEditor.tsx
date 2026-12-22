import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { cleanQuestions, formLabels, inputKinds, type Answer, type FormDefinition, type FormKind, type Question } from "@/lib/forms";
import { errorText, request, useResource } from "@/lib/api";
import type { Context, Person } from "@/lib/types";
import { enabledSites, SiteChoice, type ManagementProps } from "./ApplicationSettings";
import { AnswerRows } from "./QuestionFields";
import { Loading, Modal } from "./Shared";

const templates=[
  {label:"거주지",options:[]},
  {label:"연령",options:["7세 이하","초등","중등","고등","20~24","25세 이상"]},
  {label:"성별",options:["남","여"]},
];

export function QuestionEditor({fields,set}:{fields:Question[];set:(value:Question[])=>void}) {
  function add(label="",options:string[]=[]) {
    const key="f_"+crypto.randomUUID().replaceAll("-","");
    set([...fields,{key,label,kind:options.length?"select":"text",options,visible:true,required:false}]);
  }
  function move(index:number,by:number) {
    const copy=[...fields];
    const target=copy.splice(index,1)[0];
    if(target)copy.splice(index+by,0,target);
    set(copy);
  }
  return <div className="questions">
    <h3>추가 수집 항목 <span>{fields.length} / 12</span></h3>
    <p>필요한 정보만 추가하세요. 숨긴 항목은 새 신청서에 나오지 않으며 기존 응답은 그대로 유지됩니다.</p>
    {fields.map((field,i)=>{
      const update=(values:Partial<Question>)=>set(fields.map(q=>q.key===field.key?{...q,...values}:q));
      return <fieldset key={field.key}>
        <legend>{i+1}번 항목</legend>
        <div className="q-inputs">
          <label>항목 이름<input value={field.label} maxLength={80} required onChange={e=>update({label:e.target.value})}/></label>
          <label>응답 형식<select value={field.kind} onChange={e=>{
            const kind=Object.keys(inputKinds).find(v=>v===e.target.value);
            if(kind && kind in inputKinds)update({kind:kind as Question["kind"]});
          }}>{Object.entries(inputKinds).map(([key,text])=><option key={key} value={key}>{text}</option>)}</select></label>
        </div>
        {field.kind==="select"&&<label>선택지 (한 줄에 하나씩)<textarea required rows={3} value={field.options.join("\n")} maxLength={528}
          placeholder={"예시\n오전\n오후"} onChange={e=>update({options:e.target.value.split("\n")})}/></label>}
        <div className="actions wrap">
          <label className="check"><input type="checkbox" checked={field.visible} onChange={e=>update({visible:e.target.checked})}/>표시</label>
          <label className="check"><input type="checkbox" checked={field.required} disabled={!field.visible} onChange={e=>update({required:e.target.checked})}/>필수</label>
          <button type="button" className="icon" disabled={!i} aria-label={i+1+"번 항목 위로"} onClick={()=>move(i,-1)}><ArrowUp/></button>
          <button type="button" className="icon" disabled={i===fields.length-1} aria-label={i+1+"번 항목 아래로"} onClick={()=>move(i,1)}><ArrowDown/></button>
          <button type="button" className="icon negative" aria-label={i+1+"번 항목 삭제"} onClick={()=>set(fields.filter(q=>q.key!==field.key))}><Trash2/></button>
        </div>
      </fieldset>;
    })}
    <div className="actions wrap">
      <button className="btn" type="button" disabled={fields.length>=12} onClick={()=>add()}><Plus/>항목 추가</button>
      {templates.map(t=><button className="link" key={t.label} type="button"
        disabled={fields.length>=12||fields.some(f=>f.label===t.label)} onClick={()=>add(t.label,t.options)}><Plus/>{t.label}</button>)}
    </div>
  </div>;
}

export function FormEditor({ctx,kind,close}:ManagementProps & {kind:FormKind}) {
  const sites=enabledSites(ctx);
  const [site,choose]=useState(sites[0]?.id??"");
  const path="/forms/"+site+"/"+kind;
  const form=useResource<FormDefinition>(site?path:null,ctx.revision);
  const [draft,edit]=useState<Question[]>();
  const [revision,lock]=useState<number>();
  const title=formLabels[kind]+" 항목 설정";
  return <Modal title={title} close={close} onSave={!form.data?undefined:async()=>{
    if(!form.data)return;
    await request(path,"PUT",{revision:revision??form.data.revision,fields:cleanQuestions(draft??form.data.fields)},ctx.session.csrf);
    close();ctx.refresh(formLabels[kind]+" 항목을 저장했습니다.");
  }}>
    <SiteChoice sites={sites} value={site} choose={value=>{if(value!==site){choose(value);edit(undefined);lock(undefined);}}}/>
    <p>{kind==="signup"?"계정과 이름 등 가입에 필요한 기본 정보":"이름, 연락처와 이용 일정"} 외에 받을 항목을 정하세요.</p>
    {!form.data?<Loading error={form.error}/>:<QuestionEditor fields={draft??form.data.fields} set={value=>{edit(value);lock(revision??form.data?.revision);}}/>}
  </Modal>;
}

export function SignupAnswers({ctx,person,close}:{ctx:Context;person:Person;close:()=>void}) {
  const sites=person.permissions.filter(p=>!ctx.site||p.site_id===ctx.site);
  const [site,choose]=useState(sites[0]?.site_id??"");
  const [responses,view]=useState<Answer[]>();
  const [error,fail]=useState("");
  const [busy,pending]=useState(false);
  return <Modal title="가입 응답" close={close}>
    <p>{person.name} · {person.employee_no}</p>
    <label>사업장<select value={site} disabled={busy} onChange={e=>{choose(e.target.value);view(undefined);fail("");}}>
      {sites.map(p=><option key={p.site_id} value={p.site_id}>{p.site_name}</option>)}
    </select></label>
    <p>개인정보 조회 이력이 감사 기록에 남습니다.</p>
    <button type="button" className="btn" disabled={!site||busy} onClick={async()=>{
      pending(true);fail("");
      try{view(await request<Answer[]>("/people/"+person.id+"/sites/"+site+"/answers","POST",{},ctx.session.csrf));}
      catch(err){fail(errorText(err));}finally{pending(false);}
    }}>가입 응답 확인</button>
    {responses&&(responses.length?<dl className="application-details"><AnswerRows answers={responses}/></dl>:<p>추가로 수집한 정보가 없습니다.</p>)}
    {error&&<p className="notice error" role="alert">{error}</p>}
  </Modal>;
}
