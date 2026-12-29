"use client";

import dynamic from "next/dynamic";
import {useRouter} from "next/navigation";
import {useEffect,useState} from "react";
import {ArrowLeft, MapPin,UserRound} from "lucide-react";
import {errorText,useResource} from "@/lib/api";
import {applicationStatus,consentVersion,type Asset,type Catalog,type Receipt} from "@/lib/applications";
import {post} from "@/lib/portal";
import {memberRead} from "@/lib/memberLoad";
import {selectForLogin,type MemberSelection} from "@/lib/memberSelection";
import {Account,type Member} from "../member/Account";
import {History} from "../member/History";
import {Promotions} from "../member/Promotions";
import {MemberHeader} from "../member/MemberHeader";
import {AccessLayout, BranchLabel, EmptyResults, PortalLoading, PortalWelcome, ServiceButton, useView, type PortalHome} from "../member/Portal";
import {ReceiptFacts} from "../ApplicationForm";
import {Modal} from "../Shared";
import {Picker} from "../Picker";
import {directoryTabs,hasModule} from "@/lib/servicePolicy";
import {CenterCatalog,type CenterTab} from "./CenterCatalog";
import {MemberInfo} from "./MemberInfo";

const Clubs=dynamic(()=>import("../clubs/MemberClubs"),{loading:()=> <PortalLoading/>});
type Site=PortalHome["sites"][number];
type Center=PortalHome;
type Mode="login"|"signup";
type BeginLogin=(mode:Mode,asset?:Asset)=>void;
type Tab=CenterTab|"history"|"clubs"|"info";
const labels={history:"신청 내역",clubs:"동아리",info:"내 정보"};

function BranchDirectory({site,center,enter}:{site:Site;center:Center;enter?:BeginLogin}){
  const router=useRouter();
  const [catalog,show]=useState<Catalog>();
  const [issue,fail]=useState<{message:string;reload?:boolean}>();
  const [revision,update]=useState(0);
  function retry(){fail(undefined);update(n=>n+1);}
  useEffect(()=>{
    const abort=new AbortController();
    memberRead(abort.signal,signal=>post<Catalog>("catalog",{key:site.key},signal)).then(data=>{
      if(abort.signal.aborted)return;
      if(!data?.modules?.length||data.consent!==consentVersion||data.retention_days!==30)fail({message:"서비스 설정이 변경되었습니다. 페이지를 다시 열어 주세요.",reload:true});
      else show(data);
    },e=>{if(!abort.signal.aborted)fail({message:errorText(e)});});
    return ()=>abort.abort();
  },[site.key,revision]);
  if(!catalog)return <PortalLoading error={issue?.message} retry={issue?.reload?undefined:retry}/>;
  return <CenterCatalog info={catalog} signup={center.signup} site={site.name} organization={center.name} siteKey={site.key} enter={enter}
    done={(_,secret)=>router.push("/apply#"+site.key+"/"+secret)}/>;
}

export function CenterHome({home,login}:{home:Center;login?:(member:Member,selection?:MemberSelection)=>void}){
  // Once the signup form has unmounted, history must return to a fresh login.
  const [mode,set]=useView<Mode|"home">("guestView","home",home.signup===false?["login","home"]:["login","signup","home"],{signup:"login"});
  const [selected,choose]=useState("");
  const [selection,remember]=useState<MemberSelection>();
  const site=home.sites.find(s=>s.key===selected)??home.sites[0];
  function begin(mode:Mode,asset?:Asset){
    remember(selectForLogin(site?.id,asset));
    set(mode);
  }
  if(mode!=="home"&&login)return <AccessLayout home={home}>
    <button type="button" className="link access-home" onClick={()=>{remember(undefined);set("home",true);}}><ArrowLeft size={18}/>홈으로</button>
    <Account slug={home.slug} organization={home.name} signup={home.signup} branch={site?.id} start={mode} selection={selection} enter={person=>login(person,selection)}/>
  </AccessLayout>;
  return <div className="yc-main">
    <PortalWelcome home={home}>
      {login&&<div className="yc-entry">
        <button className="btn primary" type="button" onClick={()=>begin("login")}>회원 로그인</button>
        {home.signup!==false&&<button className="btn" type="button" onClick={()=>begin("signup")}>{home.operations?.signup_title??"회원가입"}</button>}
      </div>}
    </PortalWelcome>
    {site&&<div className="portal-branch">
      {home.sites.length>1?<><Picker label={"이용 지점 · "+site.name} value={site.key} onChange={choose}
        prefix={<MapPin size={17} aria-hidden/>} options={home.sites.map(s=>({value:s.key,label:s.name}))}/>
        {site.location&&<span>{site.location}</span>}</>:<BranchLabel site={site.name} location={site.location}/>}
    </div>}
    {site?<BranchDirectory key={site.key} site={site} center={home} enter={login?begin:undefined}/>:
      <EmptyResults icon="history" title={login?"회원 로그인 후 이용할 수 있습니다":"현재 공개된 서비스가 없습니다"} description={login?"가입한 지점의 시설과 프로그램을 확인해 보세요.":"안내를 받으신 지점에 문의해 주세요."}/>}
    {login&&home.signup!==false&&hasModule(home,"kiosk_join")&&<p className="yc-help">휴대전화가 없어도 가입을 받는 지점의 키오스크에서 회원가입을 할 수 있어요.</p>}
  </div>;
}

// A returning session may have a different catalog even if the outer tab is
// still "facilities". Keep unrelated QR, club and staff settings out of the key.
function catalogScope(member:Member){
  const rules=member.operations;
  return JSON.stringify([member.site_id,member.kinds,
    hasModule(member,"facility_home"),hasModule(member,"program_calendar"),
    hasModule(member,"facility_visit"),hasModule(member,"facility_party"),
    rules?.room_title,rules?.equipment_title,rules?.program_title,rules?.area,
    rules?.weekly,rules?.advance_days,rules?.interval,rules?.facility_intervals,rules?.same_day,rules?.notice,
    rules?.cutoff,rules?.cancel_notice,rules?.release_minutes,rules?.party_limit]);
}

function MemberCatalog({member,organization,tab,pending,consumed,done}:{
  member:Member;organization:string;tab:CenterTab;pending?:MemberSelection;
  consumed:()=>void;done:(row:Receipt)=>void;
}){
  const {data,error,retry}=useResource<Catalog>("/catalog",0,0,"member");
  if(!data)return <PortalLoading error={error} retry={retry}/>;
  return <CenterCatalog key={tab} tab={tab} pending={pending} consumed={consumed}
    info={data} site={member.site} organization={organization} member={member} done={done}/>;
}

export function CenterWorkspace({member,organization,exit,selection}:{
  member:Member;organization:string;exit:()=>void;selection?:MemberSelection;
}){
  const [pending,resume]=useState(selection);
  const directory=directoryTabs(member);
  const profile=hasModule(member,"member_profile");

  const [revision,update]=useState(0);
  const [result,show]=useState<Receipt>();

  const refresh=()=>update(n=>n+1);
  const services:{key:Tab;title:string}[]=[...directory];
  const history=member.history_kinds??member.kinds;
  if(history.length)services.push({key:"history",title:labels.history});
  if(member.clubs)services.push({key:"clubs",title:labels.clubs});
  const sameBranch=pending && member.site_id===pending.site;
  const destination=sameBranch && member.kinds.includes(pending.kind)
    ? directory.find(({key})=>key==="facilities"||key===pending.kind)?.key:undefined;
  const [tab,select]=useView<Tab>("services",destination??services[0]?.key??(profile?"info":"history"),[...services.map(s=>s.key),...(profile?["info" as const]:[])]);
  const direct=hasModule(member,"facility_visit")&&result?.kind==="room";
  function navigate(next:Tab){resume(undefined);select(next);}
  function done(row:Receipt){
    refresh();navigate("history");show(row);
  }
  return <div className="yc-main">
    <MemberHeader member={member} organization={organization} exit={exit}>
      {profile&&<button className="link" type="button" aria-pressed={tab==="info"} onClick={()=>navigate("info")}><UserRound size={16} aria-hidden/>내 정보</button>}
    </MemberHeader>
    {member.history_kinds?.includes("visitor")&&<Promotions member={member} revision={revision} refresh={refresh}/>}
    {services.length>0&&<nav className="yc-tabs" aria-label="회원 서비스">{services.map(({key,title})=>
      <ServiceButton key={key} title={title} pressed={key===tab} open={()=>navigate(key)}
        service={key==="facilities"?"room":key==="programs"?"visitor":key==="info"?"login":key}/>)}</nav>}
    {pending&&!destination&&<p role="status" className="notice">
      {sameBranch?"현재 이 지점은 선택한 서비스의 신청을 받지 않아요.":"선택한 곳과 가입한 지점이 달라요. 가입한 지점에서 이용할 항목을 선택해 주세요."}
    </p>}
    {tab==="info"?<MemberInfo member={member} organization={organization} exit={exit}/>:
      tab==="history"?history.length?<History key={history.join()} member={member} revision={revision} refresh={refresh}/>:
        !member.qr&&<EmptyResults icon="login" title="현재 이용 가능한 서비스가 없어요" description="이용할 수 있는 서비스는 소속 지점에 문의해 주세요."/>:
      tab==="clubs"?<Clubs member={member}/>:
      <MemberCatalog key={catalogScope(member)} tab={tab} pending={tab===destination?pending:undefined}
        consumed={()=>resume(undefined)} organization={organization} member={member} done={done}/>}
    {result&&history.includes(result.kind)&&<Modal title={direct?"공간 예약 확정":applicationStatus(result)} close={()=>show(undefined)}>
      <p>{member.site}</p>
      {direct&&<p>예약 시작 후 {member.operations?.release_minutes}분 안에 키오스크에서 방문을 등록하세요. 취소는 신청 내역에서 할 수 있어요.</p>}
      <ReceiptFacts entry={result}/>
    </Modal>}
  </div>;
}
