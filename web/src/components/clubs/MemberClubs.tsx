"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { request, stamp, textField, useResource } from "@/lib/api";
import { EmptyResults, PortalLoading, SearchBox, useDirectorySearch, useView } from "../member/Portal";
import { Modal } from "../Shared";
import type { Member } from "../member/Account";
import { ClubHeading, Empty, ListingRows, More, NoticeBody } from "./Shared";
import { attendance, decisions, type Listing, type MyClub, type Result } from "./types";

const ClubControl=dynamic(()=>import("./ClubControl"),{loading:()=> <PortalLoading/>});

export default function MemberClubs({member}:{member:Member}){
  const {value,change,query,offset,move,waiting}=useDirectorySearch();
  const [group,choose]=useState("all");
  const [selected,select]=useState("");
  const [view,navigate]=useView<"detail"|"list">("clubView","list",["list","detail"]);
  const current=view==="detail"?selected:"";
  function open(id:string){select(id);navigate(id?"detail":"list");}
  const [revision,update]=useState(0);
  const refresh=()=>update(n=>n+1);
  const result=useResource<Listing[]>(current?null:"/clubs?"+new URLSearchParams({offset:String(offset),group,search:query}),revision,0,"member");
  return <section className="club-area">
    {current?<MemberDetail key={current} path={"/clubs/"+current} csrf={member.csrf} back={()=>{open("");refresh();}}/>:<>
      <div className="club-line"><h2>동아리</h2>
        <button type="button" className="icon" aria-label="동아리 새로고침" onClick={refresh}><RefreshCw size={17}/></button>
      </div>
      <div className="portal-toolbar">
        <div className="portal-options" role="group" aria-label="동아리 유형">
          {Object.entries({all:"전체",joined:"내 동아리",recruiting:"모집 중"}).map(([key,label])=>
            <button type="button" key={key} aria-pressed={group===key} onClick={()=>{choose(key);move(0);}}>{label}</button>)}
        </div>
        <SearchBox value={value} update={change} placeholder="동아리명, 활동 분야 검색"/>
      </div>
      {waiting||!result.data?<PortalLoading error={result.error} retry={refresh}/>:<>
        {result.data.length?<ListingRows rows={result.data} open={open}/>:
          <EmptyResults icon="clubs" title={offset?"다음 동아리가 없어요":query?"검색 결과가 없어요":
            group==="joined"?"아직 가입한 동아리가 없어요":group==="recruiting"?"모집 중인 동아리가 없어요":"현재 운영 중인 동아리가 없어요"}>
            {(query||group!=="all")&&<button type="button" className="link" onClick={()=>{change("");move(0);choose("all");}}>전체 동아리 보기</button>}
          </EmptyResults>}
        <More count={result.data.length} offset={offset} step={100} move={move}/>
      </>}
    </>}
  </section>;
}

function MemberDetail({path,csrf,back}:{path:string;csrf:string;back:()=>void}){
  const [revision,update]=useState(0);
  const [offset,move]=useState(0);
  const [manage,managing]=useState(false);
  const [action,act]=useState<"join"|"cancel"|"leave"|null>(null);
  const [session,select]=useState("");
  const [message,notify]=useState("");
  const refresh=()=>update(n=>n+1);
  const close=()=>{act(null);select("");};
  const result=useResource<MyClub>(path+"?offset="+offset,revision,0,"member");
  const data=result.data;
  if(manage)return <ClubControl area="member" path={path} csrf={csrf} back={()=>{managing(false);refresh();}}/>;
  if(!data)return <><button className="link" type="button" onClick={back}>동아리 목록</button><PortalLoading error={result.error}/></>;
  const {club,role,applications}=data;
  const pending=applications.find(a=>a.state==="pending");
  const meeting=data.attendance?.find(m=>m.id===session);
  return <>
    <ClubHeading club={club} back={back} refresh={()=>{notify("");refresh();}}/>
    {data.manages&&<button className="btn" type="button" onClick={()=>{notify("");managing(true);}}>담당자 메뉴</button>}
    {message&&<p className="club-info" role="status">{message}</p>}
    <p className="club-prose">{club.description}</p>
    {club.target&&<p className="muted">참여 대상 · {club.target}</p>}
    {!role&&<>
      {pending?<div className="club-info" role="status"><b>가입 심사 중</b>
        <button type="button" className="link" onClick={()=>act("cancel")}>신청 취소</button></div>:
        club.recruiting&&<button type="button" className="btn primary" onClick={()=>act("join")}>가입 신청</button>}
      {applications.length>0&&<details className="club-details"><summary>내 가입 신청 내역</summary>
        {applications.map(a=><p key={a.id}>{stamp(a.submitted_at)} · {decisions[a.state]} {a.reason&&" · "+a.reason}</p>)}
      </details>}
    </>}
    {role&&<>
      <h3>활동 출석</h3>
      <p className="muted">담당자가 출석을 열면 새로고침한 뒤 네 자리 코드를 입력하세요.</p>
      {!data.attendance?.length?<Empty text="아직 등록된 활동이 없습니다."/>:data.attendance.map(row=>
        <div className="club-line club-row" key={row.id}>
          <div><strong>{row.title}</strong><small>{row.day}</small></div>
          {row.status?<b>{attendance[row.status]}</b>:row.closes_at?
            <button type="button" onClick={()=>select(row.id)} className="btn primary">출석 코드 입력</button>:<span className="muted">미확인</span>}
        </div>)}
      <details className="club-details"><summary>동아리원 {data.members?.length??0}명</summary>
        {data.members?.map((m,i)=><p key={i}>{m.name} · {m.role==="leader"?"회장":"회원"}</p>)}
      </details>
      <h3>동아리 소식</h3>
      {data.posts?.length?data.posts.map(n=><article key={n.id} className="club-row"><NoticeBody post={n}/></article>):<p className="muted">등록된 소식이 없습니다.</p>}
      <More count={data.posts?.length??0} offset={offset} step={20} move={move}/>
      <button type="button" className="link negative" onClick={()=>act("leave")}>동아리 탈퇴</button>
    </>}
    {action==="join"&&<Modal close={close} title="동아리 가입 신청" save="신청하기" onSave={async values=>{
      if(!values.has("consent"))throw Error("가입 심사를 위한 정보 제공에 동의해 주세요.");
      const motivation=textField(values,"motivation");
      if(motivation.length<10)throw Error("가입 동기를 10자 이상 입력해 주세요.");
      await request(path+"/join","POST",{motivation,consent:"club-join-v1"},csrf,undefined,"member");
      close();notify("");refresh();
    }}>
      <p>{club.name}</p>
      <label>가입 동기<textarea name="motivation" minLength={10} maxLength={500} rows={5} required placeholder="10~500자로 입력해 주세요."/></label>
      <label className="check"><input type="checkbox" required name="consent"/>가입 심사를 위해 이름과 가입 동기를 담당자에게 제공하는 데 동의합니다.</label>
    </Modal>}
    {(action==="leave"||action==="cancel")&&<Modal close={close} danger save={action==="leave"?"탈퇴":"신청 취소"}
      title={action==="leave"?"동아리에서 탈퇴할까요?":"가입 신청을 취소할까요?"} onSave={async()=>{
        const leave=action==="leave";
        if(!leave&&!pending)throw Error("신청 내역을 새로고침해 주세요.");
        await request(path+(leave?"/membership":"/applications/"+pending?.id),"DELETE",undefined,csrf,undefined,"member");
        close();notify(leave?"동아리에서 탈퇴했습니다.":"신청을 취소했습니다.");refresh();
      }}>
      <p>{club.name}</p>
      {action==="leave"&&<p>동아리 명단, 소식과 활동 출석에 접근할 수 없게 됩니다. 다시 가입하려면 새로 신청해야 합니다.</p>}
    </Modal>}
    {meeting&&<Modal title="동아리 출석" close={close} save="출석 확인" onSave={async values=>{
      const result=await request<{status:Result}>(path+"/sessions/"+meeting.id+"/check","POST",{code:textField(values,"code")},csrf,undefined,"member");
      close();notify(meeting.title+" · "+attendance[result.status]);refresh();
    }}>
      <p>{meeting.title} · {meeting.day}</p>
      <label>출석 코드<input name="code" inputMode="numeric" maxLength={4} pattern="[0-9]{4}" placeholder="숫자 4자리" autoComplete="off" required/></label>
    </Modal>}
  </>;
}
