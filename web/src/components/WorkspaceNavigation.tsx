import { useState, type ReactNode, type RefObject, type MouseEvent } from "react";
import { LayoutGrid, PanelLeft, PanelTop, PanelLeftClose, PanelLeftOpen, X, type LucideIcon } from "lucide-react";
import { Brand } from "./Shared";

export interface MenuItem<T> {
  id: T;
  label: string;
  short: string;
  group: string;
  icon: LucideIcon;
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
        return <a key={group} href={"#" + id} aria-current={group === active ? "true" : undefined}
          onClick={event => follow(event, id, navigate)}>{group}</a>;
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
  const [compact, setCompact] = useState(false);
  const label = operator ? "운영 메뉴" : "관리 메뉴";
  const active = items.find(item => item.id === current)?.group;
  const itemLink = ({id, icon: Icon, short, label}: MenuItem<T>) =>
    <a key={id} href={"#" + id} aria-current={current === id ? "page" : undefined}
      aria-label={label} title={label} onClick={event => follow(event, id, navigate)}>
      <span className="rail-icon"><Icon aria-hidden="true" /></span>
      <span className="nav-short" aria-hidden="true">{short}</span>
      <span className="nav-full">{label}</span>
    </a>;
  const links = <nav aria-label={label}>
    {Array.from(new Set(items.map(item => item.group))).map(group =>
      <div className="nav-group" key={group}>
        <p>{group}</p>
        {items.filter(item => item.group === group).map(itemLink)}
      </div>
    )}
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
    <aside className="rail" data-compact={compact}>
      <div className="rail-head">
        {allMenus}
        <button type="button" className="icon rail-resize" aria-label={compact ? "사이드바 펼치기" : "사이드바 접기"}
          aria-expanded={!compact} onClick={() => setCompact(value => !value)}>
          {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
        </button>
      </div>
      {links}
    </aside>
    <dialog className="drawer" ref={drawer} aria-label={"전체 " + label}>
      <header><Brand operator={operator}/><button type="button" className="icon" aria-label="메뉴 닫기" onClick={() => drawer.current?.close()}><X/></button></header>
      {context}
      {links}
      {children}
    </dialog>
  </>;
}
