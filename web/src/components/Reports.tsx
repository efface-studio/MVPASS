import { auditTitle } from "@/lib/audit";
import { allowed, can, hasAttendance } from "@/lib/features";
import { Picker } from "./Picker";
import { ApplicationWork } from "./ApplicationWork";
import { CalendarField } from "./CalendarField";
import { useState, type FormEvent } from "react";
import { ArrowRight, ChevronRight, Download, Search, Tablet, UserRoundCheck, WifiOff, X } from "lucide-react";
import { errorText, exportSheet, koreanTime, query, stamp, textField, useResource } from "@/lib/api";
import { deviceStatus, deviceTone, needsApproval, needsAttention } from "@/lib/deviceStatus";
import type { Audit, Context, Filter, Log, Page, Summary, Visit } from "@/lib/types";
import { ListSearch } from "./ListSearch";
import { CopyValue } from "./CopyValue";
import { Empty, Loading, Modal, Pager, Pill } from "./Shared";
import { HourlyActivity } from "./ActivityChart";
import { DashboardViews, PeriodInsights } from "./PeriodInsights";
import { applicationKinds, type Kind, type RequestState } from "@/lib/applications";
import { confirmationMethod, VisitRows } from "./Services";

const result = {
  approved: ["승인", "good"], denied: ["거부", "bad"], reported: ["오프라인 승인 보고", "info"], unconfirmed: ["미확인", "warn"],
} as const;

function LogRows({ data, concise = false }: { data: Log[]; concise?: boolean }) {
  if (!data.length) return <Empty>조건에 맞는 인증 기록이 없습니다.</Empty>;
  return <div className="table-scroll" role="region" aria-label="인증 기록 표" tabIndex={0}>
    <table className="record-list"><thead><tr><th>인증 시각</th><th>사용자</th><th>사업장</th><th>키오스크</th><th>결과</th>
      {!concise && <><th>사유</th><th>인증 방식</th></>}<th>연결</th></tr></thead>
      <tbody>{data.map(item => <tr key={item.device_id + item.id}>
        <td data-label="인증 시각" className="nums">{stamp(item.occurred_at)}</td><td data-label="사용자">{item.user_name ?? "—"}</td>
        <td data-label="사업장">{item.site_name}</td><td data-label="키오스크">{item.device_name}</td>
        <td data-label="결과"><Pill tone={result[item.result][1]}>{result[item.result][0]}</Pill></td>
        {!concise && <><td data-label="사유">{item.explanation}</td><td data-label="인증 방식">얼굴인식</td></>}
        <td data-label="연결" className="muted">{item.mode === "online" ? "온라인" : "오프라인"}</td>
      </tr>)}</tbody></table>
  </div>;
}

const requestLabels: Record<RequestState, string> = {
  waiting: "순번 대기", pending: "승인 대기", approved: "승인·신청 완료", declined: "반려",
  canceled: "취소", in_use: "이용 중", completed: "이용 완료", expired: "기한 만료",
};

export function Dashboard({ ctx, initialTrends = false }: { ctx: Context; initialTrends?: boolean }) {
  const [showStats, select] = useState(initialTrends);
  const { session } = ctx;
  const usage = allowed(session, "visits");
  const requests = allowed(session, "applications");
  if (!ctx.sites.length || (!usage && !requests)) return <Today ctx={ctx}/>;
  const kinds: Kind[] = ["room", "visitor", "item"];
  const unit = "건" as const;
  return <div className="dashboard-body">
    <DashboardViews active={showStats} onChange={select}/>
    {showStats ? <PeriodInsights revision={ctx.revision} site={ctx.site} metrics={[
      ...(hasAttendance(session) ? [{ key: "attendance", label: "출석", unit }] : []),
      ...(can(session, "reservation") ? [{ key: "reservation", label: "예약 이용", unit }] : []),
      ...kinds.filter(key => can(session, key)).map(key => ({ key, label: applicationKinds[key].title, unit })),
    ]} breakdowns={[
      ...(usage ? [{ key: "methods", label: "출석·이용 확인 방법", names: confirmationMethod, unit }] : []),
      ...(requests ? [{ key: "applications", label: "신청 처리 상태", names: requestLabels, unit }] : []),
    ]}/> : <Today ctx={ctx}/>}
  </div>;
}

function Today({ ctx }: { ctx: Context }) {
  const summary = useResource<Summary>("/dashboard"+query({site_id:ctx.site}),ctx.revision,5000);
  const attendance = hasAttendance(ctx.session);
  const usage = allowed(ctx.session,"visits");
  const reservations = can(ctx.session,"reservation");
  const kiosk = can(ctx.session,"kiosk");
  const visits = useResource<Page<Visit>>(usage&&summary.data?.date ? "/visits"+query({site_id:ctx.site,limit:7,day:summary.data.date}) : null,ctx.revision,5000);
  const d = summary.data;
  if (!d) return <Loading shape="dashboard" error={summary.error}/>;
  if (!d.sites) return <section className="surface start">
    <h2>첫 사업장을 등록하세요</h2>
    <p>사업장에서 사용할 기능을 설정하세요.</p>
    {ctx.session.role === "owner" && <button className="btn primary" onClick={() => ctx.go("sites")}>사업장 관리 <ArrowRight /></button>}
  </section>;
  const face = can(ctx.session, "face");
  const priority = (device: Context["devices"][number]) =>
    needsAttention(device) ? 0 : face && needsApproval(device) ? 1 : 2;
  const terminals = ctx.devices.filter(x => x.state !== "wiped").sort((a, b) => priority(a) - priority(b));
  return <div className="stack">
    {(usage||kiosk) && <section className="metrics" aria-label="운영 요약">
      {attendance && <button onClick={()=>ctx.go("visits",{purpose:"attendance",day:d.date})}><span>오늘 출석</span>
        <strong>{d.attendance.toLocaleString()}<small>건</small></strong><em>활성 사용자 {d.people.toLocaleString()}명</em></button>}
      {reservations && <button onClick={()=>ctx.go("bookings")}><span>예약 이용</span>
        <strong>{d.redeemed.toLocaleString()}<small>건</small></strong><em>남은 예약 {d.scheduled.toLocaleString()}건</em></button>}
      {kiosk && <button onClick={()=>ctx.go("devices")}><span>온라인 키오스크</span>
        <strong>{d.online}<small>/ {d.devices}대</small></strong><em>오프라인 {d.offline}대 · 오류 {d.errors}대</em></button>}
      {can(ctx.session,"face") && <button onClick={()=>ctx.go("logs",{result:"denied",day:d.date})}><span>서버 인증 실패</span>
        <strong className={d.denied ? "negative" : ""}>{d.denied.toLocaleString()}<small>건</small></strong><em>미확인 {d.unconfirmed}건</em></button>}
    </section>}
    {usage && d.unique_visitors != null && <section className="today-brief" aria-label="오늘 이용 요약">
      <button type="button" onClick={() => ctx.go("visits", {day:d.date})}>
        <span>실이용자</span><strong>{d.unique_visitors.toLocaleString()}명</strong>
        <small>출석·예약 이용 중복 제외</small><ChevronRight aria-hidden/>
      </button>
      {kiosk && <button type="button" onClick={() => ctx.go("visits", {day:d.date})}>
        <span>오프라인 기록</span><strong>{d.offline_visits.toLocaleString()}건</strong>
        <small>서버에 도착한 기록 기준</small><ChevronRight aria-hidden/>
      </button>}
      {reservations && <button type="button" onClick={() => ctx.go("bookings")}>
        <span>시작 후 미입장</span><strong>{d.waiting.toLocaleString()}건</strong>
        <small>{d.next_start ? "다음 예약 " + stamp(d.next_start, false).slice(0, 5) : "오늘 추가 일정 없음"}</small>
        <ChevronRight aria-hidden/>
      </button>}
    </section>}
    {allowed(ctx.session,"applications") && <ApplicationWork ctx={ctx}/>}
    <div className={usage?"overview":"stack"}>
      {usage && <div className="desk">
        <HourlyActivity data={d} attendance={attendance} reservations={reservations}/>
        <section className="surface recent">
          <div className="section-head"><h2>최근 출석·이용</h2><button className="link" onClick={()=>ctx.go("visits",{day:d.date})}>전체 보기 <ChevronRight/></button></div>
          {!visits.data ? <Loading error={visits.error}/> : visits.data.items.length ?
            <VisitRows rows={visits.data.items} compact/> :
            <div className="no-visits">
              <UserRoundCheck size={42} strokeWidth={1.55} aria-hidden="true"/>
              <h3>오늘은 아직 출석 기록이 없습니다</h3>
              <p>기록이 생기면 이름과 소속, 이용 시각이 표시됩니다.</p>
            </div>}
          <p className="caption">{can(ctx.session,"manual")&&<span>담당자 확인 {d.manual}건</span>}5초마다 갱신</p>
        </section>
      </div>}
      <aside className="desk side" aria-label="운영 정보">
        {kiosk && <section className="issues"><div className="section-head"><h2>키오스크</h2>
          <button className="link" onClick={() => ctx.go("devices")}>관리 <ChevronRight /></button></div>
          {terminals.length ? <ul>{terminals.slice(0,5).map(d=><li key={d.id}><button onClick={()=>ctx.go("devices",{device_id:d.id})}>
            {d.online || d.state === "new" ? <Tablet/> : <WifiOff/>}
            <span>{d.name}<small>{d.site_name}{d.last_seen && " · "+stamp(Date.parse(d.last_seen)/1000,false)}{face && needsApproval(d) && " · 얼굴 승인 필요"}</small></span>
            <Pill tone={deviceTone(d)}>{deviceStatus(d)}</Pill></button></li>)}</ul>
            : <Empty>연결할 키오스크를 등록해 주세요.</Empty>}
        </section>}
        <div className="scope-count">
          <button onClick={()=>ctx.go("sites")}>사업장 <b>{d.sites}곳</b><ChevronRight/></button>
          {can(ctx.session,"people") && <button onClick={()=>ctx.go("people")}>활성 사용자 <b>{d.people.toLocaleString()}명</b><ChevronRight/></button>}
          {reservations && <button onClick={()=>ctx.go("bookings")}>남은 예약 <b>{d.scheduled.toLocaleString()}건</b><ChevronRight/></button>}
        </div>
      </aside>
    </div>
  </div>;
}

const limit = 30;
export function HistoryPage({ ctx, filter }: { ctx: Context; filter: Filter }) {
  const start=filter.day ? koreanTime(filter.day+"T00:00") : undefined;
  const [params, set] = useState<Record<string,string | number | undefined>>({ user_id:filter.user_id,device_id:filter.device_id,result:filter.result,since:start,until:start ? start+86400 : undefined });
  const [page, setPage] = useState(0);
  const [error, setError] = useState("");
  const filters = { ...params, site_id:ctx.site };
  const logs = useResource<Page<Log>>("/logs" + query({ ...filters, limit, offset: page*limit }),ctx.revision,15000);
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const from = textField(values,"from"), to = textField(values,"to");
    const since = from ? koreanTime(from+"T00:00") : undefined;
    const until = to ? koreanTime(to+"T00:00")+86400 : undefined;
    if (since && until && since >= until) { setError("조회 기간을 확인하세요."); return; }
    setError("");
    setPage(0);
    set({ user_id:filter.user_id,device_id:filter.device_id,q:textField(values,"q"),mode:textField(values,"mode"),
      result:textField(values,"result"), since, until });
  }
  async function download() {
    try {
      await exportSheet("/logs.xlsx"+query(filters),"MovePass-인증기록.xlsx");
    } catch (err) { setError(errorText(err)); }
  }
  return <section className="surface">
    <form className="filters" onSubmit={apply}>
      {filter.label && <button type="button" className="btn" onClick={() => ctx.go("logs")}>{filter.label}<X size={15}/></button>}
      <label className="search"><Search size={16}/><input type="search" name="q" placeholder="사용자, 사업장, 단말 검색" aria-label="기록 검색" maxLength={80}/></label>
      <Picker name="result" label="결과" defaultValue={filter.result ?? ""} options={[
        {value:"",label:"모든 결과"},...Object.entries(result).map(([value,text])=>({value,label:text[0]}))]}/>
      <Picker name="mode" label="연결 상태" options={[{value:"",label:"모든 연결"},{value:"online",label:"온라인"},{value:"offline",label:"오프라인"}]}/>
      <CalendarField name="from" defaultValue={filter.day} label="조회 시작일"/><CalendarField name="to" defaultValue={filter.day} label="조회 종료일"/>
      <button className="btn primary">조회</button>
      {ctx.session.role !== "auditor" && can(ctx.session,"xlsx") && <button className="btn" type="button" onClick={download}><Download />엑셀</button>}
    </form>
    {error && <p className="notice error" role="alert">{error}</p>}
    {logs.data ? <><LogRows data={logs.data.items} /><Pager page={page} set={setPage} size={limit} total={logs.data.total}/></> : <Loading error={logs.error}/>}
  </section>;
}

const auditPageSize = 15;

export function AuditPage({ ctx }: { ctx: Context }) {
  const [term, search] = useState("");
  const [action, select] = useState("");
  const [page, setPage] = useState(0);
  const [detail, inspect] = useState<Audit>();
  const data = useResource<Audit[]>("/audit" + query({site_id:ctx.site}),ctx.revision);
  if (!data.data) return <Loading error={data.error}/>;
  const devices = new Map(ctx.devices.map(d => [d.id, d]));
  const sites = new Map(ctx.sites.map(site => [site.id, site.name]));
  const actionsHere = Array.from(new Set(data.data.map(row => row.action)));
  const title = auditTitle;
  const operators = new Set(data.data.filter(row => row.platform_actor).map(row => row.actor_id));

  function identify(id: string) {
    if (operators.has(id)) return "서비스 운영자";
    const device = devices.get(id);
    return device ? device.site_name + " · " + device.name : sites.get(id);
  }
  function source(id: string | null, full = false) {
    if (!id) return "—";
    const name = identify(id);
    const login = devices.get(id)?.kiosk_login;
    return <>
      {name && <b>{name}</b>}{login && <small>{login}</small>}
      {full ? <CopyValue label="ID" value={id}/> :
        !name && <code title={id}>{id.length > 15 ? id.slice(0,8) + "…" + id.slice(-4) : id}</code>}
    </>;
  }

  const needle = term.trim().toLowerCase();
  const matching = data.data.filter(row => {
    if (action && row.action !== action) return false;
    if (!needle || title(row.action).toLowerCase().includes(needle)) return true;
    return [row.actor_id, row.target_id].some(id => id && [id, identify(id), devices.get(id)?.kiosk_login]
      .some(value => value?.toLowerCase().includes(needle)));
  });
  const current = Math.min(page, Math.max(0, Math.ceil(matching.length / auditPageSize) - 1));
  return <section aria-label="최근 관리 작업">
    <div className="list-tools audit-tools">
      <div className="list-filters" role="search" aria-label="감사 기록 검색">
        <ListSearch label="감사 기록 필터" value={term} placeholder="작업, 기기명, 아이디, ID"
          onChange={q => {search(q); setPage(0);}}/>
        <Picker label="작업 종류" value={action} onChange={value => {select(value); setPage(0);}}
          options={[{label:"전체 작업",value:""}, ...actionsHere.map(value => ({label:title(value), value}))]}/>
      </div>
      <span className="list-count" role="status">최근 {data.data.length}건 중 <b>{matching.length}건</b></span>
    </div>
    <div className="surface">
      {!matching.length ? <Empty>{data.data.length ? "조건에 맞는 작업이 없습니다." : "아직 기록된 관리 작업이 없습니다."}</Empty> :
        <div className="table-scroll audit-region" role="region" aria-label="감사 기록 표">
          <table className="audit-table">
            <thead><tr><th>작업</th><th>작업 시각</th><th>실행자</th><th>대상</th><th><span className="sr-only">상세</span></th></tr></thead>
            <tbody>{matching.slice(current * auditPageSize, (current + 1) * auditPageSize).map(a =>
              <tr key={a.id}>
                <td><strong>{title(a.action)}</strong></td>
                <td><time dateTime={a.created_at}>{stamp(Date.parse(a.created_at)/1000)}</time></td>
                <td>{source(a.actor_id)}</td><td>{source(a.target_id)}</td>
                <td><button type="button" aria-label={title(a.action) + " 상세 보기"} className="icon" aria-haspopup="dialog"
                  onClick={() => inspect(a)}><ChevronRight aria-hidden/></button></td>
              </tr>)}</tbody>
          </table>
        </div>}
      <Pager total={matching.length} page={current} set={setPage} size={auditPageSize}/>
    </div>
    {detail && <Modal inspector title="감사 기록 상세" close={() => inspect(undefined)}>
      <section className="inspector-section">
        <h3>{title(detail.action)}</h3>
        <p>{new Intl.DateTimeFormat("ko-KR",{dateStyle:"long", timeStyle:"medium",timeZone:"Asia/Seoul"}).format(new Date(detail.created_at))} · 한국 시간</p>
      </section>
      <section className="inspector-section audit-id"><h3>실행자</h3>{source(detail.actor_id, true)}</section>
      <section className="inspector-section audit-id"><h3>대상</h3>{source(detail.target_id, true)}</section>
    </Modal>}
  </section>;
}
