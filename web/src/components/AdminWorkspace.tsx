"use client";

import dynamic from "next/dynamic";
import { StaffCalls } from "./StaffCalls";
import { SitePicker, WorkspaceBar } from "./WorkspaceBar";
import { useEffect, useRef, useState } from "react";
import { ListChecks, ChartColumn, Building2, CalendarDays, ClipboardList, Inbox, House, History, UserRoundCheck, Grip,
  Tablet, Users, UsersRound, X } from "lucide-react";
import { errorText, query, request, useResource } from "@/lib/api";
import { allowed, can } from "@/lib/features";
import { origin } from "@/lib/publicSite";
import type { Context, Device, Filter, Session, Site, Tab } from "@/lib/types";
import { Brand, Loading } from "./Shared";
import { Performance } from "./Performance";
import { Dashboard, HistoryPage, AuditPage } from "./Reports";
import { Devices, People, Sites } from "./Management";
import { OrganizationBrand } from "./OrganizationBrand";
import type { Branding } from "@/lib/branding";
import { IntakeSettings } from "./IntakeSettings";
import { Applications } from "./Applications";
import { Bookings, Visits } from "./Services";

const ClubAdmin = dynamic(()=>import("./clubs/ClubAdmin"), {loading:()=> <Loading/>});

const nav = [
  ["dashboard", "운영 현황", House, "홈"],
  ["visits", "출석·이용 기록", UserRoundCheck, "출석"],
  ["bookings", "예약 관리", CalendarDays, "예약"],
  ["applications", "신청 관리", Inbox, "신청"],
  ["clubs", "동아리 관리", UsersRound, "동아리"],
  ["people", "사용자", Users, "사용자"],
  ["forms", "수집 항목 설정", ListChecks, "양식"],
  ["sites", "사업장", Building2, "사업장"],
  ["devices", "키오스크", Tablet, "키오스크"],
  ["logs", "인증 기록", History, "인증"],
  ["performance", "실적 보고서", ChartColumn, "실적"],
  ["audit", "감사 기록", ClipboardList, "감사"],
] as const;

function currentTab(session: Session): Tab {
  if (typeof window === "undefined") return "dashboard";
  return nav.find(([id]) => "#" + id === window.location.hash && allowed(session,id))?.[0] ?? "dashboard";
}

export default function Workspace({ session, demo, signOut }: { session: Session; demo: boolean; signOut: () => void }) {
  const [tab, setTab] = useState<Tab>(()=>currentTab(session));
  const [filter, setFilter] = useState<Filter>({});
  const [site, setSite] = useState(session.site_id ?? "");
  const [navigation, advance] = useState(0);
  const [revision, setRevision] = useState(0);
  const brand=useResource<Branding>("/branding",revision);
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
  return <OrganizationBrand name={session.organization} branding={brand.data}>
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
      <button className="btn" onClick={() => { drawer.current?.close(); ctx.refresh(); }}>새로고침</button>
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
        {ready && can(session, "kiosk") && <StaffCalls ctx={ctx} />}
        {sites.data && ready && <div key={site + tab + navigation}>
          {tab === "dashboard" && <Dashboard ctx={ctx} />}
          {tab === "visits" && <Visits ctx={ctx} filter={filter} />}
          {tab === "bookings" && <Bookings ctx={ctx} filter={filter} />}
          {tab === "applications" && <Applications ctx={ctx} filter={filter} />}
          {tab === "clubs" && <ClubAdmin ctx={ctx} />}
          {tab === "forms" && <IntakeSettings ctx={ctx} />}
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
