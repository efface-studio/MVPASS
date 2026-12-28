import { ExcelButton } from "../ExcelButton";
import { tenantLabel } from "@/lib/tenantAddress";
import { WorkspaceLinks } from "./WorkspaceLinks";
import { ChannelLabels } from "./FeatureChannels";
import { useState } from "react";
import { ArrowRight, Building2, ChevronRight, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { query, textField, useResource } from "@/lib/api";
import type { Plan } from "@/lib/features";
import { ListSearch } from "../ListSearch";
import { Empty, Loading, Pager, Pill } from "../Shared";
import { DashboardViews, PeriodInsights } from "../PeriodInsights";
import { extras, inquiryStatuses, tiers, updated, type Customer, type Operator, type WorkspaceProps } from "./options";

interface Directory {
  items:Customer[];
  total:number;
  all_count:number;
  active:number;
}

type Mode="list"|"access"|"staff";
const pageTitles={
  list:["기업·기관 관리","기관명을 눌러 설정을 바꾸거나, 사용자 관리와 기관 업무를 바로 여세요."],
  access:["주소·이용 정책","기관을 선택해 전용 주소와 로그인 시간, QR 유효 시간, 신청 기간을 변경하세요."],
  staff:["기관 관리자","기관을 선택해 소속 사업장과 관리자별 이용 상태를 확인하세요."],
};

export const AddCustomer=()=> <a className="btn primary" href="#new"><Plus aria-hidden/>기관 추가</a>;

export function OrganizationRows({rows,user,mode="list",compact=false}:{
  rows:Customer[];user:Operator;mode?:Mode;compact?:boolean;
}) {
  const manage = !compact && mode === "list";
  return <div className={"op-directory"+(compact?" compact":manage?" op-workspaces":"")}>
    <div className="op-directory-head" aria-hidden="true"><div className="op-row op-columns"><span>기업·기관명 / 기관 주소</span>
      <span>이용 등급</span><span>사용 기능</span><span>상태</span><span>최근 변경</span><span/></div>{manage&&<span>바로가기</span>}</div>
    <ul aria-label="기관 목록">{rows.map(row=>{
      const n=extras(user.options,row.plan,row.features).length;
      const address = tenantLabel(row.slug) + ".mvpass.kr";
      return <li key={row.id}>
        <a className="op-row" href={"#"+row.id+(mode==="list"?"":"/"+mode)}>
          <span className="op-name"><Building2 aria-hidden/><span><strong>{row.name}</strong>
            <small title={address}>{address}</small></span></span>
          <span>{user.plans[row.plan]}</span><span>{row.features.length}개 기능{n>0&&<small className="op-added">등급 외 {n}개</small>}</span>
          <span><Pill tone={row.enabled?"good":"warn"}>{row.enabled?"이용 중":"일시 중지"}</Pill></span>
          <time dateTime={row.updated_at}>{updated(row.updated_at)}</time><ChevronRight aria-hidden size={18}/>
        </a>
        {manage && (row.enabled ? <WorkspaceLinks org={row}/> : <span className="op-paused">이용 재개 후 가능</span>)}
      </li>;
    })}</ul>
  </div>;
}

export function OrganizationList({user,revision,mode,filters}:WorkspaceProps & {mode:Mode;filters:URLSearchParams}) {
  const [page,setPage]=useState(0);
  const [q,search]=useState(filters.get("q")?.slice(0,80)??"");
  const [status,filter]=useState(filters.get("enabled")??"");
  const [plan,tier]=useState(tiers.find(t=>t===filters.get("plan"))??"");
  const [feature,select]=useState(user.options.find(o=>o.key===filters.get("feature"))?.key??"");
  const list=useResource<Directory>("/organizations"+query({q,enabled:status,plan,feature,offset:page*25}),revision,0,"platform");
  const [title,description]=pageTitles[mode];
  const filtered=!!(q||status||plan||feature);
  return <>
    <div className="op-title"><div><h1>{title}</h1><p>{description}</p></div><div className="actions wrap"><ExcelButton area="platform" name="기관 목록" path={"/organizations"+query({q,enabled:status,plan,feature,excel:"true"})}/>{mode==="list"&&<AddCustomer/>}</div></div>
    <div className="op-tools">
      <div role="group" aria-label="이용 상태">
        {[["","전체",list.data?.all_count],["true","이용 중",list.data?.active],["false","일시 중지",list.data&&list.data.all_count-list.data.active]].map(([id,label,count])=>
          <button type="button" key={String(id)} aria-pressed={id===status} onClick={()=>{filter(String(id));setPage(0);}}>{label}<span>{count}</span></button>
        )}
      </div>
      <form className="search" role="search" key={q} onSubmit={e=>{
        e.preventDefault();setPage(0);search(textField(new FormData(e.currentTarget),"keyword").replace(/^https?:\/\//i,"").replace(/\.mvpass\.kr(?:\/.*)?$/i,""));
      }}>
        <Search aria-hidden size={16}/><input name="keyword" maxLength={80} defaultValue={q} type="search" aria-label="기관명 또는 기관 주소" placeholder="기관명 또는 기관 주소" onChange={e=>{if(!e.target.value){search("");setPage(0);}}}/>
        <button type="submit" className="btn">검색</button>
      </form>
    </div>
    <div className="op-filter-row">
      <SlidersHorizontal size={16} aria-hidden/>
      <select aria-label="이용 등급 필터" value={plan} onChange={e=>{tier(e.target.value);setPage(0);}}>
        <option value="">전체 등급</option>{tiers.map(t=><option value={t} key={t}>{user.plans[t]}</option>)}
      </select>
      <select aria-label="사용 기능 필터" value={feature} onChange={e=>{select(e.target.value);setPage(0);}}>
        <option value="">전체 기능</option>{user.options.map(o=><option value={o.key} key={o.key}>{o.name}</option>)}
      </select>
      {filtered&&<button className="link" onClick={()=>{tier("");select("");filter("");search("");setPage(0);}}><X/>초기화</button>}
      <span className="muted" aria-live="polite">{list.data&&"총 "+list.data.total.toLocaleString()+"곳"}</span>
    </div>
    {!list.data ? <Loading error={list.error}/> : list.data.items.length ? <>
      <OrganizationRows rows={list.data.items} user={user} mode={mode}/>
      <Pager total={list.data.total} page={page} size={25} set={setPage}/>
    </>:<Empty>{filtered?"조건에 맞는 기관이 없습니다.":"등록된 기관이 없습니다. 기관 추가를 눌러 첫 기관을 개설하세요."}</Empty>}
  </>;
}

type Counts={total:number;active:number};
type Overview=Counts & {
  inbox?: { new: number; active: number; waiting_day: number; today: number };
  recent:number;plans:(Counts & {plan:Plan})[];features:(Counts & {key:string})[];latest:Customer[]};

type OverviewProps = Pick<WorkspaceProps, "user" | "revision"> & { features?: boolean };

export function OverviewPage({ user, revision, features, initialTrends=false }: OverviewProps & { initialTrends?: boolean }) {
  const [showStats, selectView] = useState(initialTrends);
  if (features) return <CurrentOverview user={user} revision={revision} features/>;
  return <div className="dashboard-body">
    <div className="op-title"><div><h1>서비스 운영 현황</h1><p>{new Intl.DateTimeFormat("ko-KR",{dateStyle:"full",timeZone:"Asia/Seoul"}).format(new Date())}</p></div>
      <div className="quick"><a className="btn" href="#changes">변경 이력</a><AddCustomer/></div>
    </div>
    <DashboardViews active={showStats} onChange={selectView} platform/>
    {showStats ? <PeriodInsights platform revision={revision} metrics={[
      { key: "organizations", label: "신규 기관", unit: "곳" },
      { key: "inquiries", label: "도입 문의", unit: "건" },
    ]} breakdowns={[
      { key: "plans", label: "신규 기관 이용 등급", names: user.plans, unit: "곳" },
      { key: "availability", label: "신규 기관 이용 상태", names: { enabled: "이용 중", paused: "일시 중지" }, unit: "곳" },
      { key: "inquiries", label: "도입 문의 상태", names: inquiryStatuses, unit: "건" },
    ]}/> : <CurrentOverview user={user} revision={revision}/>}
  </div>;
}

function CurrentOverview({ user, revision, features }: OverviewProps) {
  const {data,error}=useResource<Overview>("/overview",revision,60000,"platform");
  const pending=useResource<{total:number}>(features ? null : "/face-approvals?status=pending",revision,60000,"platform");
  const [term,filter]=useState("");
  const [category, selectCategory]=useState("");
  if(!data)return <Loading shape={features ? "table" : "dashboard"} error={error}/>;
  const groups=[...new Set(user.options.map(o=>o.group))];
  const matching=user.options.filter(o=>(!category || o.group===category) && (o.name+o.group).toLowerCase().includes(term.trim().toLowerCase()));
  const plans=<section className="op-plans">
    <div className="section-head"><h2>등급별 기관</h2>{!features&&<a className="link" href="#features">기능 보기<ChevronRight/></a>}</div>
    {tiers.map(plan=>{
      const item=data.plans.find(p=>p.plan===plan);
      const count=item?.total??0;
      return <a key={plan} href={"#list?plan="+plan}>
        <strong>{user.plans[plan]}</strong>
        <span>{count.toLocaleString()}곳<ChevronRight size={14} aria-hidden/></span>
        <progress max={Math.max(1,data.total)} value={count} aria-label={user.plans[plan]+" 기관 비중"}/>
      </a>;
    })}
  </section>;
  if(features)return <div className="stack">
    <div className="op-title"><div><h1>등급·기능</h1><p>등급별 기본 구성을 확인하고 기능을 사용하는 기관을 찾아보세요.</p></div><a className="btn" href="#list">기관별 설정 <ArrowRight/></a></div>
    {plans}
    <section className="surface op-matrix">
      <div className="section-head"><div className="actions wrap"><h2>사용 기능 <span>{matching.length}개</span></h2>
          <ExcelButton area="platform" name="사용 기능" path={"/feature-usage.xlsx"+query({q:term,category})}/></div>
        <div role="search" aria-label="등급별 기능 찾기" className="matrix-filters">
          <ListSearch label="기능명 검색" placeholder="기능명 검색" value={term} onChange={filter}/>
          <select aria-label="기능 분류" value={category} onChange={e=>selectCategory(e.target.value)}>
            <option value="">전체 분류</option>
            {groups.map(group=><option key={group}>{group}</option>)}
          </select>
        </div>
      </div>
      <div className="op-gridrow head"><span>기능명</span><span>기본 제공 등급</span><span>이용 중 / 전체</span><span/></div>
      {groups.map(group=>{
        const options=matching.filter(o=>o.group===group);
        return options.length>0&&<section key={group}><h3>{group}</h3>{options.map(o=>{
          const n=data.features.find(item=>item.key===o.key);
          return <a key={o.key} href={"#list?feature="+o.key} className="op-gridrow"><b>{o.name}<ChannelLabels feature={o.key}/></b>
            <span>{user.plans[o.minimum]}{o.minimum!=="institution"&&" 이상"}</span>
            <span>{n?.active??0} / {n?.total??0}곳</span><ChevronRight size={16} aria-hidden/></a>;
        })}</section>;
      })}
      {!matching.length&&<Empty>일치하는 기능이 없습니다.<button type="button" className="link"
        onClick={()=>{filter(""); selectCategory("");}}>필터 초기화</button></Empty>}
    </section>
  </div>;
  return <div className="stack">
    <section className="metrics" aria-label="기관 현황">
      {([["전체 기관",data.total,"list"],["이용 중",data.active,"list?enabled=true"],["일시 중지",data.total-data.active,"list?enabled=false"]] as const).map(([label,n,link])=>
        <button key={label} onClick={()=>{location.hash=String(link);}}><span>{label}</span><strong>{n.toLocaleString()}<small>곳</small></strong></button>)}
      <div><span>최근 30일 신규</span><strong>{data.recent.toLocaleString()}<small>곳</small></strong></div>
    </section>
    {data.inbox && <section className="today-brief" aria-label="상담 및 승인 현황">
      <a href="#inquiries?status=new"><span>신규 문의</span><strong>{data.inbox.new.toLocaleString()}건</strong>
        <small>24시간 이상 대기 {data.inbox.waiting_day.toLocaleString()}건</small><ChevronRight aria-hidden/></a>
      <a href="#inquiries?status=active"><span>상담 중</span><strong>{data.inbox.active.toLocaleString()}건</strong>
        <small>오늘 전체 접수 {data.inbox.today.toLocaleString()}건</small><ChevronRight aria-hidden/></a>
      <a href="#approvals?status=pending"><span>기기 승인 대기</span>
        <strong>{pending.data ? pending.data.total.toLocaleString() + "대" : "—"}</strong>
        <small>{pending.error ? "승인 목록에서 확인" : "얼굴인식 사용 신청"}</small><ChevronRight aria-hidden/></a>
    </section>}
    <div className="overview">
      <section className="surface">
        <div className="section-head"><h2>기업·기관 관리</h2><a className="link" href="#list">전체 보기<ChevronRight/></a></div>
        {data.latest.length>0?<OrganizationRows user={user} rows={data.latest} compact/>:<Empty>기관을 추가하면 이곳에서 관리할 수 있습니다.</Empty>}
      </section>
      <div className="desk side">{plans}
        <section className="op-links"><h2>빠른 설정</h2>
          <a href={pending.data?.total ? "#approvals?status=pending" : "#approvals"}>
            얼굴인식 기기 승인
            {!!pending.data?.total && <span className="op-waiting">승인 대기 {pending.data.total.toLocaleString()}대</span>}
            <ChevronRight size={16} aria-hidden/>
          </a>
          {([["list","기관별 기능 설정"],["staff","관리자 접속 관리"],["access","기관 주소·이용 정책"]] as const).map(([id,label])=>
            <a href={"#"+id} key={id}>{label}<ChevronRight size={16} aria-hidden/></a>)}
        </section>
      </div>
    </div>
  </div>;
}
