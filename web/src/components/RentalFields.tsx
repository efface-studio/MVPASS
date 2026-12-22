import { useState } from "react";
import type { Asset,Receipt } from "@/lib/applications";
import type { RentalOffer } from "@/lib/rentals";
import { localDate } from "@/lib/api";
import { Picker } from "./Picker";

export function RentalFields({offer,items,member}:{offer:RentalOffer;items:Asset[];member:boolean}){
  const [linked,select]=useState("");
  const options=items.filter(item=>offer.linked_ids.includes(item.id)&&!item.rental_closed);
  const other=options.find(r=>r.id===linked);
  const self=offer.self_service&&(!other||other.rental?.self_service);
  const max=Math.min(offer.available,offer.max_quantity);
  const guestBlocked=(offer.members_only||other?.rental?.members_only)&&!member;
  return <>
    <input type="hidden" name="rental_revision" value={offer.revision}/>
    <p className="booking-guidance">
      <strong>{self?"셀프 대여 · 신청 즉시 시작":"직원 인계 · 신청 후 "+offer.pickup_minutes+"분 내 수령"}</strong><br/>
      대여 시간 {offer.duration_minutes}분 · 한 번에 최대 {offer.max_quantity}개<br/>
      수령 {offer.pickup} · 반납 {offer.return_place}
    </p>
    {options.length>0&&<label>함께 빌릴 물품 (선택)<Picker label="함께 빌릴 물품" name="linked_id" value={linked} onChange={select}
      options={[{value:"",label:"추가 안 함"},...options.map(o=>({value:o.id,
        label:o.name+" 1개"+(o.rental?.members_only?" · 회원 전용":"")+(o.rental?.available===0?" · 대여 중":""),disabled:o.rental?.available===0||(!member&&o.rental?.members_only)}))]}/></label>}
    {guestBlocked?<p className="notice" role="status">회원 전용 물품입니다. 회원 로그인 또는 본인 확인 후 신청해 주세요.</p>:
      max===0?<p className="notice" role="status">현재 수량이 모두 대여 중입니다.</p>:
      <label>대여 수량<input name="quantity" type="number" aria-label="대여 수량" min={1} max={max} inputMode="numeric" defaultValue={1} required/><small>현재 신청 가능 {max}개</small></label>}
    {(guestBlocked||max===0)&&<input type="hidden" name="unavailable" value={guestBlocked?"회원 전용 물품입니다. 로그인 후 신청해 주세요.":"현재 대여할 수 있는 수량이 없습니다."}/>}
  </>;
}

export function RentalDetails({row}:{row:Receipt}){
  const {rental,pickup_until}=row;
  if(!rental)return null;
  return <>
    {rental.linked_name&&<div><dt>연계 물품</dt><dd>{rental.linked_name} 1개</dd></div>}
    <div><dt>대여 조건</dt><dd>{rental.self_service?"셀프 대여":"직원 인계"} · {rental.duration_minutes}분</dd></div>
    <div><dt>수령 장소</dt><dd>{rental.pickup}</dd></div>
    {pickup_until&&!row.started_at&&<div><dt>수령 기한</dt><dd>{localDate(pickup_until).replace("T"," ")}까지</dd></div>}
    <div><dt>반납 장소</dt><dd>{rental.return_place}</dd></div>
    {row.started_at&&<div><dt>반납 기한</dt><dd>{localDate(row.ends).replace("T"," ")}까지</dd></div>}
  </>;
}
