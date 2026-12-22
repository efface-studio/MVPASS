"use client";

import { Picker } from "./Picker";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Building2, CalendarDays, ClipboardList, House, History, UserRoundCheck, LogOut, Menu, RefreshCw,
  Tablet, Users, X } from "lucide-react";
import { z } from "zod";
import { errorText, query, request, textField, useResource } from "@/lib/api";
import type { Context, Device, Filter, Session, Site, Tab } from "@/lib/types";
import { Brand, Loading } from "./Shared";
import { Dashboard, HistoryPage, AuditPage } from "./Reports";
import { Devices, People, Sites } from "./Management";
import { Bookings, Visits } from "./Services";

const nav = [
  ["dashboard", "운영 현황", House],
  ["visits", "출석·이용 기록", UserRoundCheck],
  ["bookings", "예약 관리", CalendarDays],
  ["people", "사용자", Users],
  ["sites", "사업장", Building2],
  ["devices", "키오스크", Tablet],
  ["logs", "인증 기록", History],
  ["audit", "감사 기록", ClipboardList],
] as const;

const loginData = z.object({
  organization: z.string().regex(/^[a-zA-Z0-9._-]{1,64}$/),
  login: z.string().regex(/^[a-zA-Z0-9._-]{1,64}$/),
  password: z.string().min(1).max(256),
});

function Login({ demo, done }: { demo: boolean; done: (user: Session) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const result = loginData.safeParse({
      organization: textField(f, "organization"), login: textField(f, "login"), password: f.get("password"),
    });
    if (!result.success) { setError("조직 코드와 계정, 비밀번호를 확인해 주세요."); return; }
    setBusy(true);
    try { done(await request<Session>("/login", "POST", result.data)); }
    catch (err) { setError(errorText(err)); setBusy(false); }
  }
  return <main className="signin">

    <section className="sign-panel"><form noValidate onSubmit={login}>
      <div className="sign-brand"><Brand /></div>
      <h1>관리자 로그인</h1>
      <p className="muted">{demo ? "테스트 계정에는 가상 정보만 입력하세요." : "출석과 예약을 관리할 계정으로 로그인하세요."}</p>
      <label>조직 코드<input name="organization" autoComplete="organization" placeholder="조직 코드" defaultValue="facepass" required maxLength={64}/></label>
      <label>계정<input name="login" autoComplete="username" placeholder="계정" defaultValue={demo ? "admin" : ""} required maxLength={64}/></label>
      <label>비밀번호<input name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
      {error && <p className="notice error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? "확인 중" : "로그인"}<ArrowRight /></button>
    </form></section>

  </main>;
}

export function Console({ demo }: { demo: boolean }) {
  const [session, setSession] = useState<Session | null>();
  useEffect(() => {
    const abort = new AbortController();
    const logout = () => setSession(null);
    window.addEventListener("fp:logout", logout);
    request<Session>("/me", "GET", undefined, undefined, abort.signal)
      .then(value => { if (!abort.signal.aborted) setSession(value); })
      .catch(() => { if (!abort.signal.aborted) setSession(null); });
    return () => { abort.abort(); window.removeEventListener("fp:logout", logout); };
  }, []);
  if (session === undefined) return <Loading />;
  return session ? <Workspace session={session} demo={demo} signOut={() => setSession(null)} /> : <Login done={setSession} demo={demo} />;
}

function currentTab(): Tab {
  if (typeof window === "undefined") return "dashboard";
  return nav.find(([id]) => "#" + id === window.location.hash)?.[0] ?? "dashboard";
}

function Workspace({ session, demo, signOut }: { session: Session; demo: boolean; signOut: () => void }) {
  const [tab, setTab] = useState<Tab>(currentTab);
  const [filter, setFilter] = useState<Filter>({});
  const [site, setSite] = useState(session.site_id ?? "");
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const drawer = useRef<HTMLDialogElement>(null);
  const main = useRef<HTMLElement>(null);
  const sites = useResource<Site[]>("/sites", revision, 30000);
  const devices = useResource<Device[]>("/devices" + query({ site_id: site }), revision, 10000);
  const locations = sites.data ?? [];
  const go = (id: Tab, criteria: Filter = {}) => {
    if (location.hash !== "#" + id) history.pushState(null, "", "#" + id);
    setTab(id);
    setFilter(criteria);
    drawer.current?.close();
    window.scrollTo({ top: 0 });
    main.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const update = () => { setTab(currentTab()); setFilter({}); };
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), 3200);
    return () => clearTimeout(timeout);
  }, [notice]);
  const refresh = (message?: string) => { setRevision(x => x + 1); setNotice(message ?? "새로고침했습니다."); };
  const changeSite = (id: string) => { setSite(id); setFilter({}); };
  const ctx: Context = { session, sites: locations, site, devices: devices.data ?? [], revision, demo, refresh, go, changeSite };
  const scope = <Picker label="사업장 범위" className="workspace-picker" value={site} onChange={changeSite}
    prefix={<Building2 size={17} aria-hidden="true"/>}
    options={[...(!session.site_id ? [{value:"",label:"전체 사업장"}] : []), ...locations.map(s=>({value:s.id,label:s.name}))]}/>;
  const links = <nav aria-label="관리 메뉴">{nav.map(([id, label, Icon]) => (
    <div className="nav-item" key={id}>
    {id === "dashboard" && <span>운영</span>}
    {id === "people" && <span>조직 관리</span>}
    {id === "logs" && <span>보안</span>}
    <a href={"#" + id} aria-current={tab === id ? "page" : undefined} onClick={e => {
      if (!e.metaKey && !e.ctrlKey && e.button === 0) { e.preventDefault(); go(id); }
    }}><Icon size={18} aria-hidden="true" />{label}{id==="devices" && !!devices.data?.length && <small className="devices-count">{devices.data.filter(d=>d.online && d.state==="paired").length}/{devices.data.length}</small>}</a></div>
  ))}</nav>;
  const name = nav.find(([id]) => id === tab)?.[1];
  const logout = async () => {
    try { await request("/logout", "POST", {}, session.csrf); signOut(); }
    catch (err) { setNotice(errorText(err)); }
  };
  const account = <div className="account"><span className="avatar" aria-hidden="true">{session.login.charAt(0).toUpperCase()}</span><div><b>{session.login}</b>
    <small>{{ owner: "조직 관리자", manager: "사업장 관리자", auditor: "조회 담당자" }[session.role]}</small></div>
    <button onClick={logout} className="icon" title="로그아웃" aria-label="로그아웃"><LogOut size={18} /></button></div>;
  return <div className="shell">
    <a href="#content" className="skip">본문으로 이동</a>
    <aside className="rail"><Brand />{scope}{links}{account}</aside>
    <dialog className="drawer" aria-label="관리 메뉴" ref={drawer}><header><Brand /><button className="icon" aria-label="메뉴 닫기" onClick={() => drawer.current?.close()}><X /></button></header>{scope}{links}{account}</dialog>
    <div className="workarea">
      <header className="topbar">
        <button className="menu icon" aria-label="메뉴 열기" onClick={() => drawer.current?.showModal()}><Menu /></button>
        <span className="org">{session.organization}</span><span className="top-label">{locations.find(s => s.id === site)?.name ?? "전체 사업장"}</span>
        {demo && <span className="demo" title="가상 데이터만 입력해 주세요">테스트 환경</span>}
        <div className="mobile-scope">{scope}</div>
        <button className="icon" onClick={() => refresh()} aria-label="새로고침" title="새로고침"><RefreshCw size={17} /></button>
      </header>
      <main id="content" tabIndex={-1} ref={main}>
        <div className="page-title"><div><h1>{name}</h1>
          {tab === "dashboard" && <span className="muted">{new Intl.DateTimeFormat("ko-KR", { dateStyle: "full", timeZone: "Asia/Seoul" }).format(new Date())}</span>}
        </div>
        {tab === "dashboard" && session.role !== "auditor" && locations.length > 0 && <div className="quick">
          <button className="btn" onClick={()=>go("bookings",{add:true})}><CalendarDays/>예약 등록</button>
          <button className="btn primary" onClick={()=>go("visits",{add:true})}><UserRoundCheck/>직접 출석 확인</button>
        </div>}</div>
        {(sites.error || devices.error) && <Loading error={sites.error || devices.error} />}
        {sites.data && devices.data && <div key={site + tab + JSON.stringify(filter)}>
          {tab === "dashboard" && <Dashboard ctx={ctx} />}
          {tab === "visits" && <Visits ctx={ctx} filter={filter} />}
          {tab === "bookings" && <Bookings ctx={ctx} filter={filter} />}
          {tab === "sites" && <Sites ctx={ctx} />}
          {tab === "people" && <People ctx={ctx} />}
          {tab === "devices" && <Devices ctx={ctx} focus={filter.device_id} />}
          {tab === "logs" && <HistoryPage ctx={ctx} filter={filter} />}
          {tab === "audit" && <AuditPage ctx={ctx} />}
        </div>}
        {(!sites.data || !devices.data) && !sites.error && !devices.error && <Loading />}
      </main>
    </div>
    {notice && <div className="toast" role="status">{notice}</div>}
  </div>;
}
