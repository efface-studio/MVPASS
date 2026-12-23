"use client";

import Link from "next/link";
import {useCallback,useState} from "react";
import {ArrowLeft,ChevronRight,MapPin} from "lucide-react";
import {request,useResource} from "@/lib/api";
import {directoryTabs,hasModule,type DirectoryTab} from "@/lib/servicePolicy";
import {Loading} from "../Shared";
import {post} from "@/lib/portal";
import {requestTimes,type Intake,type Receipt} from "@/lib/applications";
import type {LoadSlots} from "@/lib/booking";
import type {Member} from "../member/Account";
import {ApplyForm} from "../ApplicationForm";
import {CatalogPhoto} from "../CatalogPhoto";
import {Modal} from "../Shared";
import {CenterBooking} from "./CenterBooking";
import {Programs} from "./Programs";

export type CenterTab=DirectoryTab;

function ReservationForm({member,asset,info,done}:Pick<Props,"info"|"done">&{member:Member;asset:Intake["resources"][number]}){
  const profile=useResource<{state?:"pending"|"incomplete";area?:string}>("/profile",0,0,"member");
  if(!profile.data)return <Loading error={profile.error}/>;
  if(profile.data.state==="pending")return <p>법정대리인 동의 확인이 끝나면 공간을 예약할 수 있습니다.</p>;
  if(profile.data.state==="incomplete")return <p>내 정보에서 실제 이용자 정보를 등록한 뒤 예약해 주세요.</p>;
  if(profile.data.area!==info.operations?.area)return <p>지점의 거주지 기준이 변경되었습니다. 내 정보에서 거주 여부를 다시 확인해 주세요.</p>;
  return info.forms.room?<CenterBooking room={asset} member={member} form={info.forms.room} done={row=>done(row,"")}/>:<p>현재 이 지점은 예약을 받지 않습니다.</p>;
}
type Props={
  info:Intake;site:string;organization:string;member?:Member;siteKey?:string;tab?:CenterTab;
  enter?:(start:"login"|"signup")=>void;
  done:(row:Receipt,code:string)=>void;
};

export function CenterCatalog({info,site,organization,member,siteKey,tab,enter,done}:Props){
  const tabs=directoryTabs(info);
  const [current,view]=useState<CenterTab>();
  const selected=tab??current??tabs[0]?.key;
  const [service,choose]=useState<"room"|"item">(info.kinds.includes("room")?"room":"item");
  const kind=selected==="room"||selected==="item"?selected:service;
  const direct=hasModule(info,"facility_visit");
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
    {!tab&&tabs.length>0&&<nav className="yc-tabs" aria-label="서비스">
      {tabs.map(({key,title})=><button type="button" key={key} onClick={()=>{view(key);open("");}} aria-pressed={selected===key}>{title}</button>)}
    </nav>}
    {asset||event?<section className="yc-detail">
      <button type="button" className="link" onClick={()=>viewDetail("")}><ArrowLeft size={17}/>{program?"프로그램 일정":room?"공간 목록":"물품 목록"}</button>
      <h2>{event?.name??asset?.name}</h2>
      <p><MapPin size={16} aria-hidden/>{site}{event?.location?" · "+event.location:""}</p>
      {asset&&room&&direct&&<>
        <CatalogPhoto photo={asset.photo}/>
        <p>{asset.center?.category} · 예약은 관리자 승인 없이 바로 확정됩니다.</p>
        {member?<ReservationForm asset={asset} member={member} info={info} done={done}/>:<>
          <p>권장 {asset.units}명 · 최대 {asset.center?.max_hours}시간</p>
          <button className="btn primary" type="button" onClick={()=>ask(true)}>공간 예약하기</button>
        </>}
      </>}
      {closed&&event?<><CatalogPhoto photo={event.photo}/><p>{requestTimes(event)}</p>
        {event.instructions&&<p>{event.instructions}</p>}<p>접수가 마감되었습니다.</p></>:(!room||!direct)&&
        <section className="application-page">
          <ApplyForm key={detail} info={{...info,kinds:[program?"visitor":kind]}} selected={detail} organization={organization}
            member={member} loadSlots={load} send={body=>member?
              request<Receipt>("/applications","POST",body,member.csrf,undefined,"member"):
              post<Receipt>("submit",{...body,key:siteKey})} done={done}/>
        </section>}
    </section>:program?
      hasModule(info,"program_calendar")?<Programs site={site} items={info.events} selected={day} onDay={select} open={viewDetail}/>:
      <section className="yc-programs">
        <h2>{site} {info.operations?.program_title}</h2>
        {info.events.length?info.events.map(entry=><button key={entry.id} className="yc-row" type="button" onClick={()=>viewDetail(entry.id)}>
          <CatalogPhoto photo={entry.photo} small/><span><strong>{entry.name}</strong><small>{requestTimes(entry)}</small></span><ChevronRight aria-hidden/>
        </button>):<p className="yc-empty">신청 가능한 일정이 없습니다.</p>}
      </section>:
      <section className="yc-facilities">
        {selected==="facilities"&&info.kinds.includes("room")&&info.kinds.includes("item")&&<div className="yc-kind" role="group" aria-label="시설 이용 종류">
          <button type="button" aria-pressed={room} onClick={()=>choose("room")}>{info.operations?.room_title}</button>
          <button type="button" aria-pressed={!room} onClick={()=>choose("item")}>{info.operations?.equipment_title}</button>
        </div>}
        <h2>{site} <span>{room?"공간":"물품"}</span></h2>
        {room&&direct&&<p>{info.operations?.same_day?"당일 예약이 가능합니다. ":""}이용 전 키오스크에서 실제 방문 인원을 확인해 주세요.</p>}
        {assets.length===0?<p className="yc-empty">현재 이 지점에서 {room?"예약할 수 있는 공간":"대여할 수 있는 물품"}이 없습니다.</p>:
          assets.map(item=><button className="yc-row" key={item.id} type="button" onClick={()=>viewDetail(item.id)} disabled={item.rental_closed}>
            <CatalogPhoto photo={item.photo} small/>
            <span><strong>{item.name}</strong><small>{room? (direct&&item.center?item.center.category+" · 권장 "+item.units+"명 · 최대 "+item.center.max_hours+"시간":"정원 "+item.units+"명"):
              item.rental_closed?"접수 중지":item.rental?"대여 가능 "+item.rental.available+"개":"보유 "+item.units+"개"}</small></span>
            <ChevronRight aria-hidden/>
          </button>)}
      </section>}
    {required&&<Modal title="회원 확인이 필요해요" close={()=>ask(false)}>
      <p>이 지점에서 가입이 확정된 회원만 공간을 이용할 수 있습니다. 만 {info.operations?.guardian_age}세 미만은 담당자가 법정대리인 동의를 확인한 후 예약할 수 있습니다.</p>
      {enter?<div className="yc-entry"><button type="button" className="btn primary" onClick={()=>enter("login")}>로그인</button>
        <button type="button" className="btn" onClick={()=>enter("signup")}>회원가입</button></div>:<Link className="btn primary" href="/" prefetch={false}>회원 로그인 및 가입</Link>}
    </Modal>}
  </div>;
}
