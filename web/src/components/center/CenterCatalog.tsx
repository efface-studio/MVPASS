"use client";

import Link from "next/link";
import {useCallback,useState} from "react";
import {ArrowLeft,ChevronRight,MapPin} from "lucide-react";
import {request} from "@/lib/api";
import {post} from "@/lib/portal";
import {requestTimes,type Intake,type Receipt} from "@/lib/applications";
import type {LoadSlots} from "@/lib/booking";
import type {Member} from "../member/Account";
import {ApplyForm} from "../ApplicationForm";
import {CatalogPhoto} from "../CatalogPhoto";
import {Modal} from "../Shared";
import {CenterBooking} from "./CenterBooking";
import {Programs} from "./Programs";

export type CenterTab="facilities"|"programs";
type Props={
  info:Intake;site:string;organization:string;member?:Member;siteKey?:string;tab?:CenterTab;
  enter?:(start:"login"|"signup")=>void;
  done:(row:Receipt,code:string)=>void;
};

export function CenterCatalog({info,site,organization,member,siteKey,tab,enter,done}:Props){
  const [selected,view]=useState<CenterTab>(tab??"facilities");
  const [kind,choose]=useState<"room"|"item">("room");
  const [detail,open]=useState("");
  const [day,select]=useState<string>();
  const [required,ask]=useState(false);
  const program=selected==="programs";
  const room=!program&&kind==="room";
  const event=program?info.events.find(item=>item.id===detail):undefined;
  const assets=info.resources.filter(item=>item.kind===kind);
  const asset=program?undefined:assets.find(item=>item.id===detail);
  const closed=event&&event.registered>=event.units&&event.waiting>=event.wait_limit;
  const load=useCallback<LoadSlots>((data,signal)=>member?
    request("/slots","POST",data,member.csrf,signal,"member"):post("slots",{...data,key:siteKey},signal),[member,siteKey]);
  function viewDetail(id:string){
    open(id);
    window.scrollTo({top:0});
  }
  return <div className="yc-catalog">
    {!tab&&<nav className="yc-tabs" aria-label="서비스">
      <button type="button" onClick={()=>{view("facilities");open("");}} aria-pressed={!program}>시설 이용</button>
      <button type="button" onClick={()=>{view("programs");open("");}} aria-pressed={program}>프로그램</button>
    </nav>}
    {asset||event?<section className="yc-detail">
      <button type="button" className="link" onClick={()=>viewDetail("")}><ArrowLeft size={17}/>{program?"프로그램 일정":room?"공간 목록":"물품 목록"}</button>
      <h2>{event?.name??asset?.name}</h2>
      <p><MapPin size={16} aria-hidden/>{site}{event?.location?" · "+event.location:""}</p>
      {asset&&room&&<>
        <CatalogPhoto photo={asset.photo}/>
        <p>{asset.center?.category} · 예약은 관리자 승인 없이 바로 확정됩니다.</p>
        {member&&info.forms.room?<CenterBooking room={asset} member={member} form={info.forms.room} done={row=>done(row,"")}/>:<>
          <p>권장 {asset.units}명 · 최대 {asset.center?.max_hours}시간</p>
          <button className="btn primary" type="button" onClick={()=>ask(true)}>공간 예약하기</button>
        </>}
      </>}
      {closed&&event?<><CatalogPhoto photo={event.photo}/><p>{requestTimes(event)}</p>
        {event.instructions&&<p>{event.instructions}</p>}<p>접수가 마감되었습니다.</p></>:!room&&
        <section className="application-page">
          <ApplyForm key={detail} info={{...info,kinds:[program?"visitor":"item"]}} selected={detail} organization={organization}
            member={member} loadSlots={load} send={body=>member?
              request<Receipt>("/applications","POST",body,member.csrf,undefined,"member"):
              post<Receipt>("submit",{...body,key:siteKey})} done={done}/>
        </section>}
    </section>:program?
      <Programs site={site} items={info.events} selected={day} onDay={select} open={viewDetail}/>:
      <section className="yc-facilities">
        <div className="yc-kind" role="group" aria-label="시설 이용 종류">
          <button type="button" aria-pressed={room} onClick={()=>choose("room")}>공간 예약</button>
          <button type="button" aria-pressed={!room} onClick={()=>choose("item")}>물품 대여</button>
        </div>
        <h2>{site} <span>{room?"공간":"물품"}</span></h2>
        {room&&<p>당일 예약이 가능합니다. 이용 전 키오스크에서 실제 방문 인원을 확인해 주세요.</p>}
        {assets.length===0?<p className="yc-empty">현재 이 지점에서 {room?"예약할 수 있는 공간":"대여할 수 있는 물품"}이 없습니다.</p>:
          assets.map(item=><button className="yc-row" key={item.id} type="button" onClick={()=>viewDetail(item.id)} disabled={item.rental_closed}>
            <CatalogPhoto photo={item.photo} small/>
            <span><strong>{item.name}</strong><small>{room?
              item.center?.category+" · 권장 "+item.units+"명 · 최대 "+item.center?.max_hours+"시간":
              item.rental_closed?"접수 중지":item.rental?"대여 가능 "+item.rental.available+"개":"보유 "+item.units+"개"}</small></span>
            <ChevronRight aria-hidden/>
          </button>)}
      </section>}
    {required&&<Modal title="회원 확인이 필요해요" close={()=>ask(false)}>
      <p>이 지점에서 가입이 확정된 회원만 공간을 이용할 수 있습니다. 만 14세 미만은 담당자가 법정대리인 동의를 확인한 후 예약할 수 있습니다.</p>
      {enter?<div className="yc-entry"><button type="button" className="btn primary" onClick={()=>enter("login")}>로그인</button>
        <button type="button" className="btn" onClick={()=>enter("signup")}>회원가입</button></div>:<Link className="btn primary" href="/" prefetch={false}>회원 로그인 및 가입</Link>}
    </Modal>}
  </div>;
}
