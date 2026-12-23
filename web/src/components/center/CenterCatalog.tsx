"use client";

import Link from "next/link";
import {useCallback,useEffect,useEffectEvent,useLayoutEffect,useRef,useState} from "react";
import {ArrowLeft,ChevronRight,MapPin} from "lucide-react";
import {request,useResource} from "@/lib/api";
import {directoryTabs,hasModule,type DirectoryTab} from "@/lib/servicePolicy";
import {EmptyResults, Guide, PortalLoading, SearchBox, ServiceIcon, serviceName, useView} from "../member/Portal";
import {post} from "@/lib/portal";
import {currentSelection,type MemberSelection} from "@/lib/memberSelection";
import {unavailable} from "../ResourceNotice";
import {available,requestTimes,type Intake,type Receipt} from "@/lib/applications";
import type {LoadSlots} from "@/lib/booking";
import type {Member} from "../member/Account";
import {ApplyForm} from "../ApplicationForm";
import {CatalogPhoto} from "../CatalogPhoto";
import {Modal} from "../Shared";
import {CenterBooking} from "./CenterBooking";
import {useServiceTime} from "../useServiceTime";
import {Programs,programClosed,type ProgramView} from "./Programs";

export type CenterTab=DirectoryTab;

function ReservationForm({member,asset,info,done}:Pick<Props,"info"|"done">&{member:Member;asset:Intake["resources"][number]}){
  const profile=useResource<{state?:"pending"|"incomplete";area?:string}>("/profile",0,0,"member");
  if(!profile.data)return <PortalLoading error={profile.error} retry={profile.retry}/>;
  if(profile.data.state==="pending")return <p>법정대리인 동의 확인이 끝나면 공간을 예약할 수 있습니다.</p>;
  if(profile.data.state==="incomplete")return <p>내 정보에서 실제 이용자 정보를 등록한 뒤 예약해 주세요.</p>;
  if(profile.data.area!==info.operations?.area)return <p>지점의 거주지 기준이 변경되었습니다. 내 정보에서 거주 여부를 다시 확인해 주세요.</p>;
  return info.forms.room?<CenterBooking room={asset} member={member} form={info.forms.room} done={row=>done(row,"")}/>:<p>현재 이 지점은 예약을 받지 않습니다.</p>;
}
type Props={
  info:Intake;site:string;organization:string;member?:Member;siteKey?:string;tab?:CenterTab;signup?:boolean;
  enter?:(start:"login"|"signup",asset?:Intake["resources"][number])=>void;
  pending?:MemberSelection;consumed?:()=>void;
  done:(row:Receipt,code:string)=>void;
};

export function CenterCatalog({info,site,organization,member,siteKey,tab,enter,done,signup,pending,consumed}:Props){
  const tabs=directoryTabs(info);
  const preferred=tabs.find(({key})=>key==="facilities"?available(info,"room")||available(info,"item"):
    available(info,key==="programs"?"visitor":key))??tabs[0];
  const [current,view]=useView<CenterTab>("publicTab",preferred?.key??"facilities",tabs.map(item=>item.key));
  const selected=tab??current;
  const [service,choose]=useState<"room"|"item">(!info.kinds.includes("room")||(!available(info,"room")&&available(info,"item"))?"item":"room");
  const kind=selected==="room"||selected==="item"?selected:service;
  const direct=hasModule(info,"facility_visit");
  const [subject,open]=useState("");
  const [page,navigate]=useView<"list"|"detail">(member?"memberDirectoryView":"directoryView","list",["list","detail"]);
  const detail=page==="detail"?subject:"";
  const [query,search]=useState("");
  const [schedule,show]=useState<ProgramView>({list:false,openOnly:false});
  const [required,ask]=useState(false);
  const [resumeNotice,notify]=useState("");
  const program=selected==="programs";
  const room=!program&&kind==="room";
  const event=program?info.events.find(item=>item.id===detail):undefined;
  const assets=info.resources.filter(item=>item.kind===kind);
  const match=query.trim().toLowerCase();
  const results=assets.filter(item=>[item.name,item.center?.category].join(" ").toLowerCase().includes(match));
  const asset=program?undefined:assets.find(item=>item.id===detail);
  const needsLogin=asset&&!member&&!!enter&&!(room&&direct)&&
    (asset.rental?.members_only||asset.conditions?.audience==="members"||
      (asset.conditions?.channels?.includes("member")&&!asset.conditions.channels.includes("public")));
  const unavailableForMember=needsLogin?unavailable(asset,true,"member"):"";
  const clock=useServiceTime(program?info.events.map(item=>item.ends):[],program);
  const closed=event&&programClosed(event,clock);
  const load=useCallback<LoadSlots>((data,signal)=>member?
    request("/slots","POST",data,member.csrf,signal,"member"):post("slots",{...data,key:siteKey},signal),[member,siteKey]);
  function viewDetail(id:string){
    notify("");open(id);
    navigate(id?"detail":"list",!id,false);
  }
  const catalog=useRef<HTMLDivElement>(null);
  const previous=useRef<string|undefined>(undefined);
  const viewed=asset?.id??event?.id;
  useLayoutEffect(()=>{
    // A login redirect may reopen a detail after an asynchronous render.
    // Focus only the committed view, and return to that row when going back.
    const root=catalog.current;
    const last=previous.current;
    previous.current=viewed;
    if(!root)return;
    if(viewed){
      root.scrollIntoView({block:"start"});
      root.querySelector<HTMLElement>(".yc-detail h2")?.focus({preventScroll:true});
    }else if(last){
      const row=root.querySelector<HTMLButtonElement>(`button[data-choice="${CSS.escape(last)}"]:enabled`);
      row?.focus({preventScroll:true});
      row?.scrollIntoView({block:"nearest"});
    }
  },[viewed]);
  const restore=useEffectEvent(()=>{
    const choice=currentSelection(pending);
    consumed?.();
    if(!choice||!member||member.site_id!==choice.site)return;
    const match=info.resources.find(a=>a.id===choice.id&&a.kind===choice.kind);
    if(!match||!info.kinds.includes(choice.kind)||!info.forms[choice.kind]||
       (choice.kind==="room"&&direct&&!match.center)){
      notify("지금은 선택한 항목을 신청할 수 없어요. 다른 항목을 선택해 주세요.");
      return;
    }
    choose(choice.kind);
    const reason=unavailable(match,true,"member");
    if(reason){notify(reason);return;}
    viewDetail(choice.id);
  });
  useEffect(()=>{
    if(!pending)return;
    const frame=requestAnimationFrame(()=>restore());
    return ()=>cancelAnimationFrame(frame);
  },[pending]);
  if(!tabs.length)return <EmptyResults icon="history" title="현재 신청 가능한 서비스가 없어요" description="이용 방법은 지점에 문의해 주세요."/>;
  return <div className="yc-catalog" ref={catalog}>
    {!tab&&tabs.length>0&&<nav className="yc-tabs" aria-label="서비스">
      {tabs.map(({key,title})=><button type="button" key={key} onClick={()=>{view(key,false,false);open("");search("");notify("");}} aria-pressed={selected===key}>
        <ServiceIcon service={key==="facilities"?"room":key==="programs"?"visitor":key} size={44}/>{title}</button>)}
    </nav>}
    {resumeNotice&&<p className="notice" role="status">{resumeNotice}</p>}
    {asset||event?<section className="yc-detail">
      <button type="button" className="link" onClick={()=>viewDetail("")}><ArrowLeft size={17}/>{program?serviceName("visitor",info)+" 일정":room?"공간 목록":"물품 목록"}</button>
      {asset&&member?<header className="yc-selection">
        {asset.photo?<CatalogPhoto photo={asset.photo} small/>:<ServiceIcon service={asset.kind} size={56}/>}
        <div>
          <h2 tabIndex={-1}>{asset.name}</h2>
          <p><MapPin size={14} aria-hidden/>{site}</p>
          {room&&direct&&asset.center&&<p>{asset.center.category} · 권장 {asset.units}명 · 최대 {asset.center.max_hours}시간</p>}
        </div>
      </header>:<>
        <h2 tabIndex={-1}>{event?.name??asset?.name}</h2>
        <p><MapPin size={16} aria-hidden/>{site}{event?.location?" · "+event.location:""}</p>
      </>}
      {asset&&room&&direct&&<>
        {member?<ReservationForm asset={asset} member={member} info={info} done={done}/>:<>
          <CatalogPhoto photo={asset.photo}/>
          <p>{asset.center?.category} · 예약은 관리자 승인 없이 바로 확정됩니다.</p>
          <p>권장 {asset.units}명 · 최대 {asset.center?.max_hours}시간</p>
          <button className="btn primary" type="button" onClick={()=>ask(true)}>공간 예약하기</button>
        </>}
      </>}
      {needsLogin&&asset?<><CatalogPhoto photo={asset.photo}/>
        {asset.conditions?.instructions&&<p>{asset.conditions.instructions}</p>}
        {unavailableForMember?<p role="status">{unavailableForMember}</p>:<>
          <p>이 지점의 회원만 신청할 수 있어요.</p>
          <button type="button" className="btn primary" onClick={()=>ask(true)}>{room?"공간 예약하기":"물품 대여하기"}</button>
        </>}
      </>:closed&&event?<><CatalogPhoto photo={event.photo}/><p>{requestTimes(event)}</p>
        {event.instructions&&<p>{event.instructions}</p>}<p>접수가 마감되었습니다.</p></>:(!room||!direct)&&
        <section className="application-page">
          <ApplyForm key={detail} info={{...info,kinds:[program?"visitor":kind]}} selected={detail} organization={organization}
            member={member} loadSlots={load} send={body=>member?
              request<Receipt>("/applications","POST",body,member.csrf,undefined,"member"):
              post<Receipt>("submit",{...body,key:siteKey})} done={done}/>
        </section>}
    </section>:program?
      <Programs site={site} items={info.events} view={schedule} change={show} open={viewDetail} clock={clock}
        calendar={hasModule(info,"program_calendar")} query={query} search={search} title={serviceName("visitor",info)}/>:
      <section className="yc-facilities" aria-label={serviceName(kind,info)}>
        <div className="portal-toolbar">
          {selected==="facilities"&&info.kinds.includes("room")&&info.kinds.includes("item")?
            <div className="yc-kind portal-options" role="group" aria-label="시설 이용 종류">
              {(["room","item"] as const).map(k=><button key={k} type="button" aria-pressed={k===kind}
                onClick={()=>{choose(k);search("");notify("");}}>{serviceName(k,info)}</button>)}
            </div>:<h2>{serviceName(kind,info)} <span>{assets.length}</span></h2>}
          {!!assets.length&&<SearchBox value={query} update={search} placeholder={room?"공간 이름, 유형 검색":"물품 이름 검색"}/>}
        </div>
        {!results.length?<EmptyResults icon={kind} title={match?"검색 결과가 없어요":room?"지금 예약할 수 있는 공간이 없어요":"지금 대여할 수 있는 물품이 없어요"}
          description={!match?"지점에서 접수를 시작하면 여기에 표시됩니다.":undefined}>
          {match&&<button type="button" className="link" onClick={()=>search("")}>{room?"모든 공간 보기":"모든 물품 보기"}</button>}
        </EmptyResults>:<div className="yc-list">
          {results.map(item=><button className="yc-row" key={item.id} data-choice={item.id} type="button" onClick={()=>viewDetail(item.id)} disabled={item.rental_closed}>
            {item.photo?<CatalogPhoto photo={item.photo} small/>:<ServiceIcon service={kind}/>}
            <span><strong>{item.name}</strong><small>{room? (direct&&item.center?item.center.category+" · 권장 "+item.units+"명 · 최대 "+item.center.max_hours+"시간":"정원 "+item.units+"명"):
              item.rental_closed?"접수 중지":item.rental?(item.rental.mode==="scheduled"?"예약 대여 · 최대 ":"대여 가능 ")+item.rental.available+"개"+(item.rental.members_only?" · 회원 전용":""):"보유 "+item.units+"개"}</small></span>
            <ChevronRight size={18} aria-hidden/>
          </button>)}
        </div>}
        {room&&direct&&info.operations&&<Guide title="공간 예약과 이용 방법">
          <p>회원으로 로그인한 뒤 공간과 시간을 선택하면 바로 예약이 확정됩니다.</p>
          <p>{info.operations.same_day?"당일 예약이 가능합니다. ":""}예약 시작 후 {info.operations.release_minutes}분 안에 키오스크에서 실제 방문 인원을 확인해 주세요.</p>
        </Guide>}
      </section>}
    {required&&<Modal title="회원 확인이 필요해요" close={()=>ask(false)}>
      <p>이 지점에서 가입이 확정된 회원만 {room?"공간을 예약":"물품을 대여"}할 수 있습니다.
        {hasModule(info,"member_profile")&&info.operations&&` 만 ${info.operations.guardian_age}세 미만은 담당자가 법정대리인 동의를 확인한 후 신청할 수 있습니다.`}</p>
      {enter?<div className="yc-entry"><button type="button" className="btn primary" onClick={()=>enter("login",asset)}>로그인</button>
        {signup!==false&&<button type="button" className="btn" onClick={()=>enter("signup",asset)}>회원가입</button>}</div>:<Link className="btn primary" href="/" prefetch={false}>회원 로그인</Link>}
    </Modal>}
  </div>;
}
