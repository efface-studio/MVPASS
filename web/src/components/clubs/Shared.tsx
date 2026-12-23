import { ChevronLeft, ChevronRight, RefreshCw, UsersRound } from "lucide-react";
import { stamp, textField } from "@/lib/api";
import { Pill } from "../Shared";
import { categories, type Club, type Listing, type Notice } from "./types";

export function More({offset,count,step,move}:{offset:number;count:number;step:number;move:(n:number)=>void}){
  if(!offset&&count<step)return null;
  return <div className="club-pager">
    <button type="button" className="btn" disabled={!offset} onClick={()=>move(Math.max(0,offset-step))}><ChevronLeft size={15}/>이전</button>
    <span>{offset/step+1}페이지</span>
    <button type="button" className="btn" disabled={count<step} onClick={()=>move(offset+step)}>다음<ChevronRight size={15}/></button>
  </div>;
}

export function ListingRows({rows,open,staff=false}:{rows:Listing[];open:(id:string)=>void;staff?:boolean}){
  return <ul className="club-list">{rows.map(row=><li key={row.id}>
    <button type="button" className="club-choice" onClick={()=>open(row.id)}>
      <span>
        <span className="club-kicker">{row.field} · {row.member_count}명</span>
        <strong>{row.name}</strong>
        <span>{row.summary}</span>
        <small>{row.meeting_info}</small>
      </span>
      <span className="club-badges">
        {row.manages&&<Pill tone="info">담당자</Pill>}
        {row.pending>0&&<Pill tone="info">{staff?"가입 심사 "+row.pending+"건":"심사 중"}</Pill>}
        {!staff&&row.role?<Pill tone="good">{row.role==="leader"?"회장":"내 동아리"}</Pill>:
          <Pill tone={row.recruiting?"good":""}>{!row.active?"운영 중지":row.recruiting?"모집 중":"모집 마감"}</Pill>}
      </span>
      <ChevronRight size={20} aria-hidden/>
    </button>
  </li>)}</ul>;
}

export function Empty({text}:{text:string}){
  return <p className="club-empty"><UsersRound size={26} aria-hidden/>{text}</p>;
}

export function ClubHeading({club,back,refresh,returnLabel="동아리 목록"}:{club:Club;back:()=>void;refresh?:()=>void;returnLabel?:string}){
  return <header className="club-header">
    <div className="club-line">
      <button type="button" className="link" onClick={back}><ChevronLeft size={16}/>{returnLabel}</button>
      {refresh&&<button className="link" type="button" onClick={refresh}><RefreshCw size={14}/>새로고침</button>}
    </div>
    <div><h2>{club.name}</h2><Pill tone={club.recruiting?"good":""}>
      {!club.active?"운영 중지":club.recruiting?"모집 중":"모집 마감"}</Pill></div>
    <p>{club.field} · {club.meeting_info}</p>
  </header>;
}

export function ClubFields({club,staff}:{club?:Club;staff:boolean}){
  return <>
    {staff&&<>
      <label>동아리명<input name="name" defaultValue={club?.name} minLength={2} maxLength={40} placeholder="2~40자" required/></label>
      <label>활동 분야<input name="field" defaultValue={club?.field} placeholder="음악, 체육, 봉사 등" maxLength={40} required/></label>
    </>}
    <label>한 줄 소개<input name="summary" defaultValue={club?.summary} maxLength={120} required/></label>
    <label>동아리 소개<textarea name="description" defaultValue={club?.description} rows={4} maxLength={5000} required/></label>
    <label>모임 시간·장소<input name="meeting_info" defaultValue={club?.meeting_info} maxLength={200} required/></label>
    <label>참여 대상 (선택)<input name="target" defaultValue={club?.target} maxLength={100}/></label>
    {staff&&<>
      <label>목록 순서<input name="sort_order" type="number" min={0} max={99999} defaultValue={club?.sort_order??0} required/></label>
      <label className="check"><input name="active" type="checkbox" defaultChecked={club?.active??true}/>동아리 운영</label>
      {club&&<p className="muted">운영을 중지하면 회원 웹과 키오스크에서 숨기고 열린 출석 코드를 닫습니다.</p>}
    </>}
    <label className="check"><input name="recruiting" type="checkbox" defaultChecked={club?.recruiting??false}/>신규 가입 신청 받기</label>
  </>;
}

export function readClub(f:FormData,staff:boolean){
  return {
    ...(staff?{name:textField(f,"name"),field:textField(f,"field"),sort_order:Number(f.get("sort_order")),active:f.has("active")}:{}),
    summary:textField(f,"summary"),description:textField(f,"description"),meeting_info:textField(f,"meeting_info"),
    target:textField(f,"target"),recruiting:f.has("recruiting"),
  };
}

export function NoticeBody({post}:{post:Notice}){
  return <>
    <small>{categories[post.kind]} · {stamp(post.published_at)}</small>
    <h4>{post.title}</h4>
    <p className="club-prose">{post.body}</p>
  </>;
}
