import dynamic from "next/dynamic";
import { DeskHeading } from "../desk/DeskHeading";
import { useEffect, type ReactNode } from "react";
import { ArrowLeftRight, ArrowUpRight } from "lucide-react";
import { tenantLabel } from "@/lib/tenantAddress";
import { query, useResource } from "@/lib/api";
import { OrganizationList } from "./Directory";
import { Picker } from "../Picker";
import { Empty, Loading } from "../Shared";
import { Administrators } from "./Controls";
import OperatorTeam from "./OperatorTeam";
import type { Customer, Details, WorkspaceProps } from "./options";

const DirectoryMembers = dynamic(()=>import("./DirectoryMembers"), {loading:()=> <Loading shape="table"/>});
const views = {people:"기관 사용자",staff:"기관 관리자",team:"운영자"};
type View = keyof typeof views;
type DirectoryResponse = {items:(Pick<Customer,"id"|"slug"|"name"> & {count:number})[]; more:boolean};

function dest(view:string,org?:string) {
  return "#users"+query({view,org});
}

// Keep all account requests in a single audited workspace. Pin the default
// organization in the URL before opening it so refreshes cannot switch tenants.
function ScopePicker({view,selected,revision,org}:Pick<WorkspaceProps,"revision">&{
  view:Exclude<View,"team">;selected?:string;org?:Customer;
}) {
  const {data,error}=useResource<DirectoryResponse>("/account-scopes"+query({view,current:selected}),revision,0,"platform");
  const first=data?.items.find(row=>row.count>0)?.id??data?.items[0]?.id;
  useEffect(()=>{
    if (!selected && first) window.location.replace(dest(view,first));
  },[first,selected,view]);
  const all=dest(view,selected)+"&choose=1";
  if (!selected) {
    if ((!data && !error) || first) return <Loading shape="table"/>;
    return <Empty>{error||"조회할 수 있는 기관이 없습니다."} <a className="link" href={all}>사용 기관 목록</a></Empty>;
  }
  const options=(data?.items??[]).map(row=>({
    value:row.id,label:row.name+" · "+row.count.toLocaleString()+"명",
  }));
  if (org && !options.some(o=>o.value===selected)) options.unshift({
    value:org.id,label:org.name,
  });
  return <div className="op-current-scope">
    <div>{org&&<>
      <Picker label="조회 기관" value={selected} options={options} disabled={options.length<2}
        onChange={id=>{if (id!==selected) window.location.assign(dest(view,id));}}/>
      <small>{tenantLabel(org.slug)}.mvpass.kr</small>
    </>}</div>
    <a className="btn" href={all}><ArrowLeftRight size={15} aria-hidden/>{data?.more?"전체 기관 검색":"사용 기관 목록"}</a>
    {org?.enabled && <a className="link" href={"?workspace="+org.id+"#dashboard"}>기관 업무<ArrowUpRight size={16} aria-hidden/></a>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}

type Props = WorkspaceProps & {filters:URLSearchParams; onSaved:(note:string)=>void};
export default function UserDirectory({filters,...props}:Props) {
  const value=filters.get("view");
  const view:View=value==="staff"||value==="team"?value:"people";
  const id=filters.get("org")??"";
  const selected=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)?id:undefined;
  const choosing=filters.get("choose")==="1";
  const detail=useResource<Details>(selected&&!choosing&&view!=="team"?"/organizations/"+selected:null,props.revision,0,"platform");
  const org=detail.data?.organization;
  const heading=(actions?:ReactNode)=><>
    <DeskHeading title="사용자 관리">{actions}</DeskHeading>
    <nav aria-label="계정 종류" className="op-sections desk-tabs">{Object.entries(views).map(([key,label])=>
      <a key={key} href={dest(key,selected)} aria-current={key===view?"page":undefined}>{label}</a>
    )}</nav>
  </>;
  return <div className="op-users desk-page">
    {view!=="team" && heading()}
    {view==="team"? <OperatorTeam {...props} heading={heading}/> : choosing?
      <OrganizationList {...props} mode="list" filters={filters} accounts={view}/> :
      id&&!selected?<Empty>기관 주소를 확인해 주세요. <a className="link" href={dest(view)+"&choose=1"}>기관 변경</a></Empty> :
      <>
        <ScopePicker revision={props.revision} view={view} org={org} selected={selected}/>
        {!selected?null:!org || org.id!==selected ? <Loading shape="table" error={detail.error}/> :
          view==="staff"? <Administrators key={org.id} org={org} {...props}/> :
          !org.enabled||!org.features.includes("people")?<Empty>{org.enabled?"사용자 기능이 꺼져 있습니다.":"이용이 중지된 기관입니다."}
            <a className="link" href={"#"+org.id}>기관 설정</a></Empty> :
            <DirectoryMembers key={org.id} org={org.id} {...props}/>}
      </>}
  </div>;
}
