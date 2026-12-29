import dynamic from "next/dynamic";
import { useState } from "react";
import { ArrowLeftRight, ArrowUpRight, Building2, ChevronRight, Search } from "lucide-react";
import { tenantLabel } from "@/lib/tenantAddress";
import { query, useResource } from "@/lib/api";
import { Empty, Loading, Pager, Pill } from "../Shared";
import { Administrators } from "./Controls";
import OperatorTeam from "./OperatorTeam";
import type { Customer, Details, WorkspaceProps } from "./options";

const DirectoryMembers = dynamic(()=>import("./DirectoryMembers"), {loading:()=> <Loading shape="table"/>});
const views = {people:"기관 사용자",staff:"기관 관리자",team:"운영자"};
type View = keyof typeof views;
type DirectoryResponse = {items:Customer[]; total:number};

function dest(view:string,org?:string) {
  return "#users"+query({view,org});
}

function SelectOrganization({revision,view}:{revision:number;view:View}) {
  const [draft,edit] = useState("");
  const [q,search] = useState("");
  const [page,select] = useState(0);
  const {data,error}=useResource<DirectoryResponse>("/organizations"+query({q,offset:page*25}),revision,0,"platform");
  return <section aria-labelledby="scope-heading" className="op-scope">
    <header className="staff-heading">
      <h2 id="scope-heading">기관 선택 {data && <span role="status">{data.total.toLocaleString()}곳</span>}</h2>
      <form role="search" aria-label="기관 찾기" onSubmit={e=>{e.preventDefault();search(draft.trim());select(0);}}>
        <label className="search">
          <Search size={16} aria-hidden/>
          <input type="search" aria-label="기관 이름 또는 주소" placeholder="기관 이름 또는 주소" maxLength={80}
            value={draft} onChange={e=>edit(e.target.value)}/>
        </label>
        <button type="submit" className="btn">검색</button>
        {(q || draft) && <button type="button" className="link" onClick={()=>{edit("");search("");select(0);}}>초기화</button>}
      </form>
    </header>
    {!data ? <Loading shape="table" error={error}/> : <>
      {!data.items.length ? <Empty>조건에 맞는 기관이 없습니다.</Empty> :
        <ul className="op-scope-list">{data.items.map(org=>
          <li key={org.id}><a href={dest(view,org.id)}>
            <Building2 size={20} aria-hidden/>
            <div><strong>{org.name}</strong><small>{tenantLabel(org.slug)}.mvpass.kr</small></div>
            {!org.enabled && <Pill tone="warn">중지</Pill>}
            <ChevronRight size={18} aria-hidden/>
          </a></li>)}
        </ul>}
      <Pager total={data.total} page={page} size={25} set={select}/>
    </>}
  </section>;
}

type Props = WorkspaceProps & {filters:URLSearchParams; onSaved:(note:string)=>void};
export default function UserDirectory({filters,...props}:Props) {
  const value=filters.get("view");
  const view:View=value==="staff"||value==="team"?value:"people";
  const id=filters.get("org")??"";
  const selected=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)?id:undefined;
  const detail=useResource<Details>(selected&&view!=="team"?"/organizations/"+selected:null,props.revision,0,"platform");
  const org=detail.data?.organization;
  return <div className="op-users">
    <div className="op-title"><div><h1>사용자 관리</h1>
      <p>{view==="team"?"서비스를 운영하는 계정의 권한과 접속 상태를 확인하세요.":
        view==="people"?"기관별 사용자를 찾고 회원 아이디와 이용 권한을 관리하세요.":
          "기관에 관리자를 초대하고 담당 사업장과 권한을 설정하세요."}</p></div></div>
    <nav aria-label="계정 종류" className="op-sections">{Object.entries(views).map(([key,label])=>
      <a key={key} href={dest(key,selected)} aria-current={key===view?"page":undefined}>{label}</a>
    )}</nav>
    {view==="team"? <OperatorTeam {...props}/> : !selected?
      <SelectOrganization revision={props.revision} view={view}/> :
      <>
        <div className="op-current-scope">
          <div>{org&&<><strong>{org.name}</strong><small>{tenantLabel(org.slug)}.mvpass.kr</small></>}</div>
          <a className="btn" href={dest(view)}><ArrowLeftRight size={15} aria-hidden/>기관 변경</a>
          {org?.enabled && <a className="link" href={"?workspace="+org.id+"#dashboard"}>기관 업무<ArrowUpRight size={16} aria-hidden/></a>}
        </div>
        {!org || org.id!==selected ? <Loading shape="table" error={detail.error}/> :
          view==="staff"? <Administrators key={org.id} org={org} {...props}/> :
          !org.enabled||!org.features.includes("people")?<Empty>{org.enabled?"사용자 기능이 꺼져 있습니다.":"이용이 중지된 기관입니다."}
            <a className="link" href={"#"+org.id}>기관 설정</a></Empty> :
            <DirectoryMembers key={org.id} org={org.id} {...props}/>}
      </>}
  </div>;
}
