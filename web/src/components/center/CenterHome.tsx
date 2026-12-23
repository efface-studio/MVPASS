"use client";

import dynamic from "next/dynamic";
import {useRouter} from "next/navigation";
import {useEffect,useState} from "react";
import {ArrowLeft,LogOut,MapPin,UserRound} from "lucide-react";
import {errorText,request,useResource} from "@/lib/api";
import {applicationStatus,consentVersion,type Catalog,type Receipt} from "@/lib/applications";
import {post} from "@/lib/portal";
import {Account,type Member} from "../member/Account";
import {History} from "../member/Workspace";
import {MemberPass} from "../member/MemberPass";
import {ReceiptFacts} from "../ApplicationForm";
import {Loading,Modal} from "../Shared";
import {Picker} from "../Picker";
import {CenterCatalog,type CenterTab} from "./CenterCatalog";
import {MemberInfo} from "./MemberInfo";

const Clubs=dynamic(()=>import("../clubs/MemberClubs"),{loading:()=> <Loading/>});
type Site={name:string;location:string;key:string;id?:string};
type Center={name:string;slug:string;sites:Site[]};
type Mode="login"|"signup";
type Tab=CenterTab|"history"|"clubs"|"info";
const tabs:Record<Tab,string>={facilities:"시설 이용",programs:"프로그램",history:"신청 내역",clubs:"동아리",info:"내 정보"};

function BranchDirectory({site,center,enter}:{site:Site;center:Center;enter:(m:Mode)=>void}){
  const router=useRouter();
  const [catalog,show]=useState<Catalog>();
  const [error,fail]=useState("");
  useEffect(()=>{
    const abort=new AbortController();
    post<Catalog>("catalog",{key:site.key},abort.signal).then(data=>{
      if(abort.signal.aborted)return;
      if(!data.youth_center||data.consent!==consentVersion||data.retention_days!==30)fail("서비스 설정이 변경되었습니다. 페이지를 다시 열어 주세요.");
      else show(data);
    },e=>{if(!abort.signal.aborted)fail(errorText(e));});
    return ()=>abort.abort();
  },[site.key]);
  if(!catalog)return <Loading error={error}/>;
  return <CenterCatalog info={catalog} site={site.name} organization={center.name} siteKey={site.key} enter={enter}
    done={(_,secret)=>router.push("/apply#"+site.key+"/"+secret)}/>;
}

export function CenterHome({home,login}:{home:Center;login:(member:Member)=>void}){
  const [mode,set]=useState<Mode>();
  const [selected,choose]=useState("");
  const site=home.sites.find(s=>s.key===selected)??home.sites[0];
  function enter(next:Mode){
    set(next);window.scrollTo({top:0});
  }
  if(mode)return <div className="yc-signin">
    <button type="button" className="link" onClick={()=>{set(undefined);window.scrollTo({top:0});}}><ArrowLeft size={18}/>센터 홈</button>
    <Account slug={home.slug} organization={home.name} branch={site?.id} start={mode} enter={login}/>
  </div>;
  return <div className="yc-main">
    <div className="yc-heading">
      {site&&<div className="yc-branch">
        {home.sites.length>1?<Picker label="이용 지점" value={site.key} onChange={choose}
          options={home.sites.map(s=>({value:s.key,label:s.name}))}/>:<strong><MapPin size={17} aria-hidden/>{site.name}</strong>}
        {site.location&&<small>{site.location}</small>}
      </div>}
      <div className="yc-entry">
        <button className="btn primary" type="button" onClick={()=>enter("login")}>회원 로그인</button>
        <button className="btn" type="button" onClick={()=>enter("signup")}>회원가입</button>
      </div>
    </div>
    {site?<BranchDirectory key={site.key} site={site} center={home} enter={enter}/>:<p className="yc-empty">가입한 지점의 시설과 프로그램은 로그인 후 확인할 수 있습니다.</p>}
    <p className="yc-help">휴대전화가 없으신가요? 현장 키오스크에서도 가입하고 회원번호로 공간을 이용할 수 있어요.</p>
  </div>;
}

export function CenterWorkspace({member,organization,exit}:{member:Member;organization:string;exit:()=>void}){
  const [tab,select]=useState<Tab>(member.kinds.length?"facilities":"history");
  const [revision,update]=useState(0);
  const [result,show]=useState<Receipt>();
  const [logout,ask]=useState(false);
  const refresh=()=>update(n=>n+1);
  const services:Tab[]=[];
  if(member.kinds.length)services.push("facilities","programs");
  services.push("history");
  if(member.clubs)services.push("clubs");
  const catalog=useResource<Catalog>(member.kinds.length?"/catalog":null,revision,0,"member");
  function navigate(next:Tab){select(next);window.scrollTo({top:0});}
  function done(row:Receipt){
    refresh();navigate("history");show(row);
  }
  return <div className="yc-main">
    <div className="yc-heading">
      <div className="yc-branch"><strong><MapPin size={17} aria-hidden/>{member.site}</strong><small>{member.name} 님</small></div>
      <div className="yc-entry">
        <button className="link" type="button" aria-pressed={tab==="info"} onClick={()=>navigate("info")}><UserRound size={16}/>내 정보</button>
        <button className="link" type="button" onClick={()=>ask(true)}><LogOut size={16}/>로그아웃</button>
      </div>
    </div>
    <nav className="yc-tabs" aria-label="회원 서비스">{services.map(t=>
      <button type="button" key={t} aria-pressed={t===tab} onClick={()=>select(t)}>{tabs[t]}</button>)}</nav>
    {tab==="info"?<MemberInfo member={member} exit={exit}/>:
      tab==="history"?<History member={member} revision={revision} refresh={refresh}/>:
      tab==="clubs"?<Clubs member={member}/>:
      catalog.data?<CenterCatalog key={tab} tab={tab} info={catalog.data} site={member.site} organization={organization} member={member} done={done}/>:
      <Loading error={catalog.error}/>}
    {result&&<Modal title={result.kind==="room"?"공간 예약 확정":applicationStatus(result)} close={()=>show(undefined)}>
      <p>{member.site}</p>
      {result.kind==="room"&&<p>예약 시작 후 10분 안에 키오스크에서 방문을 등록하세요. 취소는 신청 내역에서 할 수 있어요.</p>}
      <ReceiptFacts entry={result}/>
    </Modal>}
    {member.qr&&tab!=="info"&&<MemberPass member={member}/>}
    {logout&&<Modal title="로그아웃할까요?" close={()=>ask(false)} save="로그아웃" onSave={async()=>{
      await request("/logout","POST",{},member.csrf,undefined,"member");exit();
    }}><p>이 브라우저에서 발급한 QR도 함께 만료됩니다.</p></Modal>}
  </div>;
}
