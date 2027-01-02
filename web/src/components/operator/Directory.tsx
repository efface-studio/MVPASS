import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowRight, Building2, CalendarPlus, ChevronRight, CircleCheck, CirclePause, Clock3, History,
  Inbox, Layers, Pencil, Plus, RotateCcw, ScanFace, Search, Settings2, ShieldCheck,
} from "lucide-react";
import { Picker } from "../Picker";
import { ExcelButton } from "../ExcelButton";
import { tenantLabel } from "@/lib/tenantAddress";
import { WorkspaceLinks } from "./WorkspaceLinks";
import { ChannelLabels } from "./FeatureChannels";
import { query, useResource } from "@/lib/api";
import type { Plan } from "@/lib/features";
import { ListSearch } from "../ListSearch";
import { Empty, Loading, Pill } from "../Shared";
import { DashboardViews, PeriodInsights } from "../PeriodInsights";
import { DeskHeading } from "../desk/DeskHeading";
import { RecordGrid, useGridOrder, type Column } from "../desk/RecordGrid";
import { RecordIdentity } from "../desk/RecordIdentity";
import { extras, inquiryStatuses, tiers, updated, type Customer, type Operator, type WorkspaceProps } from "./options";

type Mode="list"|"access"|"staff";
type Counts={total:number;active:number};
type Overview=Counts & {
  inbox?: { new: number; active: number; waiting_day: number; today: number };
  recent:number; plans:(Counts & {plan:Plan})[]; features:(Counts & {key:string})[];
};
interface Directory {
  items:Customer[];
  total:number;
  all_count:number;
}
const pageTitles={list:"기업·기관 관리",access:"주소·이용 정책",staff:"기관 관리자"};
const stateLabels={"":"전체 상태",true:"이용 중",false:"일시 중지",recent:"최근 30일 신규"};
const date = new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul"});
const dateText = (iso:string)=>date.format(new Date(iso)).replaceAll("-",".");
const address=(row:Customer)=>tenantLabel(row.slug)+".mvpass.kr";
const link=(row:Customer,mode:Mode)=>"#"+row.id+(mode==="list"?"":"/"+mode);
const AddCustomer=()=> <a className="btn primary" href="#new"><Plus aria-hidden/>기관 추가</a>;
const status=(row:Customer)=><Pill tone={row.enabled?"good":"warn"}>{row.enabled?"이용 중":"일시 중지"}</Pill>;

type Accounts = "people" | "staff";
function directoryLink(row:Customer, view:Accounts) {
  return "#users"+query({view,org:row.id});
}

function CompanyPanel({row,user,mode,accounts}:{row:Customer;user:Operator;mode:Mode;accounts?:Accounts}) {
  const added=extras(user.options,row.plan,row.features).length;
  return <>
    <RecordIdentity name={row.name} value={address(row)}/>
    <dl className="desk-pairs">
      <div><dt>이용 상태</dt><dd>{status(row)}</dd></div>
      <div><dt>이용 등급</dt><dd>{user.plans[row.plan]}</dd></div>
      <div><dt>사용 기능</dt><dd>{row.features.length}개{added>0&&<small>등급 외 {added}개</small>}</dd></div>
      <div><dt>등록일</dt><dd><time dateTime={row.created_at} title={"최근 변경 "+updated(row.updated_at)}>{dateText(row.created_at)}</time></dd></div>
    </dl>
    {accounts==="people"&&(!row.enabled||!row.features.includes("people"))?
      <p className="desk-paused">{!row.enabled?"이용이 중지된 기관입니다.":"사용자 기능이 꺼져 있습니다."}</p> :
      accounts && <a className="btn primary desk-edit" href={directoryLink(row,accounts)}>
      {accounts==="people"?"사용자 명단 보기":"관리자 명단 보기"}<ArrowRight aria-hidden/>
    </a>}
    <a className="btn desk-edit" href={link(row,mode)}>
      <Pencil aria-hidden/>{mode==="list"?"기관 정보 수정":pageTitles[mode]+" 관리"}
    </a>
    <div className="desk-actions">
      <h4>빠른 설정</h4>
      {([["approvals","얼굴인식 기기 승인",ScanFace],["list","등급·기능",Layers],["staff","기관 관리자",ShieldCheck],
        ["access","주소·이용 정책",Settings2]] as const).map(([id,title,Icon])=>
        <a key={id} href={"#"+row.id+(id==="list"?"":"/"+id)}><Icon/>{title}<ChevronRight/></a>)}
    </div>
    {row.enabled?<WorkspaceLinks org={row} detail/>:<p className="desk-paused">이용 재개 후 기관 업무를 열 수 있어요.</p>}
  </>;
}

function PlanSummary({data,user,active,choose}:{data:Overview;user:Operator;active:string;choose:(name:string)=>void}) {
  const counts=tiers.map(plan=>({plan,n:data.plans.find(x=>x.plan===plan)?.total??0}));
  return <div className="desk-plans">
    <div><h2>등급별 기관</h2><a href="#features">등급 보기 <ChevronRight size={13}/></a></div>
    <div className="desk-totals-track" aria-hidden>{counts.map(({plan,n})=>
      n>0?<i key={plan} data-plan={plan} style={{flexGrow:n}}/>:null)}</div>
    <div className="desk-legend">{counts.map(({plan,n})=>
      <button key={plan} type="button" data-plan={plan} aria-pressed={active===plan} onClick={()=>choose(active===plan?"":plan)}>
        {user.plans[plan]} <strong>{n.toLocaleString()}</strong>
      </button>)}</div>
  </div>;
}

type QueueCounts = { inquiries?: number; approvals?: number };

function Totals({data,user,select,counts,state,plan}:{data:Overview;user:Operator;state:string;plan:string;select:(state:string,plan?:string)=>void;
  counts?:QueueCounts}) {
  return <>
    <section className="desk-summary" aria-label="기관 현황">
      <div className="desk-totals" role="group" aria-label="기관 목록 필터">
        {([["","전체 기관",data.total,Building2],["true","이용 중",data.active,CircleCheck],
          ["false","일시 중지",data.total-data.active,CirclePause],["recent","최근 30일 신규",data.recent,CalendarPlus]] as const)
          .map(([id,label,n,Icon])=>
            <button key={id} type="button" aria-pressed={id===state && (id!=="" || !plan)} onClick={()=>select(id)}>
              <span><Icon aria-hidden/>{label}</span><strong>{n.toLocaleString()}<small>곳</small></strong>
            </button>)}
      </div>
      <PlanSummary data={data} user={user} active={plan} choose={plan=>select("",plan)}/>
    </section>
    {data.inbox && <section className="desk-queue" aria-label="상담 및 승인 현황">
      <a href="#inquiries?status=new" title={"24시간 이상 대기 "+data.inbox.waiting_day.toLocaleString()+"건"}>
        <Inbox/>신규 문의<strong>{(counts?.inquiries ?? data.inbox.new).toLocaleString()}건</strong><ChevronRight/></a>
      <a href="#inquiries?status=active" title={"오늘 전체 접수 "+data.inbox.today.toLocaleString()+"건"}>
        <Clock3/>상담 중<strong>{data.inbox.active.toLocaleString()}건</strong><ChevronRight/></a>
      <a href="#approvals?status=pending" title={counts?.approvals===undefined?"승인 목록에서 확인":"얼굴인식 사용 신청"}>
        <ScanFace/>기기 승인 대기<strong>{counts?.approvals!==undefined ? counts.approvals.toLocaleString() + "대" : "—"}</strong><ChevronRight/></a>
    </section>}
  </>;
}

export function OrganizationList({user,revision,mode,filters,summary=false,accounts,counts}:WorkspaceProps & {
  mode:Mode;filters:URLSearchParams;summary?:boolean;accounts?:Accounts;counts?:QueueCounts;
}) {
  const [page,setPage]=useState(0);
  const [draft,edit]=useState(filters.get("q")?.slice(0,80)??"");
  const [q,search]=useState(draft);
  const [enabled,filter]=useState(["true","false"].find(x=>x===filters.get("enabled"))??"");
  const [plan,tier]=useState<string>(tiers.find(t=>t===filters.get("plan"))??"");
  const [feature,select]=useState<string>(user.options.find(o=>o.key===filters.get("feature"))?.key??"");
  const grid=useGridOrder();
  const criteria={q,enabled:enabled==="recent"?"":enabled,recent:enabled==="recent"?"true":"",plan,feature,...grid.query};
  const path="/organizations"+query({...criteria,offset:page*25});
  const {data,error}=useResource<Directory>(path,revision,60000,"platform");
  const overview=useResource<Overview>(summary?"/overview":null,revision,60000,"platform");
  function applyQuery(text:string) {
    const trimmed=text.trim().replace(/^https?:\/\//i,"").replace(/\.mvpass\.kr(?:\/.*)?$/i,"");
    search(trimmed);setPage(0);
  }
  useEffect(()=>{
    if (draft===q) return;
    const timer=window.setTimeout(()=>applyQuery(draft),280);
    return ()=>window.clearTimeout(timer);
  },[draft,q]);
  function reset(value="",level="") {
    edit("");search("");filter(value);tier(level);select("");setPage(0);
  }
  const columns:Column<Customer>[]=[
    {key:"name",title:"기관명 / 주소",width:"31%",render:row=><><strong>{row.name}</strong>
      <small title={address(row)}>{address(row)}</small></>},
    {key:"plan",title:"이용 등급",width:"19%",render:row=><span className="desk-tier" data-plan={row.plan}>{user.plans[row.plan]}</span>},
    {key:"features",title:"사용 기능",width:"16%",render:row=>row.features.length+"개"},
    {key:"enabled",title:"상태",width:"17%",render:status},
    {key:"created_at",title:"등록일",render:row=><time dateTime={row.created_at} title={"최근 변경 "+updated(row.updated_at)}>{dateText(row.created_at)}</time>},
  ];
  const bar=<>
    <form className="desk-find" role="search" onSubmit={e=>{e.preventDefault();applyQuery(draft);}}>
      <Search aria-hidden size={16}/>
      <input type="search" data-list-search aria-label="기관명 또는 기관 주소" placeholder="기관명, 주소 검색"
        maxLength={80} value={draft} onChange={e=>edit(e.target.value)}/><kbd aria-hidden>/</kbd>
    </form>
    <Picker label="이용 등급 필터" value={plan} onChange={value=>{tier(value);setPage(0);}}
      options={[{value:"",label:"전체 등급"},...tiers.map(value=>({value,label:user.plans[value]}))]}/>
    <Picker label="이용 상태 필터" value={enabled} onChange={value=>{filter(value);setPage(0);}}
      options={Object.entries(stateLabels).map(([value,label])=>({value,label}))}/>
    {!summary && <Picker label="사용 기능 필터" value={feature} onChange={value=>{select(value);setPage(0);}}
      options={[{value:"",label:"전체 기능"},...user.options.map(o=>({value:o.key,label:o.name}))]}/>}
    <button type="button" className="desk-reset" aria-label="검색 조건 초기화" title="검색 조건 초기화" onClick={()=>reset()}><RotateCcw/></button>
  </>;
  let top:ReactNode;
  if(summary) {
    top=overview.data ? <Totals data={overview.data} user={user} select={reset} counts={counts} state={enabled} plan={plan}/> :
      <Loading shape="dashboard" error={overview.error}/>;
  } else if(!accounts) {
    top=<DeskHeading title={pageTitles[mode]}>{mode==="list"&&<AddCustomer/>}</DeskHeading>;
  }
  return <div className={summary||accounts?"desk-content":"desk-content desk-page"}>
    {top}
    <RecordGrid title={accounts?"사용 기관 목록":"기업·기관 목록"} unit="곳" details="기관 상세" label={row=>row.name}
      className="desk-companies" list={data} all={overview.data?.total??data?.all_count} error={error}
      columns={columns} grid={grid} filters={bar} scope={path} page={page} move={setPage}
      file="기관 목록" sheet={"/organizations"+query({...criteria,excel:"true"})}
      empty={q||enabled||plan||feature?<>조건에 맞는 기관이 없습니다.<button type="button" className="link" onClick={()=>reset()}>검색 조건 초기화</button></>:"등록된 기관이 없습니다."}
      inspect={row=><CompanyPanel row={row} mode={mode} user={user} accounts={accounts}/>}
      open={row=>window.location.assign(accounts?directoryLink(row,accounts):link(row,mode))}/>
  </div>;
}

type OverviewProps = Pick<WorkspaceProps, "user" | "revision"> & { features?: boolean };

export function OverviewPage({ user, revision, features, counts, initialTrends=false }: OverviewProps & { initialTrends?: boolean; counts?:QueueCounts }) {
  const [showStats, selectView] = useState(initialTrends);
  if (features) return <FeatureUsage user={user} revision={revision}/>;
  return <div className="dashboard-body desk-page">
    <DeskHeading title="서비스 운영 현황">
      <a className="btn" href="#changes"><History aria-hidden/>변경 이력</a><AddCustomer/>
    </DeskHeading>
    <DashboardViews active={showStats} onChange={selectView} platform/>
    {showStats ? <PeriodInsights platform revision={revision} metrics={[
      { key: "organizations", label: "신규 기관", unit: "곳" },
      { key: "inquiries", label: "도입 문의", unit: "건" },
    ]} breakdowns={[
      { key: "plans", label: "신규 기관 이용 등급", names: user.plans, unit: "곳" },
      { key: "availability", label: "신규 기관 이용 상태", names: { enabled: "이용 중", paused: "일시 중지" }, unit: "곳" },
      { key: "inquiries", label: "도입 문의 상태", names: inquiryStatuses, unit: "건" },
    ]}/> : <OrganizationList user={user} revision={revision} mode="list" filters={new URLSearchParams()} summary counts={counts}/>}
  </div>;
}

function FeatureUsage({ user, revision }: OverviewProps) {
  const {data,error}=useResource<Overview>("/overview",revision,60000,"platform");
  const [term,filter]=useState("");
  const [category, selectCategory]=useState("");
  if(!data)return <Loading shape="table" error={error}/>;
  const groups=[...new Set(user.options.map(o=>o.group))];
  const matching=user.options.filter(o=>(!category || o.group===category) && (o.name+o.group).toLowerCase().includes(term.trim().toLowerCase()));
  const plans=<section className="op-plans">
    <div className="section-head"><h2>등급별 기관</h2></div>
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
  return <div className="stack">
    <div className="op-title"><div><h1>등급·기능</h1><p>등급별 기본 구성을 확인하고 기능을 사용하는 기관을 찾아보세요.</p></div><a className="btn" href="#list">기관별 설정 <ArrowRight/></a></div>
    {plans}
    <section className="surface op-matrix">
      <div className="section-head">
        <h2>사용 기능 <span>{matching.length}개</span></h2>
        <div role="search" aria-label="등급별 기능 찾기" className="matrix-filters">
          <ListSearch label="기능명 검색" placeholder="기능명 검색" value={term} onChange={filter}/>
          <Picker label="기능 분류" value={category} onChange={selectCategory}
        options={[{value:"",label:"전체 분류"},...groups.map(value=>({value,label:value}))]}/>
        </div>
        <div className="export-actions">
          <ExcelButton area="platform" name="사용 기능" path={"/feature-usage.xlsx"+query({q:term,category})}/>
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
}
