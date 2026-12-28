import { allowed, can } from "@/lib/features";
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
import { VisitRows } from "./Services";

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

function Chart({ data }: { data: Summary }) {
  const hours = Array.from({ length:24 }, (_, i) =>
    data.visit_hours.find(h => h.hour === i) ?? {hour:i,attendance:0,redeemed:0});
  const max = Math.max(4,...hours.map(h=>h.attendance+h.redeemed));
  const step = Math.ceil(max/4);
  const [hover, point] = useState<number>();
  const active = hover === undefined ? undefined : hours[hover];
  return <div className="chart">
    <div className="chart-label" aria-live="polite">
      {active ? String(active.hour).padStart(2,"0")+"시 · 출석 "+active.attendance+"건 · 예약 이용 "+active.redeemed+"건"
        : "한국 시간 기준 · 단위 건"}
    </div>
    <svg viewBox="0 0 600 200" role="img" aria-label="시간대별 출석 및 예약 이용 건수" onPointerLeave={()=>point(undefined)}>
      {[0,1,2,3,4].map(i => <g key={i}>
        <line x1="36" x2="596" y1={172 - i*38} y2={172 - i*38} stroke="#e6e9ef" strokeDasharray={i ? "3 4" : "0"}/>
        <text x="28" textAnchor="end" y={176 - i*38}>{i*step}</text>
      </g>)}
      {hours.map(({hour,attendance,redeemed})=>{
        const a=attendance*38/step, b=redeemed*38/step;
        return <g key={hour} transform={"translate("+(40+hour*23.2)+" 0)"} onPointerEnter={()=>point(hour)}>
          <rect x="-3" width="23" y="16" height="156" fill={hover===hour ? "#eef3ff" : "transparent"}/>
          <rect width="16" y={172-a} height={a} fill="#2554db" rx="2"/>
          <rect width="16" y={172-a-b} height={b} fill="#50b9b0" rx="2"/>
          {hour%3===0 && <text x="8" y="193" textAnchor="middle">{String(hour).padStart(2,"0")}시</text>}
        </g>;
      })}
    </svg>
    <details><summary>시간별 수치 보기</summary>
      <ul>{hours.map(h=><li key={h.hour}>{h.hour}시 · 출석 {h.attendance}, 예약 {h.redeemed}</li>)}</ul>
    </details>
  </div>;
}

export function Dashboard({ ctx }: { ctx: Context }) {
  const summary = useResource<Summary>("/dashboard"+query({site_id:ctx.site}),ctx.revision,5000);
  const attendance = can(ctx.session,"manual","qr","face","kiosk_login");
  const usage = allowed(ctx.session,"visits");
  const reservations = can(ctx.session,"reservation");
  const kiosk = can(ctx.session,"kiosk");
  const visits = useResource<Page<Visit>>(usage&&summary.data?.date ? "/visits"+query({site_id:ctx.site,limit:7,day:summary.data.date}) : null,ctx.revision,5000);
  const d = summary.data;
  if (!d) return <Loading error={summary.error}/>;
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
    {allowed(ctx.session,"applications") && <ApplicationWork ctx={ctx}/>}
    <div className={usage?"overview":"stack"}>
      {usage && <div className="desk">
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
        {attendance && reservations && d.attendance + d.redeemed > 0 && <section className="surface activity">
          <div className="section-head"><h2>시간대별 이용 현황</h2><div className="legend"><span>출석</span><span>예약 이용</span></div></div>
          <Chart data={d}/>
        </section>}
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

const actions: Record<string,string> = {
  "performance.pdf":"실적 PDF 저장","performance.excel":"실적 Excel 저장",
  "item.rules_updated":"물품별 대여 조건 변경","item.rules_reset":"물품별 대여 조건 해제",
  "room.rules_updated":"대관 예약 규칙 변경","room.rules_reset":"대관 예약 규칙 해제",
  "form.signup":"회원가입 항목 변경","form.room":"대관 항목 변경","form.item":"대여 항목 변경",
  "branding.updated":"기관 로고·강조색 변경",
  "center.guardian_verified":"법정대리인 동의 확인·가입 승인","center.member_joined":"센터 회원 가입",
  "center.withdrawn":"회원 탈퇴","center.blocked":"공간 이용불가 등록","center.unblocked":"공간 이용불가 해제",
  "center.arrived":"예약 방문 등록","center.walk_in":"빈 공간 현장 이용","center.finished":"공간 이용 종료",
  "center.review":"이용 실적 정정 이력 조회","center.corrected":"시설 이용 실적 정정","center.export":"시설 이용 실적 CSV 출력",
  "member.login":"회원 로그인","member.logout":"회원 로그아웃","application.member":"회원 신청 접수",
  "membership.settings":"회원 웹 설정 변경","membership.review":"가입 신청 조회","membership.approved":"회원 가입 승인",
  "membership.issue_login":"아이디 찾기 코드 발급","membership.issue_password":"비밀번호 재설정 코드 발급",
  "member.login_lookup":"회원 아이디 확인","member.password_reset":"회원 비밀번호 재설정",
  "member.password_changed":"회원 비밀번호 직접 변경",
  "membership.revoked":"웹 계정 해제","membership.declined":"회원 가입 반려",
  "signup.viewed":"가입 응답 조회","event.created":"행사 등록","event.updated":"행사 수정","event.results":"행사 응답 집계",
  "portal.kiosk_opened":"키오스크 접수 시작","portal.kiosk_closed":"키오스크 접수 중지","application.kiosk":"키오스크 신청 접수",
  "resource.pause":"신청 일시 중지","resource.resume":"신청 재개","resource.archive":"장소·물품 보관","resource.restore":"장소·물품 복구",
  "portal.issued":"신청 링크 발급","portal.closed":"신청 링크 중지","resource.created":"장소·물품 등록","resource.updated":"장소·물품 수정",
  "application.received":"온라인 신청 접수","application.created":"관리자 신청 접수","application.contact":"신청자 상세 조회",
  "application.withdrawn":"신청자 취소","application.approved":"신청 승인","application.declined":"신청 반려",
  "application.in_use":"이용 시작","application.completed":"이용 완료","application.canceled":"관리자 신청 취소","application.expired":"신청 정보 삭제",
  "local.expired":"보관 기한 만료 처리", "local.ticket":"기기 연결 코드 발급", "local.linked":"기존 사용자 연결", "local.ticket_rejected":"기기 연결 거부",
  "local.registered":"단말 사용자 연동", "local.retired":"단말 등록 해제", "local.attended":"단말 출석 동기화",
  "device.local_sync":"출석 동기화 설정", "device.moveface":"무브페이스 연결",
  "install.issued":"앱 설치 링크 발급", "install.shared":"앱 설치 링크 다시 보기", "install.revoked":"앱 설치 링크 회수",
  "operator.issued":"관리자 키 발급", "operator.revoked":"관리자 키 회수","operator.failed":"관리자 키 확인 실패",
  "club.created":"동아리 등록","club.updated":"동아리 정보 수정","club.applied":"동아리 가입 신청",
  "club.approved":"동아리 가입 승인","club.rejected":"동아리 가입 반려","club.cancelled":"동아리 신청 취소",
  "club.left":"동아리 탈퇴","club.member_removed":"동아리원 제외","club.role_changed":"동아리원 직책 변경",
  "club.manager_added":"동아리 담당자 지정","club.manager_removed":"동아리 담당자 해제",
  "club.post_created":"동아리 소식 등록","club.post_updated":"동아리 소식 수정","club.post_removed":"동아리 소식 삭제",
  "club.session_created":"동아리 활동 등록","club.session_removed":"동아리 활동 삭제","club.marked":"동아리 출석 처리",
  "club.check_opened":"동아리 출석 코드 발급","club.check_closed":"동아리 출석 코드 종료","club.checked":"회원 동아리 출석",
  "operator.intake_pause":"기기 접수 일시 정지","operator.intake_resume":"기기 접수 재개",
  "operator.verified":"관리자 키 확인","person.registered":"단말 사용자 등록","operator.registered":"사용자 등록 승인",
  "operator.attended":"직접 출석 확인","operator.redeemed":"예약 이용 확인",
  "reservation.created":"예약 등록","reservation.canceled":"예약 취소","visits.exported":"출석·이용 기록 내보내기",
  "admin.password_changed":"관리자 비밀번호 변경", "device.app_changed":"앱 변경으로 재검증 필요", "admin.created":"관리자 등록", login:"로그인", logout:"로그아웃", "site.created":"사업장 등록", "site.updated":"사업장 수정", "site.removed":"사업장 삭제",
  "person.created":"사용자 등록", "person.updated":"사용자 수정", "person.deleted":"사용자 삭제", "permission.updated":"권한 변경", "permission.removed":"소속 해제",
  "device.help":"키오스크 직원 호출", "device.help_accept":"직원 호출 확인", "device.help_complete":"응대 완료",
  "device.account_created":"키오스크 계정 생성", "device.account_login":"키오스크 로그인 확인",
  "device.account_reset":"키오스크 비밀번호 재설정", "device.account_replaced":"키오스크 기기 교체",
  "device.created":"단말 등록", "device.paired":"단말 연결", "device.block":"단말 중지", "device.resume":"단말 재개", "device.wipe":"폐기 요청", "device.wipe_confirmed":"폐기 확인",
  "device.reissue":"연결 정보 재발급", "device.trusted":"무결성 확인", "face.ticket":"얼굴 등록 코드 발급", "face.erased":"생체정보 삭제", "face.enrolled":"얼굴 등록",
  "logs.exported":"인증 기록 내보내기", "model.approved":"모델 승인", "model.disabled":"모델 중지", "templates.synced":"등록 정보 동기화", "model.downloaded":"모델 다운로드",
};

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
  const title = (action: string) => actions[action] ?? action;

  function identify(id: string) {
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
