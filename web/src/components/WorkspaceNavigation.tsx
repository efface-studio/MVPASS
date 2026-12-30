import { useState, type ReactNode, type RefObject, type MouseEvent } from "react";
import { ChevronDown, LayoutGrid, PanelLeft, PanelTop, X, type LucideIcon } from "lucide-react";
import { WorkspaceRail } from "./WorkspaceRail";
import { Brand } from "./Shared";

export interface MenuItem<T> {
  id: T;
  label: string;
  short: string;
  group: string;
  icon: LucideIcon;
  count?: number;
}

const queueLabels: Record<string, string> = {
  applications: "승인 대기, 이용 기한 초과, 행사 대기자 확정 안내",
  clubs: "동아리 가입 심사",
  people: "회원 가입 및 추가 등록 심사",
  devices: "응대가 끝나지 않은 직원 호출",
  inquiries: "신규 도입 문의",
  approvals: "기기 승인 대기",
};

export function countDescription(count = 0, id?: string) {
  if (count <= 0) return undefined;
  const total = "확인할 업무 " + count.toLocaleString("ko-KR") + "건";
  return id && queueLabels[id] ? total + " · " + queueLabels[id] : total;
}

export function MenuCount({ count = 0 }: { count?: number }) {
  if (count <= 0) return null;
  return <span className="menu-count" aria-hidden="true">{count > 99 ? "99+" : count}</span>;
}

function groupCount<T>(items: MenuItem<T>[], group: string) {
  return items.reduce((sum, item) => item.group === group ? sum + (item.count ?? 0) : sum, 0);
}

type Placement = "side" | "top";

export function useMenuPlacement(operator = false) {
  const key = "mvpass.menu." + (operator ? "operator" : "admin");
  const [placement, setPlacement] = useState<Placement>(() => {
    try { return window.localStorage.getItem(key) === "top" ? "top" : "side"; }
    catch { return "side"; }
  });
  function select(next: Placement) {
    setPlacement(next);
    try { window.localStorage.setItem(key, next); }
    catch { /* Keep the selection in this session if local storage is disabled. */ }
  }
  return { placement, select };
}

interface MenuProps<T extends string> {
  items: MenuItem<T>[];
  current: T;
  navigate?: (id: T) => void;
}

function follow<T extends string>(event: MouseEvent<HTMLAnchorElement>, id: T, navigate?: (id:T) => void) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.currentTarget.closest("dialog")?.close();
  if (event.currentTarget.getAttribute("aria-current") === "true") {
    event.preventDefault();
    return;
  }
  if (navigate) {
    event.preventDefault();
    navigate(id);
  }
}

export function HeaderMenu<T extends string>({ items, current, navigate, layout }: MenuProps<T> & {
  layout: ReturnType<typeof useMenuPlacement>;
}) {
  const active = items.find(item => item.id === current)?.group;
  return <>
    {layout.placement === "top" && <nav className="workspace-groups" aria-label="업무 영역">
      {Array.from(new Set(items.map(item => item.group))).map(group => {
        const first = items.find(item => item.group === group);
        if (!first) return null;
        const id = group === active ? current : first.id;
        const count = groupCount(items, group);
        return <a key={group} href={"#" + id} aria-current={group === active ? "true" : undefined}
          title={countDescription(count)}
          onClick={event => follow(event, id, navigate)}>{group}<MenuCount count={count}/></a>;
      })}
    </nav>}
    <div className="menu-placement" role="group" aria-label="메뉴 배치">
      {([["top", "상단", PanelTop], ["side", "사이드", PanelLeft]] as const).map(([value, name, Icon]) =>
        <button key={value} type="button" title={name + " 메뉴"} aria-label={name + " 메뉴"}
          aria-pressed={layout.placement === value} onClick={() => layout.select(value)}>
          <Icon aria-hidden="true"/><span>{name}</span>
        </button>
      )}
    </div>
  </>;
}

interface NavigationProps<T extends string> extends MenuProps<T> {
  drawer: RefObject<HTMLDialogElement | null>;
  placement: Placement;
  operator?: boolean;
  context: ReactNode;
  children: ReactNode;
}

export function WorkspaceNavigation<T extends string>({
  drawer, items, current, operator, context, children, navigate, placement,
}: NavigationProps<T>) {
  const label = operator ? "운영 메뉴" : "관리 메뉴";
  const active = items.find(item => item.id === current)?.group;
  const itemLink = ({id, icon: Icon, short, label, count}: MenuItem<T>) =>
    <a key={id} href={"#" + id} aria-current={current === id ? "page" : undefined}
      aria-label={label}
      title={countDescription(count, id) ?? label} onClick={event => follow(event, id, navigate)}>
      <span className="rail-icon"><Icon aria-hidden="true" /></span>
      <span className="nav-short" aria-hidden="true">{short}</span>
      <span className="nav-full">{label}</span>
      <MenuCount count={count}/>
    </a>;
  const [folded, fold] = useState<string[]>([]);
  const [previous, setPrevious] = useState(current);
  if (previous !== current) {
    setPrevious(current);
    if (active && folded.includes(active)) fold(folded.filter(group=>group!==active));
  }
  const links = <nav aria-label={label}>
    {Array.from(new Set(items.map(item => item.group))).map(group => {
      const count = folded.includes(group) ? groupCount(items, group) : 0;
      return <div className="nav-group" key={group}>
        <button className="nav-heading" type="button" aria-expanded={!folded.includes(group)}
          title={countDescription(count)}
          onClick={()=>fold(folded.includes(group) ? folded.filter(value=>value!==group) : [...folded,group])}>
          {operator && group === "업무" ? "운영 관리" : group}<MenuCount count={count}/><ChevronDown size={14} aria-hidden/>
        </button>
        {items.filter(item => item.group === group && item.id !== "account").map(itemLink)}
      </div>;
    })}
    {items.filter(item => item.id === "account").map(item=>
      <div className="nav-group nav-account" key={item.id}>{itemLink(item)}</div>)}
  </nav>;
  const allMenus = <button type="button" className="rail-toggle" aria-label="전체 메뉴"
    aria-haspopup="dialog" onClick={() => drawer.current?.showModal()}>
    <LayoutGrid aria-hidden/><span>전체 메뉴</span>
  </button>;
  return <>
    {placement === "top" && <nav className="workspace-subnav" aria-label={label}>
      {allMenus}
      {items.filter(item => item.group === active).map(itemLink)}
    </nav>}
    <WorkspaceRail operator={operator} allMenus={allMenus}>{links}</WorkspaceRail>
    <dialog className="drawer" ref={drawer} aria-label={"전체 " + label}>
      <header><Brand operator={operator}/><button type="button" className="icon" aria-label="메뉴 닫기" onClick={() => drawer.current?.close()}><X/></button></header>
      {context}
      {links}
      {children}
    </dialog>
  </>;
}
