"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { koreanTime, localDate, request, textField, useResource } from "@/lib/api";
import { applicationKinds, intakeSource, requestTimes, type AssetKind, type ManagedAsset } from "@/lib/applications";
import { clock, type Rules } from "@/lib/booking";
import { validateConditions, won, type Channel, type Quote } from "@/lib/conditions";
import { can } from "@/lib/features";
import type { FormDefinition } from "@/lib/forms";
import type { RentalRules } from "@/lib/rentals";
import type { Context } from "@/lib/types";
import { CalendarField } from "./CalendarField";
import { validateCalendar } from "./CalendarEditor";
import { Picker } from "./Picker";
import { Modal } from "./Shared";

type Props={
  ctx:Context;site:string;assets:ManagedAsset[];chosen:string;kind:AssetKind;
  settings:Rules|RentalRules;limit:number;
};

interface Plan {
  starts:number;ends:number;state:"pending"|"approved"|"in_use";
  pickup_until:number|null;deadline:number|null;cancel_until:number|null;quote:Quote|null;
}
type Verdict={allowed:true;result:Plan}|{allowed:false;reason:string;alternative:Plan|null};
const channels:Channel[]=["admin","member","public","kiosk"];
const dateTime=(n:number)=>localDate(n).replace("T"," ");

function Outcome({plan}:{plan:Plan}){
  return <dl className="application-details">
    <div><dt>처리 결과</dt><dd>{{pending:"승인 대기",approved:"즉시 확정",in_use:"이용 시작"}[plan.state]}</dd></div>
    <div><dt>배정 시간</dt><dd>{requestTimes(plan)}</dd></div>
    {plan.cancel_until&&<div><dt>취소 마감</dt><dd>{dateTime(plan.cancel_until)} 전까지</dd></div>}
    {plan.deadline&&<div><dt>{plan.state==="pending"?"승인 기한":"입실 기한"}</dt><dd>{dateTime(plan.deadline)}</dd></div>}
    {plan.pickup_until&&<div><dt>수령 기한</dt><dd>{dateTime(plan.pickup_until)}</dd></div>}
    {plan.quote&&<><div><dt>예상 요금</dt><dd>{won(plan.quote.amount)}{plan.quote.base>plan.quote.amount&&" · "+won(plan.quote.base-plan.quote.amount)+" 감면"}</dd></div>
      {plan.quote.deposit>0&&<div><dt>보증금</dt><dd>{won(plan.quote.deposit)}</dd></div>}</>}
  </dl>;
}

function CheckDialog({ctx,site,kind,assets,chosen,settings,limit,close}:Props&{close:()=>void}){
  const loan="max_quantity" in settings?settings:null;
  const cal="weekly" in settings?settings:settings.mode==="scheduled"?settings.calendar:null;
  const controls=settings.conditions??{};
  const choices=assets.filter(a=>a.kind===kind&&a.enabled&&!a.archived&&(!chosen||chosen===a.id));
  const [resource,select]=useState(choices[0]?.id??"");
  const [source,route]=useState<Channel>("admin");
  const [immediate,setImmediate]=useState(false);
  const offerNow=kind==="room"&&source==="kiosk"&&"walk_in" in settings&&settings.walk_in;
  const walk=!!offerNow&&immediate;
  const [align,setAlign]=useState(false);
  const selectable=walk&&"walk_end" in settings&&settings.walk_end==="choice";
  const [identified,verify]=useState(!!loan?.members_only||controls.audience==="members");
  const member=source==="member"||source!=="public"&&identified;
  const [result,show]=useState<Verdict>();
  const resultBox=useRef<HTMLDivElement>(null);
  const [day]=useState(()=>localDate(Date.now()/1000+(cal?.same_day?0:86400)).slice(0,10));
  const start=cal?.weekly[(new Date(day+"T00:00:00Z").getUTCDay()+6)%7]?.start??540;
  const form=useResource<FormDefinition>(can(ctx.session,"forms")?"/forms/"+site+"/"+kind:null,ctx.revision);
  const options=(form.data?.fields??[]).filter(q=>q.required&&q.visible&&q.kind==="select"&&
    (controls.criteria?.some(c=>c.key===q.key)||loan?.linked_ids.length));
  const links=assets.filter(a=>a.enabled&&a.id!==resource&&loan?.linked_ids.includes(a.id));
  useEffect(()=>{
    if(result)resultBox.current?.focus();
  },[result]);
  return <Modal title="저장 전 규칙 점검" close={close} save="조건 점검" onSave={!choices.length?undefined:async form=>{
    show(undefined);
    if(cal)validateCalendar(cal,limit);
    validateConditions(controls,kind);
    if(loan&&(!loan.pickup.trim()||!loan.return_place.trim()))throw Error("설정 화면에서 수령 장소와 반납 장소를 입력하세요.");
    const starts=cal&&!walk?koreanTime(textField(form,"when")):0;
    const ends=cal?starts+Number(form.get("minutes"))*60:0;
    const answers=Object.fromEntries(options.flatMap(f=>{
      const v=textField(form,f.key);return v?[[f.key,v]]:[];
    }));
    const body={kind,settings,source,...(walk?{walk_in:true}:{}),...(selectable?{boundary:align}:{}),resource_id:resource,quantity:Number(form.get("count")),starts,ends,verified:member,
      answers,agreed:form.has("accepted"),affiliation:member?textField(form,"group"):"",
      ...(loan?{linked_id:textField(form,"companion")||null}:{})};
    show(await request("/policy-preview/"+site,"POST",body,ctx.session.csrf));
  }}>
    {!choices.length?<p className="notice">접수를 받는 {kind==="room"?"장소":"물품"}를 등록하면 점검할 수 있습니다.</p>:<>
      <p>작성 중인 규칙을 실제 남은 자리와 수량에 대입합니다. 신청 내역은 생기지 않으며 재고도 차감되지 않습니다.</p>
      <div className="policy-editor" onChange={()=>show(undefined)}>
        <div className="policy-grid">
          <label>점검 대상<Picker label="점검 대상" required value={resource} onChange={v=>{select(v);show(undefined);}}
            options={choices.map(a=>({value:a.id,label:a.name}))}/></label>
          <label>신청 경로<Picker label="신청 경로" value={source}
            onChange={value=>{route(channels.find(c=>c===value)??"admin");show(undefined);}}
            options={channels.map(value=>({value,label:intakeSource[value]}))}/></label>
          <label>{applicationKinds[kind].units}<input type="number" name="count" min={1} max={100000} inputMode="numeric" defaultValue={controls.minimum??1} required/></label>
          {cal&&<label>이용 시간 (분)<input type="number" min={1} max={1440} name="minutes" inputMode="numeric" defaultValue={cal.minimum||cal.interval} required/></label>}
        </div>
        {offerNow&&<label className="check"><input type="checkbox" checked={immediate} onChange={e=>setImmediate(e.target.checked)}/>현장에서 지금 바로 이용하는 경우</label>}
        {selectable&&<label className="check"><input type="checkbox" checked={align} onChange={e=>{setAlign(e.target.checked);show(undefined);}}/>예약 시간표에 맞춰 종료</label>}
        {walk?<p>키오스크 접수 시각부터 이용하는 경우로 점검합니다.</p>:cal?<label>이용 시작 (한국 시간)<CalendarField name="when" label="점검 시작 시각" defaultValue={day+"T"+clock(start)} timed onChange={()=>show(undefined)} required/></label>:
          <p>지금 신청하는 즉시 대여입니다. 직원 인계 시 승인과 수령 대기 시간까지 배정합니다.</p>}
        {!!loan?.linked_ids.length&&<label>함께 빌릴 물품<Picker label="함께 빌릴 물품" name="companion" required={loan.link_required} onChange={()=>show(undefined)}
          options={[{value:"",label:loan.link_required?"연계 물품 선택":"추가 안 함"},...links.map(asset=>({value:asset.id,label:asset.name}))]}/></label>}
        {source!=="member"&&source!=="public"&&<label className="check"><input type="checkbox" checked={identified} onChange={e=>verify(e.target.checked)}/>회원으로 점검</label>}
        {member&&<>
          <label>가상 회원 소속<input name="group" maxLength={80} placeholder="예시 정기 회원" autoComplete="off"/></label>
          <small>실제 회원 정보를 조회하지 않습니다. 회원 자격 기간과 개인별 누적 한도는 실제 접수할 때 확인합니다.</small>
        </>}
        {options.map(field=><label key={field.key}>{field.label}<Picker label={field.label} name={field.key} onChange={()=>show(undefined)}
          options={[{value:"",label:"답변 선택"},...field.options.map(value=>({value,label:value}))]}/></label>)}
        {(controls.agreement?.trim()||!!loan?.linked_ids.length)&&<label className="check"><input name="accepted" type="checkbox"/>이용 조건에 동의한 경우로 점검</label>}
        {form.error&&<p className="notice error">{form.error}</p>}
      </div>
      {result&&<div ref={resultBox} className="policy-verdict" role="status" tabIndex={-1}>
        {result.allowed?<><h3><CheckCircle2/>신청 가능</h3><Outcome plan={result.result}/></>:
          <><h3 className="negative"><CircleAlert/>신청 제한</h3><p>{result.reason}</p>
            {result.alternative&&<><h3>같은 조건으로 가능한 다음 시간</h3><Outcome plan={result.alternative}/></>}</>}
      </div>}
    </>}
  </Modal>;
}

export function PolicyPreview(props:Props){
  const [open,toggle]=useState(false);
  return <>
    <button type="button" className="link policy-test" onClick={()=>toggle(true)}>저장 전 점검</button>
    {open&&createPortal(<CheckDialog {...props} close={()=>toggle(false)}/>,document.body)}
  </>;
}
