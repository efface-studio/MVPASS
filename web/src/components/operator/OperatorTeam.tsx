import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight, History, Pencil, RotateCcw, ScanFace, Search, UserPlus } from "lucide-react";
import { query, useResource } from "@/lib/api";
import { Pill } from "../Shared";
import { Picker } from "../Picker";
import { RecordGrid, useGridOrder, type Column } from "../desk/RecordGrid";
import { RecordIdentity } from "../desk/RecordIdentity";
import { OperatorAccount, roles, states, type TeamMember } from "./OperatorAccount";
import { blanks } from "./AccountFilters";
import { updated, type WorkspaceProps } from "./options";

interface Team { items: TeamMember[]; total:number; can_manage:boolean }
type TeamProps=WorkspaceProps & { onSaved:(msg:string)=>void; heading:(actions?:ReactNode)=>ReactNode };
const accountHref="#account";
const options=(labels:Record<string,string>)=>Object.entries(labels).map(([value,label])=>({value,label}));
const shortTime=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul",month:"2-digit",day:"2-digit",
  hour:"2-digit",minute:"2-digit",hour12:false});
function lastLogin(member:TeamMember) {
  if(!member.last_login) return "기록 없음";
  const date=new Date(member.last_login);
  const parts=shortTime.formatToParts(date);
  const value=(part:string)=>parts.find(p=>p.type===part)?.value;
  return <time dateTime={member.last_login} title={updated(member.last_login)}>
    {value("month")}.{value("day")} {value("hour")}:{value("minute")}
  </time>;
}
const status=(m:TeamMember)=><Pill tone={m.status==="active"?"good":"warn"}>{states[m.status]}</Pill>;
const connections=(m:TeamMember)=>m.sessions?m.sessions.toLocaleString()+"대":"미접속";
const due=(m:TeamMember)=><>{m.review_due ?? "미지정"}{m.due&&<small className="negative">검토 필요</small>}</>;
const columns:Column<TeamMember>[]=[
  {key:"login",title:"아이디",width:"27%",render:m=><><strong>{m.login}</strong>{m.self && <small>내 계정</small>}</>},
  {key:"role",title:"권한",render:m=>roles[m.role]},
  {key:"status",title:"계정 상태",render:status},
  {key:"sessions",title:"접속",render:connections},
  {key:"last_login",title:"최근 로그인",render:lastLogin},
  {key:"review_due",title:"권한 검토일",render:due},
];

export default function OperatorTeam({user,revision,onSaved,heading}:TeamProps) {
  const [filters,filter]=useState(blanks);
  const [draft,search]=useState("");
  const [page,go]=useState(0);
  const [target,select]=useState<TeamMember|"new">();
  const grid=useGridOrder();
  const {q,status:state,role,connected,review}=filters;
  const criteria={q:q.trim(),status:state,role,connected,review,...grid.query};
  const path="/operators"+query({...criteria,offset:page*25});
  const {data,error}=useResource<Team>(path,revision,30000,"platform");
  function change(next:typeof filters) { filter(next); go(0); }
  function reset() { search(""); change(blanks); }
  useEffect(()=>{
    if(draft.trim()===q) return;
    const timer=window.setTimeout(()=>{
      filter(previous=>({...previous,q:draft.trim()}));
      go(0);
    },280);
    return ()=>window.clearTimeout(timer);
  },[draft,q]);
  function edit(member:TeamMember) {
    if(member.self) window.location.assign(new URL(accountHref, window.location.href));
    else if(data?.can_manage) select(member);
  }
  const bar=<>
    <form className="desk-find" role="search" onSubmit={e=>{e.preventDefault();change({...filters,q:draft.trim()});}}>
      <Search aria-hidden size={16}/>
      <input type="search" data-list-search aria-label="운영자 아이디 검색" placeholder="아이디 검색"
        maxLength={64} autoComplete="off" value={draft} onChange={e=>search(e.target.value)}/><kbd aria-hidden>/</kbd>
    </form>
    <Picker label="권한" value={role} onChange={role=>change({...filters,role})}
      options={[{value:"",label:"모든 권한"},...options(roles)]}/>
    <Picker label="계정 상태" value={state} onChange={status=>change({...filters,status})}
      options={[{value:"",label:"모든 상태"},...options(states)]}/>
    <Picker label="접속 상태" value={connected} onChange={connected=>change({...filters,connected})}
      options={[{value:"",label:"접속 전체"},{value:"true",label:"접속 중"},{value:"false",label:"미접속"}]}/>
    <Picker label="권한 검토" value={review} onChange={review=>change({...filters,review})}
      options={[{value:"",label:"권한 검토 전체"},{value:"true",label:"검토일 도래"},{value:"false",label:"검토일 전·미지정"}]}/>
    <button className="desk-reset" type="button" title="검색 조건 초기화" aria-label="검색 조건 초기화"
      onClick={reset}><RotateCcw/></button>
  </>;
  function inspect(member:TeamMember) {
    return <>
      <RecordIdentity name={member.login} value={roles[member.role]} account/>
      <dl className="desk-pairs">
        <div><dt>계정 상태</dt><dd>{status(member)}</dd></div>
        <div><dt>권한</dt><dd>{roles[member.role]}</dd></div>
        <div><dt>접속 기기</dt><dd>{connections(member)}</dd></div>
        <div><dt>최근 로그인</dt><dd>{lastLogin(member)}</dd></div>
        <div><dt>다음 권한 검토</dt><dd>{due(member)}</dd></div>
        {member.handoff_until&&<div><dt>코드 만료</dt><dd>{updated(member.handoff_until)}</dd></div>}
      </dl>
      {member.self?<a href={accountHref} className="btn desk-edit"><Pencil/>내 계정 관리</a>:
        data?.can_manage?<button type="button" className="btn desk-edit" aria-label={member.login+" 관리"}
          aria-haspopup="dialog" onClick={()=>edit(member)}><Pencil/>계정 관리</button>:null}
      <div className="desk-actions"><h4>관련 작업</h4>
        <a href="#changes"><History/>변경 이력<ChevronRight/></a>
        <a href="#approvals"><ScanFace/>기기 승인<ChevronRight/></a>
      </div>
    </>;
  }
  return <>
    {heading(data?.can_manage && <button className="btn primary" type="button" aria-haspopup="dialog"
      onClick={()=>select("new")}><UserPlus aria-hidden/>운영자 초대</button>)}
    <RecordGrid title="서비스 운영자" unit="명" details="계정 상세" label={row=>row.login}
      className="op-team" list={data} error={error} columns={columns} grid={grid} filters={bar} scope={path}
      page={page} move={go} file={data?.can_manage?"운영자 계정":undefined} sheet={"/operators"+query({...criteria,excel:"true"})}
      empty={<>조건에 맞는 운영자가 없습니다.<button type="button" className="link" onClick={reset}>초기화</button></>}
      inspect={inspect} open={data?.can_manage?edit:undefined}/>
    {data && !data.can_manage && <p className="op-team-help">조회 전용 · 계정 관리자만 다른 운영자를 초대하거나 권한을 변경할 수 있습니다.</p>}
    {target && <OperatorAccount target={target} csrf={user.csrf} close={()=>select(undefined)}
      saved={note=>{select(undefined);if(target==="new")reset();onSaved(note);}}/>}
  </>;
}
