import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Eye, Plus, Trash2 } from "lucide-react";
import { formPayload, formLabels, inputKinds, rules, type Answer, type FormDefinition, type FormKind, type Question } from "@/lib/forms";
import { errorText, request, useResource } from "@/lib/api";
import type { Context, Person } from "@/lib/types";
import { enabledSites, SiteChoice, type ManagementProps } from "./ApplicationSettings";
import { AnswerRows, ContactFields, FormNotice, QuestionFields } from "./QuestionFields";
import { Picker } from "./Picker";
import { Loading, Modal } from "./Shared";

const templates:Pick<Question,"label"|"kind"|"options">[]=[
  {label:"거주지",kind:"text",options:[]},
  {label:"연령",kind:"select",options:["7세 이하","초등","중등","고등","20~24","25세 이상"]},
  {label:"성별",kind:"select",options:["남","여"]},
  {label:"이메일",kind:"email",options:[]},
  {label:"학교",kind:"text",options:[]},
  {label:"보호자 연락처",kind:"phone",options:[]},
  {label:"연락처",kind:"phone",options:[]},
];

type EditorKind=FormKind|"visitor";
const basics={
  signup:"사용자 이름은 필수입니다. 웹 가입 시 아이디와 비밀번호를 함께 받습니다.",
  room:"장소, 이용 인원과 시작·종료 일시는 대관을 위해 꼭 필요합니다.",
  item:"물품, 대여 수량과 시작·종료 일시는 대여를 위해 꼭 필요합니다.",
  visitor:"선택한 행사의 일정으로 접수됩니다. 신청서 변경은 이 행사에만 적용됩니다.",
};

function Preview({kind,form,close}:{kind:EditorKind;form:FormDefinition;close:()=>void}){
  return createPortal(<Modal title="수집 항목 미리보기" close={close}>
    <p>입력을 연습해 볼 수 있습니다. 미리보기에서 입력한 내용은 저장되지 않습니다.</p>
    <FormNotice form={form}/>
    {kind==="signup"?<label>이름<input placeholder="이름" autoComplete="off" required/></label>:
      <ContactFields form={form} participant={kind==="visitor"} staff/>}
    <QuestionFields form={form}/>
    {kind!=="signup"&&form.name_rule==="hidden"&&form.phone_rule==="hidden"&&!form.fields.some(f=>f.visible)&&
      <p>신청자에게 별도로 입력받는 정보가 없습니다.</p>}
  </Modal>,document.body);
}

function RuleSelect({label,rule="required",update}:{label:string;rule?:FormDefinition["name_rule"];update:(v:keyof typeof rules)=>void}){
  const id=useId();
  return <div><label htmlFor={id}>{label}</label>
    <select id={id} value={rule} onChange={e=>{
      const value=e.target.value;
      if(value==="required"||value==="optional"||value==="hidden")update(value);
    }}>
      {Object.entries(rules).map(([key,title])=><option value={key} key={key}>{title}</option>)}
    </select>
  </div>;
}

export function QuestionEditor({kind,form,edit}:{kind:EditorKind;form:FormDefinition;edit:(value:FormDefinition)=>void}) {
  const [preview,show]=useState(false);
  const [error,fail]=useState("");
  const fields=form.fields;
  const set=(value:Question[])=>edit({...form,fields:value});
  function add(label="",options:string[]=[],kind:Question["kind"]="text") {
    const key="f_"+crypto.randomUUID().replaceAll("-","");
    set([...fields,{key,label,kind,options,visible:true,required:false}]);
  }
  const openPreview=()=>{
    try{formPayload(form);fail("");show(true);}
    catch(err){fail(errorText(err));}
  };
  function move(index:number,by:number) {
    const copy=[...fields];
    const target=copy.splice(index,1)[0];
    if(target)copy.splice(index+by,0,target);
    set(copy);
  }
  return <div className="questions">
    <div className="questions-header">
      <h3>기본 수집 항목</h3>
      <button type="button" className="btn" onClick={openPreview}><Eye/>미리보기</button>
    </div>
    <p>{basics[kind]}</p>
    {kind!=="signup"&&<div className="q-rules">
      <RuleSelect label={kind==="visitor"?"참가자 이름":"신청자 이름"} rule={form.name_rule} update={name_rule=>edit({...form,name_rule})}/>
      <RuleSelect label="연락처" rule={form.phone_rule} update={phone_rule=>edit({...form,phone_rule})}/>
    </div>}
    <label>작성 안내 (선택)<textarea value={form.instructions??""} rows={2} maxLength={400}
      placeholder="입력할 때 참고할 내용을 적어 주세요." onChange={e=>edit({...form,instructions:e.target.value})}/></label>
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
        <label>도움말 (선택)<input value={field.hint??""} maxLength={120} placeholder="예시 또는 입력 방법" onChange={e=>update({hint:e.target.value})}/></label>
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
    {fields.length<12 ? <div className="question-add">
      <button className="btn" type="button" onClick={()=>add()}><Plus/>항목 추가</button>
      <Picker value="" label="자주 쓰는 항목" placeholder="자주 쓰는 항목"
        options={templates.filter(t=>kind==="signup"||t.label!=="연락처")
          .map(t=>({value:t.label,label:t.label,disabled:fields.some(f=>f.label.trim()===t.label)}))}
        onChange={name=>{
          const item=templates.find(t=>t.label===name);
          if(item)add(item.label,item.options,item.kind);
        }}/>
    </div> : <p>추가 항목은 최대 12개까지 설정할 수 있습니다.</p>}
    {fields.length>1&&<button type="button" className="btn" onClick={openPreview}><Eye/>수집 항목 미리보기</button>}
    {error&&<p role="alert" className="notice error">{error}</p>}
    {preview&&<Preview form={formPayload(form)} kind={kind} close={()=>show(false)}/>}
  </div>;
}

export function FormEditor({ctx,kind,close}:ManagementProps & {kind:FormKind}) {
  const sites=enabledSites(ctx);
  const [site,choose]=useState(sites[0]?.id??"");
  const path="/forms/"+site+"/"+kind;
  const form=useResource<FormDefinition>(site?path:null,ctx.revision);
  const [draft,edit]=useState<FormDefinition>();
  const title=formLabels[kind]+" 항목 설정";
  return <Modal title={title} close={close} onSave={!form.data?undefined:async()=>{
    if(!form.data)return;
    await request(path,"PUT",formPayload(draft??form.data),ctx.session.csrf);
    close();ctx.refresh(formLabels[kind]+" 항목을 저장했습니다.");
  }}>
    <SiteChoice sites={sites} value={site} choose={value=>{if(value!==site){choose(value);edit(undefined);}}}/>
    {!form.data?<Loading shape="form" error={form.error}/>:<QuestionEditor key={site} kind={kind} form={draft??form.data} edit={edit}/>}
  </Modal>;
}

export function SignupAnswers({ctx,person,close}:{ctx:Context;person:Person;close:()=>void}) {
  const sites=person.permissions.filter(p=>!ctx.site||p.site_id===ctx.site);
  const [site,choose]=useState(sites[0]?.site_id??"");
  const [responses,view]=useState<Answer[]>();
  const [error,fail]=useState("");
  const [busy,pending]=useState(false);
  return <Modal title="가입 응답" inspector close={close}>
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
