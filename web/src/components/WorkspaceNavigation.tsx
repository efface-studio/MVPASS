import { useState, type ReactNode, type RefObject } from "react";
import { LayoutGrid, PanelLeftClose, PanelLeftOpen, X, type LucideIcon } from "lucide-react";
import { Brand } from "./Shared";

interface MenuItem<T> {
  id: T;
  label: string;
  short: string;
  group: string;
  icon: LucideIcon;
}

interface NavigationProps<T extends string> {
  drawer: RefObject<HTMLDialogElement | null>;
  items: MenuItem<T>[];
  current: T;
  operator?: boolean;
  context: ReactNode;
  children: ReactNode;
  navigate?: (id: T) => void;
}

export function WorkspaceNavigation<T extends string>({
  drawer, items, current, operator, context, children, navigate,
}: NavigationProps<T>) {
  const [compact, setCompact] = useState(false);
  const label = operator ? "운영 메뉴" : "관리 메뉴";
  const links = <nav aria-label={label}>
    {Array.from(new Set(items.map(item => item.group))).map(group =>
      <div className="nav-group" key={group}>
        <p>{group}</p>
        {items.filter(item => item.group === group).map(({id, icon: Icon, short, label}) =>
          <a key={id} href={"#" + id} aria-current={current === id ? "page" : undefined}
            aria-label={label} title={label} onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
              drawer.current?.close();
              if (navigate) {
                event.preventDefault();
                navigate(id);
              }
            }}>
            <span className="rail-icon"><Icon aria-hidden="true" /></span>
            <span className="nav-short" aria-hidden="true">{short}</span>
            <span className="nav-full">{label}</span>
          </a>
        )}
      </div>
    )}
  </nav>;
  return <>
    <aside className="rail" data-compact={compact}>
      <div className="rail-head">
        <button className="rail-toggle" aria-label="전체 메뉴" aria-haspopup="dialog" onClick={() => drawer.current?.showModal()}>
          <LayoutGrid aria-hidden/><span>전체 메뉴</span>
        </button>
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
