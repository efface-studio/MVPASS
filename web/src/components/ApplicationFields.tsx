"use client";

import { RoomPartyFields } from "./RoomPartyFields";
import { roomLimit, type Channel } from "@/lib/conditions";
import { useServiceTime } from "./useServiceTime";
import { useState, type ReactNode } from "react";
import { localDate } from "@/lib/api";
import { applicationKinds, requestTimes, type Intake, type Kind } from "@/lib/applications";
import { ContactFields, FormNotice, QuestionFields } from "./QuestionFields";
import { CatalogPhoto } from "./CatalogPhoto";
import { Picker } from "./Picker";
import type { LoadSlots } from "@/lib/booking";
import { ResourceNotice, FeeNotice, unavailable } from "./ResourceNotice";
import type { Asset } from "@/lib/applications";
import { RentalFields } from "./RentalFields";
import { BookingSlots } from "./BookingSlots";
import { CalendarField } from "./CalendarField";
import { ServiceIcon } from "./member/Portal";

interface FieldsProps {
  kind: Kind;
  selected?:string;
  children?:ReactNode;
  onChoose?:()=>void;
  intake: Intake;
  applicant?: {name:string;phone?:string};
  organization: string;
  staff?: boolean;
  member?:boolean;
  loadSlots:LoadSlots;
}

function approvalNotice(asset: Asset, quantity: number) {
  if (!asset.conditions?.review_excess) return;
  if (quantity > asset.units) return "담당자 승인 후 확정";
  if (asset.conditions.shared) return "동시 이용 인원이 " + asset.units + "명을 넘으면 담당자 승인";
}

function assetLabel(asset: Asset, unit: string) {
  if (asset.rental_closed) return "접수 중지";
  const rental = asset.rental;
  if (rental) {
    const prefix = rental.mode === "scheduled" ? "예약 대여 · 최대 " : "현재 ";
    return prefix + rental.available + "개" + (rental.members_only ? " · 회원 전용" : "");
  }
  const advisory = asset.center || asset.conditions?.capacity_mode === "advisory";
  return (asset.kind === "room" ? (advisory ? "권장 " : "정원 ") : "보유 ") + asset.units + unit;
}

function RoomFields({asset,load,channel}:{asset:Asset;load:LoadSlots;channel:Channel}){
  const r=asset.conditions;
  const {advisory,maximum:limit,limited}=roomLimit(asset.units,r);
  const roster=asset.booking?.roster;
  const maximum=roster?Math.min(limit,roster.maximum+1):limit;
  const [quantity,set]=useState(r?.minimum??1);
  const [minutes,choose]=useState(0);
  return <>
    <label>이용 인원<input name="quantity" type="number" inputMode="numeric" min={r?.minimum??1} max={maximum}
      step={r?.step??1} required defaultValue={r?.minimum??1} onChange={e=>{set(Number(e.target.value));choose(0);}}/>
      <small>{advisory&&"권장 "+asset.units+"명 · "}최소 {r?.minimum??1}명{(limited||roster)&&" · 최대 "+maximum+"명"}{(r?.step??1)>1&&" · "+r?.step+"명 단위"}</small></label>
    <BookingSlots channel={channel} review={approvalNotice(asset,quantity)} key={quantity} resource={asset.id} policy={asset.booking} load={load} quantity={quantity} onMinutes={choose} cancelable={r?.allow_cancel!==false}/>
    <RoomPartyFields policy={roster} quantity={quantity}/>
    <FeeNotice asset={asset} quantity={quantity} minutes={minutes}/>
  </>;
}

export function ApplicationFields({kind,selected,children,onChoose,intake,organization,staff=false,applicant,loadSlots,member=false}: FieldsProps) {
  const now=useServiceTime(kind==="visitor"&&!staff?intake.events.map(e=>e.ends):[]);
  const [resource,choose]=useState(selected??"");
  const type = applicationKinds[kind];
  const choices = intake.resources.filter(asset=>asset.kind===kind);
  const asset=choices.find(choice=>choice.id===resource);
  const event=intake.events.find(e=>e.id===resource);
  const channel=staff?"admin":member?"member":"public";
  const blocked=asset?unavailable(asset,member,channel):"";
  const ended=event&&!staff&&event.ends<=now;
  const closed=ended||(event&&event.registered>=event.units&&event.waiting>=event.wait_limit);
  const started=staff||!!event||!!asset;
  const canFill=started&&!blocked&&(staff||!closed);
  function pick(id:string){choose(id);onChoose?.();}
  function icon(item:Asset|Intake["events"][number]){
    if(staff)return;
    return item.photo?<CatalogPhoto photo={item.photo} small/>:<ServiceIcon service={kind} size={36}/>;
  }
  const form=!canFill?undefined:kind==="visitor"?event:intake.forms[kind];
  const labels=form?[
    ...(form.name_rule==="hidden"?[]:["이름"]),
    ...(form.phone_rule==="hidden"?[]:["연락처"]),
    ...form.fields.filter(f=>f.visible).map(f=>f.label),
    "이용 일시", "신청 내역",
  ]:[];
  return <>
    {kind === "visitor" ? <>
      <CatalogPhoto photo={event?.photo}/>
      {selected&&event?<input type="hidden" name="event_id" value={event.id}/>:<label>참여 행사
        <Picker label="참여 행사" name="event_id" value={resource} onChange={pick} required placeholder="참여할 행사 선택"
          options={intake.events.map(e=>({value:e.id,icon:icon(e),disabled:!staff&&e.ends<=now,
            label:e.name+" · "+(!staff&&e.ends<=now?"행사 종료":e.registered>=e.units?(e.waiting<e.wait_limit?"대기 접수":"마감"):(e.units-e.registered)+"자리 남음")}))}/>
      </label>}
      {event&&<>
        <p>{event.location} · {requestTimes(event)}</p>
        <input type="hidden" name="starts" value={event.starts}/>
        <input type="hidden" name="ends" value={event.ends}/>
        {ended?<p className="notice" role="status">행사가 종료되어 신청할 수 없어요.</p>:event.registered>=event.units&&(event.waiting<event.wait_limit?
          <div key={event.id} className="request-consent">
            <p>현재 대기 {event.waiting}명입니다. 자리가 나면 신청 순서대로 자동 확정됩니다. 별도 알림은 없으니 신청 내역을 확인해 주세요.</p>
            <label className="check"><input type="checkbox" name="wait" required/>{staff?"신청자의 대기 동의를 확인했습니다.":"대기 신청과 빈자리 자동 배정에 동의합니다."}</label>
          </div>:<p className="notice error">정원이 마감되었습니다. 다른 행사를 선택하세요.</p>)}
      </>}
    </> : <>
      {(!selected||channel!=="member")&&<CatalogPhoto photo={asset?.photo}/>}
      {selected&&asset?<input type="hidden" name="resource_id" value={asset.id}/>:<label>{type.object}
        <Picker label={type.object} name="resource_id" value={resource} onChange={pick} required placeholder={type.object+" 선택"}
          options={choices.map(r => ({ value:r.id, icon:icon(r), disabled:r.rental_closed,label:r.name+" · "+assetLabel(r,type.unit) }))}/>
      </label>}
      {!started?null:blocked?<><p className="notice" role="status">{blocked}</p><input type="hidden" name="unavailable" value={blocked}/></>:
        asset?.rental?<RentalFields key={asset.id} asset={asset} items={choices} member={member} channel={channel} load={loadSlots}/>:
        asset?.booking?<RoomFields channel={channel} key={resource} asset={asset} load={loadSlots}/>:<>
      <label>{type.units}<input type="text" inputMode="numeric" defaultValue="1" name="quantity" pattern="[1-9][0-9]{0,5}" maxLength={6} required/></label>
    <label>시작 일시 (한국 시간)<CalendarField name="starts" label="시작 일시" defaultValue={localDate(now)} timed required/></label>
    <label>종료 일시 (한국 시간)<CalendarField name="ends" label="종료 일시" defaultValue={localDate(now+3600)} timed required/></label>
    </>}
    {!blocked&&asset&&<ResourceNotice key={"terms-"+asset.id} asset={asset}/>}
    </>}
    {form&&<div className="form-responses" key={event?.id??asset?.id??kind}>
    {!staff&&<h3 className="apply-subhead">{labels.length>2?(kind==="visitor"?"참가자 정보":"신청자 정보"):"신청 확인"}</h3>}
    <FormNotice form={form}/>
    <ContactFields form={form} participant={kind==="visitor"} staff={staff} applicant={applicant}/>
    <QuestionFields form={form}/>
    <div className="request-consent">
      <details>
        <summary>개인정보 수집·이용 안내</summary>
        <p>{organization}에서 신청 확인, 일정 조율과 이용 내역 문의 대응을 위해 {labels.join(", ")}을 수집합니다. 선택 항목은 입력한 경우에만 수집합니다.</p>
        <p>이용 예정 종료 후 30일까지 보관하고, 취소·반려 시에는 신청자 정보를 즉시 삭제합니다. 필수 항목에 대한 동의를 거부할 수 있으며 이 경우 온라인 신청이 어렵습니다.</p>
      </details>
      <label className="check"><input type="checkbox" name="agree" required/>{staff?"신청자의 개인정보 수집·이용 동의를 확인했습니다.":"개인정보 수집·이용에 동의합니다. (필수)"}</label>
    </div>
    </div>}
    {canFill&&children}
  </>;
}
