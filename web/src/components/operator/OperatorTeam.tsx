import { useState } from "react";
import { UserPlus } from "lucide-react";
import { query, useResource } from "@/lib/api";
import { Empty, Loading, Pager, Pill } from "../Shared";
import { Picker } from "../Picker";
import { ExcelButton } from "../ExcelButton";
import { OperatorAccount, roles, states, type TeamMember } from "./OperatorAccount";
import AccountFilters, { blanks } from "./AccountFilters";
import { updated, type WorkspaceProps } from "./options";

interface Team { items: TeamMember[]; total:number; can_manage:boolean }
const size=25;

export default function OperatorTeam({user, revision, onSaved}: WorkspaceProps & {onSaved:(msg:string)=>void}) {
  const [filters, filter] = useState(blanks);
  const [page, go] = useState(0);
  const [target, select] = useState<TeamMember|"new">();
  const {q,status,role,connected,review}=filters;
  const criteria={q,status,role,connected,review};
  const {data,error}=useResource<Team>("/operators"+query({...criteria,offset:page*size}),revision,30000,"platform");
  function change(next:typeof filters) { filter(next); go(0); }
  return <section className="op-team" aria-labelledby="team-heading">
    <div className="staff-heading">
      <h2 id="team-heading">서비스 운영자 {data && <span role="status">{data.total.toLocaleString()}명</span>}</h2>
      {data?.can_manage && <div className="export-actions">
        <ExcelButton area="platform" name="운영자 계정" path={"/operators"+query({...criteria,excel:"true"})}/>
        <button className="btn primary" type="button" aria-haspopup="dialog" onClick={()=>select("new")}>
          <UserPlus size={17} aria-hidden/>운영자 초대
        </button>
      </div>}
    </div>
    <AccountFilters label="운영자 아이디 검색" value={filters} onChange={change} statuses={states} roles={roles}>
      <Picker label="권한 검토" value={review} onChange={review=>change({...filters,review})}
        options={[{value:"",label:"권한 검토 전체"},{value:"true",label:"검토일 도래"},{value:"false",label:"검토일 전·미지정"}]}/>
    </AccountFilters>
    {!data ? <Loading error={error} shape="table"/> : <>
      {!data.items.length ? <Empty>조건에 맞는 운영자가 없습니다.</Empty> :
        <div className="surface"><div className="table-scroll" role="region" tabIndex={0} aria-label="운영자 표">
          <table className="record-list">
            <thead><tr><th>아이디</th><th>권한</th><th>계정 상태</th><th>접속</th><th>최근 로그인</th><th>다음 권한 검토</th><th>관리</th></tr></thead>
            <tbody>{data.items.map(member=><tr key={member.id}>
              <td data-label="아이디"><strong>{member.login}</strong>{member.self && <small>내 계정</small>}</td>
              <td data-label="권한">{roles[member.role]}</td>
              <td data-label="계정 상태"><Pill tone={member.status==="active"?"good":"warn"}>{states[member.status]}</Pill>
                {member.handoff_until && <small>코드 만료 {updated(member.handoff_until)}</small>}</td>
              <td data-label="접속">{member.sessions ? member.sessions+"대" : "미접속"}</td>
              <td data-label="최근 로그인">{member.last_login ? <time dateTime={member.last_login}>{updated(member.last_login)}</time> : "기록 없음"}</td>
              <td data-label="다음 권한 검토">{member.review_due || "미지정"}
                {member.due && <small className="negative">검토 필요</small>}</td>
              <td data-label="관리">{member.self ? <a className="link" href="#account">내 계정</a> :
                data.can_manage ? <button type="button" className="btn mini" aria-haspopup="dialog" aria-label={member.login+" 관리"}
                  onClick={()=>select(member)}>관리</button> : "조회 전용"}</td>
            </tr>)}</tbody>
          </table>
        </div></div>}
      <Pager page={page} size={size} total={data.total} set={go}/>
      {!data.can_manage && <p className="op-team-help">계정 관리자만 다른 운영자를 초대하거나 권한을 변경할 수 있습니다.</p>}
    </>}
    {target && <OperatorAccount target={target} csrf={user.csrf} close={()=>select(undefined)}
      saved={note=>{select(undefined);if(target==="new")change(blanks);onSaved(note);}}/>}
  </section>;
}
