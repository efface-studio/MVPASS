import { stamp } from "@/lib/api";
import { SessionDevices } from "./SessionDevices";
import { ChangeAdminPassword } from "./StaffAccess";
import { useState, type ReactNode } from "react";
import {
  ArrowLeft, Bell, Building2, CalendarPlus, CircleHelp, Inbox, KeyRound, LogOut, Menu, Monitor, Plus, RefreshCw,
  Settings2, Tablet, UserRoundCheck, UserRoundPlus,
} from "lucide-react";
import { tenantLabel } from "@/lib/tenantAddress";
import { can } from "@/lib/features";
import { origin } from "@/lib/publicSite";
import type { Context, Tab } from "@/lib/types";
import type { MenuItem } from "./WorkspaceNavigation";
import { AccountLabel, DeskActions } from "./desk/WorkspaceFrame";
import { UnifiedSearch } from "./UnifiedSearch";
import { Brand } from "./Shared";
import { ToolPopup } from "./ConsoleTools";
import { Picker } from "./Picker";
import { deviceStatus, needsAttention } from "@/lib/deviceStatus";

export function SitePicker({ ctx }: { ctx: Context }) {
  return <Picker label="사업장 범위" className="workspace-picker" value={ctx.site} onChange={ctx.changeSite}
    prefix={<Building2 size={16} aria-hidden="true" />}
    options={[...(!ctx.session.site_id ? [{value:"", label:"전체 사업장"}] : []),
      ...ctx.sites.map(s => ({ value:s.id, label:s.name }))]} />;
}

export function WorkspaceBar({ ctx, showMenu, logout, ready, items, children }: {
  items: MenuItem<Tab>[];
  children: ReactNode;
  ctx: Context; showMenu: () => void; logout: () => void; ready: boolean;
}) {
  const { session, devices, go } = ctx;
  const [dialog,open]=useState<"password"|"sessions">();
  const alerts = devices.filter(needsAttention);
  const account = session.platform ? "서비스 운영자" : { owner:"조직 관리자", manager:"사업장 관리자", auditor:"조회 담당자" }[session.role];

  return <><header className="topbar">
    {session.platform && <nav className="workspace-context" aria-label="서비스 운영자 기관 이동">
      <a href={location.pathname + "#list"}><ArrowLeft aria-hidden/>기관 목록</a>
      <strong title={session.organization}>{session.organization}</strong>
      <span>{tenantLabel(session.slug)}.mvpass.kr</span>
      <a href={location.pathname + "#" + session.org_id}><Settings2 aria-hidden/>기관 설정</a>
    </nav>}
    <button className="menu icon" aria-label="메뉴 열기" onClick={showMenu}><Menu /></button>
    <a href="#dashboard" className="brand-link" aria-label="MovePass 운영 현황"
      onClick={event => { if (!event.metaKey && !event.ctrlKey) { event.preventDefault(); go("dashboard"); } }}><Brand operator={session.platform}/></a>
    {session.platform ? <span className="workspace-operator">서비스 운영자</span>
      : <div className="workspace-identity">
        <span className="workspace-organization" title={session.organization}>{session.organization}</span>
        {ctx.demo && <span className="demo">테스트 환경</span>}
      </div>}
    {children}
    <div className="tools">
      <UnifiedSearch key={ctx.session.org_id+ctx.site} area="admin" ctx={ctx} items={items}/>
      <DeskActions/>
      <button className="tool-button refresh-tool" onClick={() => ctx.refresh()} aria-label="새로고침" data-tip="새로고침"><RefreshCw /></button>
      {can(session,"kiosk")&&<ToolPopup label="단말 알림" icon={<><Bell/>{alerts.length > 0 && <span className="rail-count">{alerts.length}</span>}</>}>
        {!ready ? <p>단말 정보를 확인할 수 없습니다.</p> : alerts.length === 0
          ? <p>현재 점검이 필요한 키오스크가 없습니다.</p>
          : alerts.map(d => <button key={d.id} className="tool-choice" onClick={() => go("devices", {device_id:d.id})}>
              <Tablet /><span>{d.name}<small>{d.site_name}</small></span><em>{d.assistance ? (d.assistance.accepted ? "응대 중" : "직원 호출") : d.operator_locked ? "관리자 키 잠김" : deviceStatus(d)}</em>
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
      <ToolPopup label="내 계정" className="account-tool" icon={<AccountLabel login={session.login}/>}>
        <div className="profile"><b>{session.login}</b><small>{session.organization} · {account}</small></div>
        {!session.platform && <>
          <small>로그인 만료 {stamp(session.expires_at)}</small>
          <button className="tool-choice" aria-haspopup="dialog" onClick={()=>open("sessions")}><Monitor/>로그인한 기기</button>
          <button className="tool-choice" aria-haspopup="dialog" onClick={()=>open("password")}><KeyRound/>비밀번호 변경</button>
        </>}
        <button className="tool-choice" onClick={logout}><LogOut/>로그아웃</button>
      </ToolPopup>
    </div>
  </header>
    {dialog==="password" && <ChangeAdminPassword csrf={session.csrf} close={()=>open(undefined)}/>}
    {dialog==="sessions" && <SessionDevices area="admin" csrf={session.csrf} close={()=>open(undefined)}/>}
  </>;
}
