import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Bell, Building2, CalendarPlus, CircleHelp, Inbox, LogOut, Menu, Plus, RefreshCw, Search,
  Tablet, UserRoundCheck, UserRoundPlus, X,
} from "lucide-react";
import { can } from "@/lib/features";
import { origin } from "@/lib/publicSite";
import type { Context } from "@/lib/types";
import { Brand } from "./Shared";
import { Layer, Picker } from "./Picker";
import { deviceStatus } from "./Reports";

export function SitePicker({ ctx }: { ctx: Context }) {
  return <Picker label="사업장 범위" className="workspace-picker" value={ctx.site} onChange={ctx.changeSite}
    prefix={<Building2 size={16} aria-hidden="true" />}
    options={[...(!ctx.session.site_id ? [{value:"", label:"전체 사업장"}] : []),
      ...ctx.sites.map(s => ({ value:s.id, label:s.name }))]} />;
}

type PopProps = {
  label: string;
  icon: ReactNode;
  className?: string;
  children: ReactNode;
};

function ToolPopup({ label, icon, className = "", children }: PopProps) {
  const id = useId();
  const [anchor, show] = useState<HTMLButtonElement | null>(null);
  return <>
    <button type="button" className={"tool-button " + className} aria-label={label} data-tip={label}
      aria-haspopup="dialog" aria-controls={anchor ? id : undefined} aria-expanded={!!anchor}
      onClick={event => show(anchor ? null : event.currentTarget)}>{icon}</button>
    {anchor && <Layer trigger={anchor} id={id} label={label} role="dialog" close={() => show(null)}>
      <div className="tool-pop" onClick={event => {
        if (event.target instanceof Element && event.target.closest("button,a")) {
          if (event.currentTarget.contains(document.activeElement)) anchor.focus({preventScroll:true});
          show(null);
        }
      }}>
        <div className="pop-title"><b>{label}</b>
          <button type="button" className="icon" aria-label="닫기"><X size={16}/></button>
        </div>
        {children}
      </div>
    </Layer>}
  </>;
}

function DirectorySearch({ ctx }: { ctx: Context }) {
  const input = useRef<HTMLInputElement>(null);
  const [expanded, expand] = useState(false);
  function search(e: FormEvent) {
    e.preventDefault();
    const query = input.current?.value.trim();
    if (!query) { input.current?.focus(); return; }
    ctx.go("people", { query });
    if (input.current) input.current.value = "";
    expand(false);
  }
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.isComposing || e.altKey || e.ctrlKey || e.metaKey ||
        document.querySelector("dialog[open], .picker-layer") ||
        (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable]"))) return;
      e.preventDefault();
      expand(true);
      input.current?.focus();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  useEffect(() => { if (expanded) input.current?.focus(); }, [expanded]);
  return <>
    <button className="tool-button mobile-search" aria-label="통합 검색 열기" onClick={() => expand(true)}><Search /></button>
    <form role="search" className={"directory-search" + (expanded ? " expanded" : "")} onSubmit={search}
      onKeyDown={e => { if (e.key === "Escape") { expand(false); input.current?.blur(); } }}>
      <button aria-label="사용자 찾기" className="find"><Search size={17} /></button>
      <input ref={input} type="text" name="directory" aria-keyshortcuts="/" aria-label="통합 사용자 검색"
        placeholder="이름, 소속, 사용자 번호 검색" autoComplete="off" maxLength={80} />
      <kbd aria-hidden="true">/</kbd>
      <button type="button" className="close-search" aria-label="검색 닫기" onClick={() => expand(false)}><X size={18}/></button>
    </form>
  </>;
}

export function WorkspaceBar({ ctx, showMenu, logout, ready }: {
  ctx: Context; showMenu: () => void; logout: () => void; ready: boolean;
}) {
  const { session, devices, go } = ctx;
  const alerts = devices.filter(device => device.state === "paired" && (!device.online ||
    (device.health && device.health !== "ok") || device.operator_locked));
  const account = { owner:"조직 관리자", manager:"사업장 관리자", auditor:"조회 담당자" }[session.role];

  return <header className="topbar">
    <button className="menu icon" aria-label="메뉴 열기" onClick={showMenu}><Menu /></button>
    <a href="#dashboard" className="brand-link" aria-label="MovePass 운영 현황"
      onClick={event => { if (!event.metaKey && !event.ctrlKey) { event.preventDefault(); go("dashboard"); } }}><Brand /></a>
    {ctx.demo && <span className="demo">테스트 환경</span>}
    <div className="tools">
      {can(session,"people")&&<DirectorySearch ctx={ctx} />}
      <button className="tool-button refresh-tool" onClick={() => ctx.refresh()} aria-label="새로고침" data-tip="새로고침"><RefreshCw /></button>
      {can(session,"kiosk")&&<ToolPopup label="단말 알림" icon={<><Bell/>{alerts.length > 0 && <span className="rail-count">{alerts.length}</span>}</>}>
        {!ready ? <p>단말 정보를 확인할 수 없습니다.</p> : alerts.length === 0
          ? <p>현재 점검이 필요한 키오스크가 없습니다.</p>
          : alerts.map(d => <button key={d.id} className="tool-choice" onClick={() => go("devices", {device_id:d.id})}>
              <Tablet /><span>{d.name}<small>{d.site_name}</small></span><em>{d.operator_locked ? "관리자 키 잠김" : deviceStatus(d)}</em>
            </button>)}
        <button className="tool-choice" onClick={() => go("devices")}><Tablet />전체 키오스크</button>
      </ToolPopup>}
      <a className="tool-button help-tool" aria-label="이용 안내" data-tip="이용 안내" href={origin+"/#faq"} target="_blank" rel="noopener noreferrer"><CircleHelp /></a>
      <div className="site-control"><SitePicker ctx={ctx}/></div>
      {session.role !== "auditor" && ctx.sites.length > 0 && ((session.role==="owner"&&can(session,"people"))||can(session,"reservation","visitor","manual","kiosk")) &&
        <ToolPopup label="빠른 등록" className="quick-tool" icon={<><Plus /><span>빠른 등록</span></>}>
          {session.role === "owner" && can(session,"people") && <button className="tool-choice" onClick={() => go("people",{add:true})}><UserRoundPlus />사용자 등록</button>}
          {can(session,"reservation")&&<button className="tool-choice" onClick={() => go("bookings",{add:true})}><CalendarPlus />예약 등록</button>}
          {can(session,"visitor")&&<button className="tool-choice" onClick={() => go("applications",{kind:"visitor",add:true})}><Inbox />행사 신청 등록</button>}
          {can(session,"manual")&&<button className="tool-choice" onClick={() => go("visits",{add:true})}><UserRoundCheck />직접 출석 확인</button>}
          {can(session,"kiosk")&&<button className="tool-choice" onClick={() => go("devices",{add:true})}><Tablet />키오스크 등록</button>}
        </ToolPopup>}
      <ToolPopup label="내 계정" className="account-tool" icon={<span className="avatar">{session.login.charAt(0).toUpperCase()}</span>}>
        <div className="profile"><b>{session.login}</b><small>{session.organization} · {account}</small></div>
        <button className="tool-choice" onClick={logout}><LogOut/>로그아웃</button>
      </ToolPopup>
    </div>
  </header>;
}
