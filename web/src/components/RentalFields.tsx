import { useState } from "react";
import { requestTimes, type Asset, type Receipt } from "@/lib/applications";
import type { LoadSlots } from "@/lib/booking";
import type { Channel } from "@/lib/conditions";
import { localDate } from "@/lib/api";
import { BookingSlots } from "./BookingSlots";
import { FeeNotice, ResourceNotice, unavailable } from "./ResourceNotice";
import { Picker } from "./Picker";

interface Props {
  asset:Asset;items:Asset[];member:boolean;channel:Channel;load:LoadSlots;
}

export function RentalFields({asset,items,member,channel,load}:Props){
  const offer=asset.rental;
  const r=asset.conditions;
  const [linked,select]=useState("");
  const [quantity,change]=useState(r?.minimum??1);
  const [minutes,choose]=useState(0);
  if(!offer)return null;
  const scheduled=offer.mode==="scheduled";
  const options=items.filter(item=>offer.linked_ids.includes(item.id)&&!item.rental_closed);
  const other=options.find(o=>o.id===linked);
  const self=offer.self_service&&(!other||other.rental?.self_service);
  const max=Math.min(offer.available,offer.max_quantity,offer.link_per_unit&&other?(other.rental?.available??other.units):Infinity);
  const pickup=Math.min(offer.pickup_minutes,other?.rental?.pickup_minutes??1440);
  const waiting=!!offer.link_required&&!other;
  const info=scheduled?(self?"직접 수령":"직원 인계")+" · 시작 후 "+pickup+"분 내 수령":self?"셀프 대여 · 신청 즉시 시작":
    "직원 인계 · "+(offer.review?"승인":"신청")+" 후 "+pickup+"분 내 수령";
  return <>
    <input type="hidden" name="rental_revision" value={offer.revision}/>
    <p className="booking-guidance">
      <strong>{info}</strong><br/>
      {!scheduled&&"대여 시간 "+offer.duration_minutes+"분 · "}한 번에 최대 {offer.max_quantity}개<br/>
      수령 {offer.pickup} · 반납 {offer.return_place}
    </p>
    {(options.length>0||waiting)&&<label>함께 빌릴 물품 {offer.link_required?"(필수)":"(선택)"}
      <Picker label="함께 빌릴 물품" name="linked_id" value={linked} required={offer.link_required}
        placeholder="연계 물품 선택" onChange={value=>{select(value);choose(0);}}
        options={[...(!offer.link_required?[{value:"",label:"추가 안 함"}]:[]),...options.map(o=>{
          const blocked=unavailable(o,member,channel);
          const mismatch=o.rental&&(o.rental.mode!==offer.mode||o.rental.link_required);
          return {value:o.id,label:o.name+" "+(offer.link_per_unit?quantity:1)+"개"+(blocked||mismatch?" · 신청 불가":""),disabled:!!(blocked||mismatch)};
        })]}/></label>}
    {waiting&&!options.length&&<p className="notice error">현재 함께 빌릴 수 있는 물품이 없습니다.</p>}
    <label>대여 수량<input name="quantity" type="number" aria-label="대여 수량" min={r?.minimum??1} max={max} step={r?.step??1}
      inputMode="numeric" defaultValue={r?.minimum??1} onChange={e=>{change(Number(e.target.value));choose(0);}} required/>
      <small>{scheduled?"시간별 최대":"현재 신청 가능"} {max}개{(r?.step??1)>1&&" · "+r?.step+"개 단위"}</small></label>
    {scheduled&&!waiting&&<BookingSlots memberView={channel==="member"} key={linked+"-"+quantity} resource={asset.id} kind="item" linked={linked}
      quantity={quantity} policy={asset.booking} load={load} onMinutes={choose} cancelable={r?.allow_cancel!==false&&other?.conditions?.allow_cancel!==false}/>}
    {other&&<ResourceNotice key={other.id} asset={other} linked/>}
    <FeeNotice asset={asset} quantity={quantity} extra={other} minutes={scheduled?minutes:offer.duration_minutes}/>
  </>;
}

export function RentalDetails({row}:{row:Receipt}){
  const {rental,pickup_until}=row;
  if(!rental)return null;
  return <>
    {rental.linked_name&&<div><dt>연계 물품</dt><dd>{rental.linked_name} {rental.linked_count??1}개</dd></div>}
    {rental.mode==="scheduled"&&<div><dt>예약 일시</dt><dd>{requestTimes(row)}</dd></div>}
    <div><dt>대여 조건</dt><dd>{rental.self_service?"셀프 대여":"직원 인계"} · {rental.duration_minutes}분</dd></div>
    <div><dt>수령 장소</dt><dd>{rental.pickup}</dd></div>
    {pickup_until&&!row.started_at&&row.state!=="pending"&&<div><dt>수령 기한</dt><dd>{localDate(pickup_until).replace("T"," ")}까지</dd></div>}
    <div><dt>반납 장소</dt><dd>{rental.return_place}</dd></div>
    {row.started_at&&<div><dt>반납 기한</dt><dd>{localDate(row.ends).replace("T"," ")}까지</dd></div>}
  </>;
}
