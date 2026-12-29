import { useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { query, useResource } from "@/lib/api";
import type { Page, Person } from "@/lib/types";
import { pickedQuery, SelectPage } from "../desk/PageSelection";
import { ExcelButton } from "../ExcelButton";
import { PeopleFilters, emptyPeopleFilters } from "../PeopleFilters";
import { Empty, Loading, Modal, Pager, Pill } from "../Shared";
import AccountFilters, { blanks } from "./AccountFilters";
import { adminRoles, type Administrator } from "./StaffCodes";

type Member = Omit<Person,"permissions"> & {sites:string[];registered:boolean|null};
type Account = (Member | Administrator) & {
  org_id:string; org_name:string; org_address:string; exportable:boolean;
};
type Props={view:"people"|"staff";revision:number;scopePicker:ReactNode};
const keyOf=(row:Account)=>row.org_id+"/"+row.id;
const nameOf=(row:Account)=>"login" in row?row.login:row.name;
const sitesOf=(row:Account)=>"login" in row?row.site_name??"전체 사업장":row.sites.join(", ")||"소속 없음";
const statusOf=(row:Account)=>"login" in row?row.sessions?"접속 중":"미접속":
  row.registered===null?"미사용":row.registered?"등록":"미등록";

export default function AllAccounts({view,revision,scopePicker}:Props) {
  const staff=view==="staff";
  const label=staff?"관리자":"사용자";
  const [draft,edit]=useState("");
  const [filters,setFilters]=useState(emptyPeopleFilters);
  const [accounts,setAccounts]=useState(blanks);
  const [page,move]=useState(0);
  const [picked,choose]=useState<string[]>([]);
  const [focus,inspect]=useState<string>();
  const {q,role,status,connected}=accounts;
  const params=staff?{view,q,role,enabled:status,connected}:{view,q,...filters};
  const size=20;
  const {data,error}=useResource<Page<Account>&{exportable:boolean}>("/accounts"+query({...params,limit:size,offset:page*size}),revision,0,"platform");
  const rows=data?.items??[];
  const selectable=rows.filter(row=>row.exportable).map(keyOf);
  const count=selectable.filter(id=>picked.includes(id)).length;
  const active=rows.find(row=>keyOf(row)===focus);
  const stale=count!==picked.length;
  function reset(next=0){
    move(next);
    choose([]);
    inspect(undefined);
  }
  function toggle(id:string){
    choose(prev=>prev.includes(id)?prev.filter(k=>k!==id):[...prev,id]);
  }
  const selectPage=selectable.length>0 && <SelectPage total={selectable.length} selected={count}
    change={on=>choose(on?selectable:[])}/>;
  const excel=<ExcelButton area="platform" name={(picked.length?"선택 ":"전체 기관 ")+label}
    disabled={!selectable.length||stale||(!count&&!data?.exportable)} selectionLabel={picked.length?picked.length+"명 선택":undefined}
    path={"/accounts"+query({...params,excel:"true"})+pickedQuery(picked)}/>;
  const summary=<div className="people-summary">
    {picked.length>0&&<button className="desk-clear" type="button" onClick={()=>choose([])}>{picked.length}명 선택 해제</button>}
    {data&&<span role="status" className="list-count">총 <b>{data.total.toLocaleString()}명</b></span>}
  </div>;
  return <section className="people-list all-accounts">
    {staff?<div className="all-staff-tools">
      <AccountFilters label="아이디, 사업장 검색" roles={adminRoles} statuses={{true:"이용 중",false:"중지"}}
        value={accounts} onChange={next=>{setAccounts(next);reset();}}>{scopePicker}</AccountFilters>
      {summary}{excel}
    </div>:<>
      <div className="list-tools">
        <form className="actions" role="search" onSubmit={e=>{e.preventDefault();setAccounts({...accounts,q:draft.trim()});reset();}}>
          <label className="search"><Search size={16} aria-hidden/><input type="search" aria-label="사용자 검색"
            placeholder="이름, 소속, 번호, 아이디" maxLength={80} value={draft} onChange={e=>edit(e.target.value)}/></label>
          <button className="btn">검색</button>
        </form>
        <div className="list-buttons">{excel}</div>
      </div>
      <div className="directory-filters" role="group" aria-label="사용자 필터">
        {scopePicker}
        <PeopleFilters value={filters} change={patch=>{setFilters({...filters,...patch});reset();}} showFace sharing showLogin/>
        {(draft||q||filters.enabled||filters.expiry||filters.face||filters.account!=="all")&&
          <button type="button" className="link" onClick={()=>{edit("");setAccounts(blanks);setFilters(emptyPeopleFilters);reset();}}>초기화</button>}
        {summary}
      </div>
    </>}
    {stale&&<p className="selection-notice" role="alert">목록이 변경됐습니다. 선택을 해제하고 다시 선택해 주세요.</p>}
    {data&&!data.exportable&&<p className="selection-notice">Excel을 지원하지 않는 기관이 있습니다. 저장할 수 있는 사용자를 선택해 주세요.</p>}
    <div className="surface">
      {!data?<Loading shape="table" error={error}/>:!rows.length?<Empty>조건에 맞는 {label}가 없습니다.</Empty>:
        <div className="table-scroll" role="region" tabIndex={0} aria-label={label+" 표"}>
          {selectPage&&<label className="people-mobile-select">{selectPage}현재 페이지 전체 선택</label>}
          <table className="record-list">
            <thead><tr><th><label className="people-select">{selectPage}{label}</label></th>
              <th>기관</th><th>{staff?"권한":"소속"}</th><th>사업장</th><th>{staff?"접속 상태":"얼굴 등록"}</th><th>상태</th>
            </tr></thead>
            <tbody>{rows.map(row=>{
              const id=keyOf(row);
              return <tr key={id} data-picked={picked.includes(id)} onClick={e=>{
                if(e.target instanceof Element&&!e.target.closest("button,input,label,a")&&!window.getSelection()?.toString()) inspect(id);
              }}>
                <td data-label={label}><div className="people-select">
                  <label><input type="checkbox" className="row-select" aria-label={row.org_name+" "+nameOf(row)+" 선택"}
                    checked={picked.includes(id)} disabled={!row.exportable} onChange={()=>toggle(id)}/></label>
                  <button type="button" className="person-identity" aria-haspopup="dialog" onClick={()=>inspect(id)}>
                    <b>{nameOf(row)}</b>{"employee_no" in row&&<><small>{row.employee_no}</small>
                      {row.web_login&&<small>아이디 {row.web_login}</small>}</>}
                  </button>
                </div></td>
                <td data-label="기관"><a className="link" href={"#users"+query({view,org:row.org_id})}>{row.org_name}</a><small>{row.org_address}</small></td>
                <td data-label={staff?"권한":"소속"}>{"role" in row?adminRoles[row.role]:row.affiliation||"—"}</td>
                <td data-label="사업장">{sitesOf(row)}</td>
                <td data-label={staff?"접속 상태":"얼굴 등록"}>{statusOf(row)}</td>
                <td data-label="상태"><Pill tone={row.enabled?"good":""}>{row.enabled?"활성":"중지"}</Pill></td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
      <Pager total={data?.total??0} page={page} size={size} set={reset}/>
    </div>
    {active&&<Modal inspector title={nameOf(active)} close={()=>inspect(undefined)}>
      <section className="inspector-section">
        <h3>기관 {label} 정보<Pill tone={active.enabled?"good":"warn"}>{active.enabled?"활성":"중지"}</Pill></h3>
        <dl className="details">
          <dt>기관</dt><dd>{active.org_name}<small>{active.org_address}</small></dd>
          {"login" in active?<><dt>권한</dt><dd>{adminRoles[active.role]}</dd><dt>접속 상태</dt><dd>{statusOf(active)}</dd></>:
            <><dt>사용자 번호</dt><dd>{active.employee_no}</dd><dt>회원 아이디</dt><dd>{active.web_login||"—"}</dd>
              <dt>소속</dt><dd>{active.affiliation||"—"}</dd><dt>얼굴 등록</dt><dd>{statusOf(active)}</dd></>}
          <dt>사업장</dt><dd>{sitesOf(active)}</dd>
        </dl>
        <a className="btn primary" href={"#users"+query({view,org:active.org_id})}>이 기관 {label} 관리</a>
      </section>
    </Modal>}
  </section>;
}
