"use client";

import { SitePicker, WorkspaceBar } from "./WorkspaceBar";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Palette, ListChecks, ChartColumn, ArrowRight, Building2, CalendarDays, ClipboardList, Inbox, House, History, UserRoundCheck, Grip,
  Tablet, Users, X } from "lucide-react";
import { z } from "zod";
import { errorText, query, request, textField, useResource } from "@/lib/api";
import { allowed, can } from "@/lib/features";
import { origin } from "@/lib/publicSite";
import type { Context, Device, Filter, Session, Site, Tab } from "@/lib/types";
import { Brand, Loading } from "./Shared";
import { Performance } from "./Performance";
import { Dashboard, HistoryPage, AuditPage } from "./Reports";
import { Devices, People, Sites } from "./Management";
import { OrganizationBrand } from "./OrganizationBrand";
import { BrandSettings } from "./BrandSettings";
import type { Branding } from "@/lib/branding";
import { IntakeSettings } from "./IntakeSettings";
import { Applications } from "./Applications";
import { Bookings, Visits } from "./Services";

const nav = [
  ["dashboard", "운영 현황", House, "홈"],
  ["visits", "출석·이용 기록", UserRoundCheck, "출석"],
  ["bookings", "예약 관리", CalendarDays, "예약"],
  ["applications", "신청 관리", Inbox, "신청"],
  ["people", "사용자", Users, "사용자"],
  ["forms", "수집 항목 설정", ListChecks, "양식"],
  ["sites", "사업장", Building2, "사업장"],
  ["devices", "키오스크", Tablet, "키오스크"],
  ["logs", "인증 기록", History, "인증"],
  ["performance", "실적 보고서", ChartColumn, "실적"],
  ["audit", "감사 기록", ClipboardList, "감사"],
  ["branding", "로고·강조색", Palette, "디자인"],
] as const;

const loginData = z.object({
  organization: z.string().regex(/^[a-zA-Z0-9._-]{1,64}$/),
  login: z.string().regex(/^[a-zA-Z0-9._-]{1,64}$/),
  password: z.string().min(1).max(256),
});

type Institution = { name: string; slug: string; branding?: Branding };

function Login({ demo, done, organization }: { organization?: Institution; demo: boolean; done: (user: Session) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const result = loginData.safeParse({
      organization: organization?.slug ?? textField(f, "organization"), login: textField(f, "login"), password: f.get("password"),
    });
    if (!result.success) { setError("조직 코드와 계정, 비밀번호를 확인해 주세요."); return; }
    setBusy(true);
    try { done(await request<Session>("/login", "POST", result.data)); }
    catch (err) { setError(errorText(err)); setBusy(false); }
  }
  return <main className="signin">

    <section className="sign-panel"><form method="post" noValidate onSubmit={login}>
      <a className="sign-brand" href={organization?"/":"/home"} aria-label="MovePass 서비스 소개"><Brand /></a>
      {organization && <strong className="tenant-name">{organization.name}</strong>}
      <h1>관리자 로그인</h1>
      <p className="muted">{demo ? "테스트 계정에는 가상 정보만 입력하세요." : "출석과 예약, 신청을 관리할 계정으로 로그인하세요."}</p>
      {!organization&&<label>조직 코드<input name="organization" autoComplete="organization" placeholder="조직 코드" defaultValue={new URLSearchParams(location.search).get("org")??(demo?"facepass":"")} required maxLength={64}/></label>}
      <label>계정<input name="login" autoComplete="username" placeholder="계정" defaultValue={demo ? "admin" : ""} required maxLength={64}/></label>
      <label>비밀번호<input name="password" type="password" autoComplete="current-password" required maxLength={256} /></label>
      {error && <p className="notice error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? "확인 중" : "로그인"}<ArrowRight /></button>
    </form></section>

  </main>;
}

export function Console({ demo, tenant=false }: { demo: boolean; tenant?: boolean }) {
  const [session, setSession] = useState<Session | null>();
  const [organization, identify] = useState<Institution>();
  const [error, fail] = useState("");
  useEffect(()=>{
    if(!tenant)return;
    const abort=new AbortController();
    fetch("/v1/tenant/info",{cache:"no-store",signal:abort.signal})
      .then(response=>{if(!response.ok) throw Error("주소를 확인할 수 없습니다."); return response.json() as Promise<Institution>;})
      .then(value=>{if(!abort.signal.aborted) identify(value);})
      .catch(()=>{if(!abort.signal.aborted) fail("기관 정보를 불러올 수 없습니다. 주소를 확인하고 다시 시도해 주세요.");});
    return ()=>abort.abort();
  },[tenant]);
  const loggedIn=!!session;
  useEffect(() => {
    const abort = new AbortController();
    const logout = () => setSession(null);
    let busy=false;
    const update = async () => {
      if(busy||abort.signal.aborted||(loggedIn&&document.hidden))return;
      busy=true;
      try {
        const value=await request<Session>("/me", "GET", undefined, undefined, abort.signal);
        if(!abort.signal.aborted) setSession(previous=>previous?.csrf===value.csrf && previous.revision===value.revision &&
          previous.site_id===value.site_id && previous.role===value.role ? previous : value);
      }catch{ if(!abort.signal.aborted&&!loggedIn)setSession(null); }
      finally{ busy=false; }
    };
    window.addEventListener("fp:logout", logout);
    if(!loggedIn) void update();
    const timer=loggedIn?window.setInterval(update,10000):undefined;
    if(loggedIn){
      window.addEventListener("fp:permissions",update);
      window.addEventListener("focus",update);
      document.addEventListener("visibilitychange",update);
    }
    return () => {
      abort.abort();
      window.clearInterval(timer);
      window.removeEventListener("fp:logout", logout);
      window.removeEventListener("fp:permissions",update);
      window.removeEventListener("focus",update);
      document.removeEventListener("visibilitychange",update);
    };
  }, [loggedIn]);
  if (session === undefined || (tenant&&!organization)) return <Loading error={error}/>;
  return session ? <Workspace key={session.org_id+session.revision+session.csrf} session={session} demo={demo}
      onBrand={branding=>identify(prev=>prev?{...prev,branding}:prev)} signOut={() => setSession(null)} />
    : <OrganizationBrand name={organization?.name??""} branding={organization?.branding}>
      <Login done={setSession} organization={organization} demo={demo} />
    </OrganizationBrand>;
}

function currentTab(session: Session): Tab {
  if (typeof window === "undefined") return "dashboard";
  return nav.find(([id]) => "#" + id === window.location.hash && allowed(session,id))?.[0] ?? "dashboard";
}

function Workspace({ session, demo, signOut, onBrand }: { session: Session; demo: boolean; signOut: () => void; onBrand:(brand:Branding)=>void }) {
  const brand=useResource<Branding>("/branding",0);
  const [changed,updateBrand]=useState<Branding>();
  const [tab, setTab] = useState<Tab>(()=>currentTab(session));
  const [filter, setFilter] = useState<Filter>({});
  const [site, setSite] = useState(session.site_id ?? "");
  const [navigation, advance] = useState(0);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState("");
  const drawer = useRef<HTMLDialogElement>(null);
  const main = useRef<HTMLElement>(null);
  const sites = useResource<Site[]>("/sites", revision, 30000);
  const devices = useResource<Device[]>(can(session,"kiosk") ? "/devices" + query({ site_id: site }) : null, revision, 10000);
  const ready = !can(session,"kiosk") || !!devices.data;
  const locations = sites.data ?? [];
  const go = (id: Tab, criteria: Filter = {}) => {
    if(!allowed(session,id))return;
    if (location.hash !== "#" + id) history.pushState(null, "", "#" + id);
    setTab(id);
    setFilter(criteria);
    advance(n => n + 1);
    drawer.current?.close();
    window.scrollTo({ top: 0 });
    main.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const normalize=()=>{
      const next=currentTab(session);
      if(next==="dashboard" && nav.some(([id])=>"#"+id===location.hash && !allowed(session,id)))history.replaceState(null,"","#dashboard");
      return next;
    };
    normalize();
    const update = () => { setTab(normalize()); setFilter({}); };
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, [session]);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), 3200);
    return () => clearTimeout(timeout);
  }, [notice]);
  const refresh = (message?: string) => { setRevision(x => x + 1); setNotice(message ?? "새로고침했습니다."); };
  const changeSite = (id: string) => { setSite(id); setFilter({}); };
  const ctx: Context = { session, sites: locations, site, devices: devices.data ?? [], revision, demo, refresh, go, changeSite };
  const links = <nav aria-label="관리 메뉴">{nav.filter(([id])=>allowed(session,id)).map(([id, label, Icon, short]) => (
    <a key={id} href={"#" + id} aria-current={tab === id ? "page" : undefined}
      aria-label={label} onClick={e => {
        if (!e.metaKey && !e.ctrlKey && e.button === 0) { e.preventDefault(); go(id); }
      }}>
      <span className="rail-icon"><Icon aria-hidden="true" /></span>
      <span className="nav-short" aria-hidden="true">{short}</span>
      <span className="nav-full">{label}</span>
    </a>
  ))}</nav>;
  const name = nav.find(([id]) => id === tab)?.[1];
  const logout = async () => {
    try { await request("/logout", "POST", {}, session.csrf); signOut(); }
    catch (err) { setNotice(errorText(err)); }
  };
  const showMenu = () => drawer.current?.showModal();
  return <OrganizationBrand name={session.organization} branding={changed??brand.data}
    apply={value=>{updateBrand(value);onBrand(value);}}>
    <div className="shell">
    <a href="#content" className="skip">본문으로 이동</a>
    <WorkspaceBar ctx={ctx} showMenu={showMenu} logout={logout} ready={ready} />
    <aside className="rail">
      <button className="rail-toggle" aria-label="전체 메뉴" aria-haspopup="dialog" onClick={showMenu}><Grip /></button>
      {links}
    </aside>
    <dialog className="drawer" aria-label="전체 관리 메뉴" ref={drawer}>
      <header><Brand /><button className="icon" aria-label="메뉴 닫기" onClick={() => drawer.current?.close()}><X /></button></header>
      <SitePicker ctx={ctx} />
      {links}
      <a href={origin+"/#faq"} className="guide-link" target="_blank" rel="noopener noreferrer">이용 안내</a>
      <button className="btn" onClick={() => { drawer.current?.close(); void logout(); }}>로그아웃</button>
    </dialog>
    <div className="workarea">
      <main id="content" tabIndex={-1} ref={main}>
        <div className="page-title"><div><h1>{name}</h1>
          {tab === "dashboard" && <span className="muted">{new Intl.DateTimeFormat("ko-KR", { dateStyle: "full", timeZone: "Asia/Seoul" }).format(new Date())}</span>}
        </div>
        {site && <button type="button" className="mobile-site" onClick={showMenu} aria-label="사업장 변경">
          <Building2 size={15}/><span>{locations.find(s => s.id === site)?.name}</span>
        </button>}
        {tab === "dashboard" && session.role !== "auditor" && locations.length > 0 && can(session,"reservation","manual") && <div className="quick">
          {can(session,"reservation")&&<button className="btn" onClick={()=>go("bookings",{add:true})}><CalendarDays/>예약 등록</button>}
          {can(session,"manual")&&<button className="btn primary" onClick={()=>go("visits",{add:true})}><UserRoundCheck/>직접 출석 확인</button>}
        </div>}</div>
        {(sites.error || devices.error) && <Loading error={sites.error || devices.error} />}
        {sites.data && ready && <div key={site + tab + navigation}>
          {tab === "dashboard" && <Dashboard ctx={ctx} />}
          {tab === "visits" && <Visits ctx={ctx} filter={filter} />}
          {tab === "bookings" && <Bookings ctx={ctx} filter={filter} />}
          {tab === "applications" && <Applications ctx={ctx} filter={filter} />}
          {tab === "forms" && <IntakeSettings ctx={ctx} />}
          {tab === "branding" && (brand.data?<BrandSettings ctx={ctx}/>:<Loading error={brand.error}/>)}
          {tab === "sites" && <Sites ctx={ctx} />}
          {tab === "people" && <People ctx={ctx} initial={filter.query} add={filter.add} />}
          {tab === "devices" && <Devices ctx={ctx} focus={filter.device_id} add={filter.add} />}
          {tab === "logs" && <HistoryPage ctx={ctx} filter={filter} />}
          {tab === "performance" && <Performance ctx={ctx} />}
          {tab === "audit" && <AuditPage ctx={ctx} />}
        </div>}
        {(!sites.data || !ready) && !sites.error && !devices.error && <Loading />}
      </main>
    </div>
    {notice && <div className="toast" role="status">{notice}</div>}
  </div></OrganizationBrand>;
}
