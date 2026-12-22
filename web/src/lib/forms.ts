import { textField } from "./api";
import type { CatalogPhotoKey } from "./applications";

// A fieldset also matches :invalid when a child fails. Only a control can receive focus.
export function invalidControl(root: HTMLElement) {
  return root.querySelector<HTMLElement>('input:invalid, textarea:invalid, select:invalid, button[data-empty="true"]:enabled');
}

export function focusInvalidControl(form: HTMLFormElement) {
  const control = invalidControl(form);
  if (!control) return null;
  let section = control.closest("details");
  while (section) {
    section.open = true;
    section = section.parentElement?.closest("details") ?? null;
  }
  control.focus();
  return control;
}

export const inputKinds = {text:"한 줄",long:"여러 줄",number:"숫자",date:"날짜",phone:"전화번호",email:"이메일",select:"선택 목록",check:"확인란"};
export type InputKind=keyof typeof inputKinds;
export interface Question {
  key: string;
  label: string;
  kind: InputKind;
  hint?: string;
  options: string[];
  required: boolean;
  visible: boolean;
}
export type Answer = Question & {value:string};
export const rules={required:"필수",optional:"선택",hidden:"미수집"};
export type Rule=keyof typeof rules;
export interface FormDefinition {
  name_rule?:Rule;
  phone_rule?:Rule;
  instructions?:string;
  revision: number;
  fields: Question[];
}
export interface EventItem extends FormDefinition {
  id:string;
  name:string;
  location:string;
  starts:number;
  ends:number;
  units:number;
  registered:number;
  waiting:number;
  wait_limit:number;
  group_checkin:boolean;
  photo:CatalogPhotoKey|null;
}
export interface ManagedEvent extends EventItem {
  group_total:number;
  site_id:string;
  enabled:boolean;
  attended:number;
}
export type FormKind = "signup"|"room"|"item";
export const formLabels = {signup:"회원가입",room:"장소 대관",item:"물품 대여"};

export function readAnswers(data:FormData) {
  const revision=Number(data.get("form_revision"));
  const answers:Record<string,string>={};
  for(const [key] of data) {
    if(!key.startsWith("f_"))continue;
    const value=textField(data,key);
    if(value)answers[key]=value;
  }
  return {revision,answers};
}

export function formPayload(form:FormDefinition) {
  return {
    revision:form.revision, name_rule:form.name_rule, phone_rule:form.phone_rule,
    instructions:form.instructions?.trim(), fields:cleanQuestions(form.fields),
  };
}

export function cleanQuestions(fields:Question[]) {
  const labels=new Set<string>();
  return fields.map(field=>{
    const label=field.label.trim();
    const options=field.kind==="select"?field.options.map(o=>o.trim()).filter(Boolean):[];
    if (!label || labels.has(label.toLowerCase())) throw Error("항목 이름은 비워 두거나 중복해서 사용할 수 없습니다.");
    labels.add(label.toLowerCase());
    if(field.kind==="select" && (options.length<2 || options.length>16 || options.some(s=>s.length>32) || new Set(options).size!==options.length)) {
      throw Error(label+" 항목에 서로 다른 선택지를 2~16개 입력하세요. 한 항목은 32자까지 가능합니다.");
    }
    return {...field,label,options,hint:field.hint?.trim()};
  });
}
