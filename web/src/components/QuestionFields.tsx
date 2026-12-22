import type { Answer, FormDefinition, Question } from "@/lib/forms";
import { Picker } from "./Picker";
import { CalendarField } from "./CalendarField";

function Input({field}:{field:Question}) {
  const {key,label,kind,required,options}=field;
  const title=label+(required?"":" (선택)");
  if(kind==="check")return <label className="check"><input name={key} type="checkbox" required={required} value="확인"/>{title}</label>;
  return <label>{title}
    {kind==="select"?<Picker label={title} name={key} required={required} placeholder={label+" 선택"}
      options={[...(!required?[{value:"",label:"선택 안 함"}]:[]),...options.map(value=>({value,label:value}))]}/>:
    kind==="date"?<CalendarField name={key} label={title} required={required}/>:
    kind==="long"?<textarea name={key} rows={3} maxLength={500} required={required}/>:
    kind==="number"?<input name={key} type="number" step="0.0001" min={-999999999999} max={999999999999} required={required}/>:
    <input name={key} type="text" maxLength={80} required={required} autoComplete="off"/>}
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
