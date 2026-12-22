import type { Answer, FormDefinition, Question } from "@/lib/forms";
import { Picker } from "./Picker";
import { CalendarField } from "./CalendarField";

type ContactProps = {
  form: FormDefinition;
  participant?:boolean;
  staff?:boolean;
  applicant?:{name:string;phone?:string};
};

export function ContactFields({form,participant,staff,applicant}:ContactProps) {
  const {name_rule:name="required",phone_rule:phone="required"}=form;
  return <>
    {name!=="hidden"&&<label>{participant?"참가자 이름":"신청자 이름"}{name==="optional"?" (선택)":""}
      <input readOnly={!!applicant} defaultValue={applicant?.name} autoComplete={staff?"off":"name"} name="name" maxLength={80} required={name==="required"}/>
    </label>}
    {phone!=="hidden"&&<label>연락처{phone==="optional"?" (선택)":""}
      <input defaultValue={applicant?.phone} type="tel" autoComplete={staff?"off":"tel-national"}
        name="phone" maxLength={15} placeholder="숫자로 입력해 주세요" required={phone==="required"}/>
    </label>}
  </>;
}

export function FormNotice({form}:{form:FormDefinition}){
  return form.instructions?<p className="form-notice">{form.instructions}</p>:null;
}

function Input({field}:{field:Question}) {
  const {key,label,kind,required,options}=field;
  const title=label+(required?"":" (선택)");
  const help=field.hint?<small className="form-help" id={"help-"+key}>{field.hint}</small>:null;
  if(kind==="check")return <div className="form-check"><label className="check"><input name={key} type="checkbox" required={required}
    aria-describedby={help?"help-"+key:undefined} value="확인"/>{title}</label>{help}</div>;
  return <label>{title}
    {kind==="select"?<Picker label={title} name={key} required={required} placeholder={label+" 선택"}
      options={[...(!required?[{value:"",label:"선택 안 함"}]:[]),...options.map(value=>({value,label:value}))]}/>:
    kind==="date"?<CalendarField name={key} label={title} required={required}/>:
    kind==="long"?<textarea name={key} rows={3} maxLength={500} required={required}/>:
    kind==="number"?<input name={key} type="number" step="0.0001" min={-999999999999} max={999999999999} required={required}/>:
    kind==="phone"?<input name={key} type="tel" maxLength={15} required={required} pattern="0[0-9 \-]{8,14}" autoComplete="off"/>:
    <input name={key} type={kind==="email"?"email":"text"} maxLength={80} required={required} autoComplete="off"/>}
    {help}
  </label>;
}

export function QuestionFields({form}:{form?:FormDefinition}) {
  if(!form)return null;
  return <>
    <input type="hidden" name="form_revision" value={form.revision}/>
    {form.fields.filter(f=>f.visible).map(f=><Input key={f.key} field={f}/>)}
  </>;
}

export function AnswerRows({answers}:{answers?:Answer[]}) {
  return <>{answers?.map(q=><div key={q.key}><dt>{q.label}</dt><dd style={{whiteSpace:"pre-wrap"}}>{q.value}</dd></div>)}</>;
}
