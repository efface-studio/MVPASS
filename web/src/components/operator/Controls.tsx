import { appVersion, cameraLabels } from "@/lib/faceApproval";
import { Picker } from "../Picker";
import AccountFilters, { blanks } from "./AccountFilters";
import { pickedQuery, SelectPage } from "../desk/PageSelection";
import { ExcelButton } from "../ExcelButton";
import { StaffCodes, adminRoles, type StaffTask, type Administrator, type PendingCode } from "./StaffCodes";
import { useHistorySearch } from "@/lib/audit";
import { HistoryFilters } from "../HistoryFilters";
import { useState, type FormEvent, type ReactNode } from "react";
import { ChevronRight, LogOut } from "lucide-react";
import { errorText, localDate, query, request, textField, useResource } from "@/lib/api";
import { customerAddress, tenantLabel } from "@/lib/tenantAddress";
import { OrganizationAddress } from "../OrganizationAddress";
import { Empty, Loading, Modal, Pager, Pill } from "../Shared";
import { CopyValue } from "../CopyValue";
import { CustomerLinks } from "./CustomerLinks";
import { actions, labels, updated, type Change, type Customer, type Operator, type WorkspaceProps } from "./options";

type ControlProps=WorkspaceProps & {org:Customer;onSaved:(message:string)=>void};
type AccountAction="disable"|"enable"|"logout";
type OrganizationData={owners?:number;admins:Administrator[];sites:{id:string;name:string;location:string;enabled:boolean}[]};
const adminActions={disable:"이용 중지",enable:"이용 재개",logout:"강제 로그아웃"};

export function Administrators({user,org,revision,onSaved,scopePicker}:ControlProps & {scopePicker?:ReactNode}) {
  const endpoint="/organizations/"+org.id+"/administrators";
  const [task,manage]=useState<StaffTask>();
  const pending=useResource<PendingCode[]>("/organizations/"+org.id+"/staff-codes",revision,60000,"platform");
  const [filters,select]=useState(blanks);
  const {q,status,role,site_id,connected}=filters;
  const params={q,enabled:status,role,site_id,connected};
  const path=endpoint+query(params);
  const {data,error}=useResource<OrganizationData>(path,revision,0,"platform");
  const [page,move]=useState(0);
  const [focused,inspect]=useState<string>();
  const [picked,selectRows]=useState<string[]>([]);
  const currentPage=data?Math.min(page,Math.max(0,Math.ceil(data.admins.length/25)-1)):page;
  const scope=path+"#"+currentPage;
  const [previous,remember]=useState(scope);
  if (previous!==scope) {
    remember(scope);
    inspect(undefined);
    selectRows([]);
  }
  const rows=data?.admins.slice(currentPage*25,currentPage*25+25)??[];
  const active=rows.find(a=>a.id===focused);
  const count=rows.filter(a=>picked.includes(a.id)).length;
  const stale=picked.length!==count;
  function toggle(id:string) {
    selectRows(ids=>ids.includes(id)?ids.filter(key=>key!==id):[...ids,id]);
  }
  const [target,set]=useState<{admin:Administrator;action:AccountAction}>();
  const owners=data?.owners ?? data?.admins.filter(a=>a.enabled&&a.role==="owner").length;
  function actions(admin:Administrator) {
    const oneOwner=admin.role==="owner"&&admin.enabled&&owners===1;
    return <div className="actions wrap">
    {admin.enabled&&<button className="btn" disabled={!org.enabled} aria-haspopup="dialog"
      onClick={()=>{inspect(undefined);manage({action:"manage",target:admin,oneOwner});}}>권한·계정 관리</button>}
    {admin.enabled&&<button className="btn" disabled={!admin.sessions} aria-haspopup="dialog" onClick={()=>{inspect(undefined);set({admin,action:"logout"});}}>강제 로그아웃</button>}
    <button className={"btn"+(admin.enabled?" negative":"")} disabled={oneOwner} title={oneOwner?"마지막 조직 관리자입니다.":undefined}
      aria-haspopup="dialog" onClick={()=>{inspect(undefined);set({admin,action:admin.enabled?"disable":"enable"});}}>{admin.enabled?"이용 중지":"이용 재개"}</button>
  </div>;
  }
  return <div className="op-settings">
    <section className="op-block">
      <div className="staff-heading"><h2>관리자 계정 {data && <span role="status">{data.admins.length}개</span>}</h2>
        <div className="export-actions">
          <ExcelButton area="platform" name="관리자 계정" disabled={!rows.length||stale}
            selectionLabel={picked.length?picked.length+"명 선택":undefined}
            path={endpoint+query({...params,excel:"true"})+pickedQuery(picked)}/>
          <button className="btn primary" disabled={!org.enabled} aria-haspopup="dialog" onClick={()=>manage({action:"invite"})}>직원 초대</button>
        </div>
      </div>
      <p>이용 중지 시 해당 관리자의 모든 세션이 종료됩니다. 활성 조직 관리자는 최소 한 명이 필요합니다.</p>
      <AccountFilters label="아이디, 사업장 검색" roles={adminRoles} statuses={{true:"이용 중",false:"중지"}}
        value={filters} onChange={next=>{select(next);move(0);}}>
        {scopePicker}
        <Picker label="담당 사업장" value={site_id} onChange={site_id=>{select({...filters,site_id});move(0);}}
          options={[{value:"",label:"모든 사업장"},...(data?.sites ?? []).map(s=>({value:s.id,label:s.name}))]}/>
      </AccountFilters>
      {!data ? <Loading error={error} shape="table"/> : !data.admins.length ?
        <Empty>조건에 맞는 관리자가 없습니다.</Empty> : <>
        <div className="staff-page-select">
          <label><SelectPage total={rows.length} selected={count}
            change={on=>selectRows(on?rows.map(a=>a.id):[])}/>현재 페이지 전체 선택</label>
          {picked.length>0&&<button className="desk-clear" type="button" onClick={()=>selectRows([])}>{picked.length}명 선택 해제</button>}
        </div>
        {stale&&<p className="selection-notice" role="alert">목록이 변경됐습니다. 선택을 해제하고 다시 선택해 주세요.</p>}
        <ul className="op-admin-list staff-accounts">{rows.map(admin=>
          <li key={admin.id} data-picked={picked.includes(admin.id)} onClick={event=>{
            if (event.target instanceof Element && !event.target.closest("label,input,button,a") && !window.getSelection()?.toString()) inspect(admin.id);
          }}>
            <label><input type="checkbox" className="row-select" aria-label={admin.login+" 선택"}
              checked={picked.includes(admin.id)} onChange={()=>toggle(admin.id)}/></label>
            <button className="staff-identity" type="button" aria-haspopup="dialog" onClick={()=>inspect(admin.id)}>
              <strong>{admin.login}</strong> <Pill tone={admin.enabled?"good":"warn"}>{admin.enabled?"이용 중":"중지"}</Pill>
              <small>{adminRoles[admin.role]} · {admin.site_name??"전체 사업장"} · 로그인 {admin.sessions}개</small>
            </button>
            {actions(admin)}
          </li>)}</ul>
        <Pager total={data.admins.length} page={currentPage} size={25} set={move}/>
      </>}
      {active&&<Modal inspector title={active.login} close={()=>inspect(undefined)}>
        <section className="inspector-section">
          <h3>기관 관리자 정보<Pill tone={active.enabled?"good":"warn"}>{active.enabled?"이용 중":"중지"}</Pill></h3>
          <dl className="details">
            <dt>기관</dt><dd>{org.name}<small>{tenantLabel(org.slug)}.mvpass.kr</small></dd>
            <dt>아이디</dt><dd>{active.login}</dd>
            <dt>권한</dt><dd>{adminRoles[active.role]}</dd>
            <dt>담당 사업장</dt><dd>{active.site_name??"전체 사업장"}</dd>
            <dt>접속 상태</dt><dd>{active.sessions?active.sessions+"개 세션 접속 중":"미접속"}</dd>
          </dl>
          {actions(active)}
        </section>
      </Modal>}
    </section>
    {task&&data&&<StaffCodes task={task} org={org} sites={data.sites} csrf={user.csrf} close={()=>manage(undefined)}
      saved={message=>{manage(undefined);onSaved(message);}}/>}
    {!pending.data?<Loading shape="line" error={pending.error}/>:pending.data.length>0&&<section className="op-block">
      <h2>사용 대기 중인 코드 <span>{pending.data.length}개</span></h2>
      <ul className="op-admin-list">{pending.data.map(item=><li key={item.id}>
        <div><strong>{item.login}</strong><small>{item.recovery?"복구":"초대"} · {adminRoles[item.role]} · {updated(item.expires_at)} 만료</small></div>
        <button className="btn" aria-haspopup="dialog" onClick={()=>manage({action:"revoke",target:item})}>코드 회수</button>
      </li>)}</ul>
    </section>}
    {data&&<section className="op-block">
      <h2>사업장 <span>{data.sites.length}곳</span></h2>
      <ul className="op-admin-list">{data.sites.map(site=><li key={site.id}>
        <div><strong>{site.name}</strong>{site.location&&<small>{site.location}</small>}</div>
        <Pill tone={site.enabled?"good":"warn"}>{site.enabled?"이용 중":"중지"}</Pill>
      </li>)}</ul>
      {!data.sites.length&&<Empty>등록된 사업장이 없습니다.</Empty>}
    </section>}
    {target&&<Modal title={"관리자 "+adminActions[target.action]} save={adminActions[target.action]} close={()=>set(undefined)}
      danger={target.action!=="enable"} onSave={async()=>{
        await request(endpoint+"/"+target.admin.id,"PUT",{revision:org.revision,action:target.action},user.csrf,undefined,"platform");
        set(undefined);onSaved("관리자 계정에 변경 사항을 적용했습니다.");
      }}>
      <p><strong>{org.name} · {target.admin.login}</strong></p>
      <p>{target.action==="enable"?"관리자가 다시 로그인할 수 있습니다.":target.action==="logout"?"이 관리자가 접속 중인 모든 기기에서 로그아웃합니다.":"이 관리자의 모든 세션을 종료하고 새 로그인을 차단합니다."}</p>
    </Modal>}
  </div>;
}

const policies=[
  ["admin_hours","관리자 로그인 유지","시간",1,24],
  ["member_hours","회원 로그인 유지","시간",1,720],
  ["qr_seconds","출석 QR 유효 시간","초",30,120],
  ["advance_days","장소·물품 사전 신청","일 전부터",1,365],
] as const;

export function AccessSettings({org,user,onSaved}:ControlProps) {
  const path="/organizations/"+org.id;
  const [dialog,open]=useState<"logout"|"address">();
  const [slug,change]=useState("");
  const [busy,save]=useState(false);
  const [error,fail]=useState("");
  const url=customerAddress(slug);
  async function apply(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const values=new FormData(event.currentTarget);
    const body=Object.fromEntries(policies.map(([key])=>[key,Number(values.get(key))]));
    save(true);fail("");
    try{
      await request(path+"/settings","PUT",{...body,revision:org.revision},user.csrf,undefined,"platform");
      onSaved("이용 정책을 저장했습니다.");
    }catch(err){fail(errorText(err));}finally{save(false);}
  }
  return <div className="op-settings">
    <div>
      <section className="op-block">
        <h2>기관 주소</h2>
        <CustomerLinks slug={org.slug} preview={!org.enabled}/>
        <button className="btn" onClick={()=>{change("");open("address");}}>기관 주소 변경</button>
      </section>
      <section className="op-block"><h2>이용 정책</h2>
        <p>로그인과 QR 유효 시간은 새로 발급할 때부터 적용됩니다. 사용 중인 기능에만 적용되며 기존 신청은 유지됩니다.</p>
        <form onSubmit={apply}>
          <div className="op-fields">
            {policies.map(([key,label,unit,min,max])=><label key={key}>{label}
              <span className="op-number"><input type="number" min={min} max={max} step="1" required name={key} defaultValue={org[key]}/>
                <span>{unit}</span></span>
              <small>{min}~{max}{unit}</small>
            </label>)}
          </div>
          {error&&<p className="notice error" role="alert">{error}</p>}
          <button disabled={busy} className="btn primary" type="submit">{busy?"저장 중":"이용 정책 저장"}</button>
        </form>
      </section>
    </div>
    <aside className="op-block"><h2>접속 관리</h2>
      <p>기관 관리자와 회원을 모든 기기에서 로그아웃합니다. 다시 로그인하면 이용할 수 있습니다.</p>
      <button className="btn negative" onClick={()=>open("logout")}><LogOut/>기관 전체 로그아웃</button>
    </aside>
    {dialog==="address"&&<Modal title="기관 주소 변경" save="주소 변경" danger close={()=>open(undefined)}
      onSave={async values=>{
        if(!url||url.slug===org.slug)throw Error("새 기관 주소를 입력해 주세요.");
        if(customerAddress(textField(values,"previous"))?.slug!==org.slug)throw Error("현재 기관 코드를 정확히 입력해 주세요.");
        await request(path+"/address","PUT",{revision:org.revision,slug:url.slug,previous:org.slug},user.csrf,undefined,"platform");
        open(undefined);onSaved("새 기관 주소를 적용했습니다.");
      }}>
      <p>기관 관리자와 회원은 새 주소에서 다시 로그인해야 합니다. 이전 주소의 연결을 따로 설정하지 않으면 기존 신청 링크가 중단됩니다.</p>
      <label>현재 기관 코드 확인<input required name="previous" placeholder={tenantLabel(org.slug)} autoComplete="off" spellCheck={false}/></label>
      <p className="muted">현재 코드 {tenantLabel(org.slug)}</p>
      <OrganizationAddress label="새 기관 주소" value={slug} onChange={change} invalid={!!slug&&(!url||url.slug===org.slug)}/>
      {url&&<CustomerLinks slug={slug} preview/>}
    </Modal>}
    {dialog==="logout"&&<Modal title="모든 접속을 종료할까요?" danger save="로그아웃" close={()=>open(undefined)} onSave={async()=>{
      await request(path+"/logout","POST",{revision:org.revision},user.csrf,undefined,"platform");
      open(undefined);onSaved("기관의 모든 접속을 종료했습니다.");
    }}>
      <p><strong>{org.name}</strong>의 관리자와 회원을 로그아웃합니다. 키오스크 연결은 유지됩니다.</p>
    </Modal>}
  </div>;
}

function ChangeDetails({entry, user, close}: {entry: Change; user: Operator; close: () => void}) {
  const {action, name, login, created_at, org_id, snapshot: record} = entry;
  const title = record && "workspace" in record ? entry.workspace_title ?? record.workspace : actions[action] ?? action;
  return <Modal inspector title={title} close={close}>
    <section className="inspector-section">
      <dl className="details">
        {org_id && <><dt>기관</dt><dd><a className="op-link" href={"#"+org_id}>{name || "기관 설정"}</a></dd></>}
        <dt>기록 번호</dt><dd>{entry.id}</dd>
        <dt>운영자</dt><dd>{login}</dd>
        <dt>변경 시각</dt><dd><time dateTime={created_at}>{updated(created_at)}</time></dd>
      </dl>
    </section>
    {record && ("staff_login" in record ? <section className="inspector-section">
      <h3>변경 대상</h3>
      <dl className="details">
        <dt>운영자 아이디</dt><dd>{record.staff_login}</dd>
        <dt>계정 ID</dt><dd><CopyValue label="운영자 계정 ID" value={record.target_id}/></dd>
      </dl>
    </section> : "workspace" in record ? <section className="inspector-section">
      <h3>기관 업무 기록</h3>
      <dl className="details">
        {record.site_id && <><dt>사업장 ID</dt><dd><CopyValue label="사업장 ID" value={record.site_id}/></dd></>}
        {record.target_id && <><dt>대상 ID</dt><dd><CopyValue label="대상 ID" value={record.target_id}/></dd></>}
        <dt>감사 기록 ID</dt><dd><CopyValue label="감사 기록 ID" value={record.audit_id}/></dd>
      </dl>
    </section> : "device_id" in record ? <section className="inspector-section">
      <h3>기기 승인 내역</h3>
      <dl className="details">
        <dt>사업장</dt><dd>{record.site}</dd>
        <dt>기기</dt><dd>{record.device}</dd>
        <dt>앱 버전</dt><dd>{appVersion(record.app_version) || "확인 전"}</dd>
        {record.camera && <><dt>인증 방식</dt><dd>{cameraLabels[record.camera]}</dd></>}
        {record.previous_expires && <><dt>기존 만료</dt><dd>{localDate(record.previous_expires).replace("T"," ")}</dd></>}
        <dt>변경 후</dt><dd>{record.expires ? localDate(record.expires).replace("T"," ")+" 만료" : "승인 중지"}</dd>
        <dt>단말 ID</dt><dd><CopyValue label="단말 ID" value={record.device_id}/></dd>
      </dl>
      <p>승인 시각은 한국 시간 기준입니다.</p>
      {org_id && <a className="op-link" href={"#"+org_id+"/approvals"}>현재 승인 상태 보기</a>}
    </section> : "publication" in record ? <section className="inspector-section">
      <h3>발행 정보</h3>
      <dl className="details">
        <dt>업데이트</dt><dd>{record.kind==="app"?"앱":"환영 화면"} #{record.publication}</dd>
        <dt>운영체제</dt><dd>{record.platforms.join(", ")}</dd>
      </dl>
    </section> : <>
      <section className="inspector-section">
        <h3>변경 당시 기관 설정</h3>
        <dl className="details">
          {record.subject && <><dt>{action==="address"?"이전 주소":action==="branding"?"표시 설정":"대상 계정"}</dt>
            <dd>{action==="address" ? tenantLabel(record.subject)+".mvpass.kr" : record.subject}</dd></>}
          <dt>기관명</dt><dd>{record.name}</dd>
          {record.slug && <><dt>기관 주소</dt><dd>{tenantLabel(record.slug)}.mvpass.kr</dd></>}
          <dt>이용 등급</dt><dd>{user.plans[record.plan]}</dd>
          <dt>상태</dt><dd>{record.enabled?"이용 중":"일시 중지"}</dd>
          {record.admin_hours && <>
            <dt>관리자 로그인</dt><dd>{record.admin_hours}시간</dd>
            <dt>회원 로그인</dt><dd>{record.member_hours}시간</dd>
            <dt>QR 유효 시간</dt><dd>{record.qr_seconds}초</dd>
            <dt>사전 신청</dt><dd>{record.advance_days}일</dd>
          </>}
        </dl>
      </section>
      <section className="inspector-section">
        <h3>사용 기능 {record.features.length}개</h3>
        {!!record.extras?.length && <p className="op-added">등급 외 추가 · {labels(user.options,record.extras)}</p>}
        {Array.from(new Set(user.options.filter(o=>record.features.includes(o.key)).map(o=>o.group))).map(group=>
          <div key={group} className="journal-features"><h4>{group}</h4>
            <p>{user.options.filter(o=>o.group===group && record.features.includes(o.key)).map(o=>o.name).join(", ")}</p>
          </div>)}
      </section>
    </>)}
  </Modal>;
}

export function History({org,user,revision}:WorkspaceProps & {org?:Customer}) {
  const [type,choose]=useState("");
  const state=useHistorySearch();
  const {page,setPage}=state;
  const params={...state.filters,org_id:org?.id,category:type};
  const [detail, inspect] = useState<Change>();
  const {data,error}=useResource<{items:Change[];total:number}>("/changes"+query({...params,offset:page*25}),revision,0,"platform");
  return <>
    {!org&&<div className="op-title"><div><h1>변경 이력</h1><p>기관 업무와 설정 변경, 운영자 접속 기록을 확인하세요.</p></div></div>}
    <section className="desk-register" aria-label="변경 이력 목록">
    <div className="op-tools"><div role="group" aria-label="기록 구분">
      {[["","전체"],["customer","기관 설정"],["workspace","기관 업무"],["account","계정 관리"],...(!org?[["session","운영자 접속"]]:[])].map(([key="",text])=>
        <button key={key} aria-pressed={key===type} onClick={()=>{choose(key);setPage(0);}}>{text}</button>)}
    </div>
      <div className="export-actions">
        {data && <span className="list-count" role="status">총 <b>{data.total.toLocaleString()}건</b></span>}
        <ExcelButton area="platform" name="변경 이력" disabled={state.pending || !data} path={"/changes"+query({...params,excel:"true"})}/>
      </div>
    </div>
    <HistoryFilters state={state} platform/>
    {!data?<Loading error={error}/>:data.items.length?<>
      <div className="surface">
        <div className="journal-row journal-head" aria-hidden>
          <span>변경 내용</span><span>대상</span><span>운영자</span><span>변경 시각</span>
        </div>
        <ul className="op-journal">{data.items.map(entry=>{
          const {id,action,created_at,login,name,snapshot:s}=entry;
          const title=s && "workspace" in s ? entry.workspace_title ?? s.workspace : actions[action]??action;
          const target = s && "staff_login" in s ? s.staff_login : s && "workspace" in s ? "기관 업무" : s && "device_id" in s ? s.site+" · "+s.device :
            s && "publication" in s ? (s.kind==="app"?"앱":"환영 화면")+" #"+s.publication :
            action==="address" && s?.subject ? tenantLabel(s.subject) : s?.subject ?? "";
          return <li key={id}>
            <button type="button" className="journal-row" aria-haspopup="dialog" onClick={()=>inspect(entry)}>
              <strong>{title}</strong>
              <span>{name || (!target && "서비스 운영")}{target && <small>{target}</small>}</span>
              <span>{login}</span>
              <time dateTime={created_at}>{updated(created_at)}</time>
              <ChevronRight size={16} aria-hidden/>
            </button>
          </li>;
        })}</ul>
      </div>
      <Pager total={data.total} page={page} size={25} set={setPage}/>
    </>:<Empty>표시할 기록이 없습니다.</Empty>}
    </section>
    {detail && <ChangeDetails entry={detail} user={user} close={()=>inspect(undefined)}/>}
  </>;
}
