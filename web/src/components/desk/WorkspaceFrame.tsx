import {
  createContext, useContext, useEffect, useRef, useState, type ReactNode,
} from "react";
import {
  ChevronDown, ChevronRight, Keyboard, Maximize2, Minimize2, PanelRight, Plus, Rows3, Rows4, X,
} from "lucide-react";
import { focusDialogTrigger, Modal } from "../Shared";
import { countDescription, MenuCount, type MenuItem } from "../WorkspaceNavigation";

interface Layout {
  compact: boolean;
  toggleDensity: () => void;
  focused: boolean;
  toggleFocus: () => void;
  shortcuts: () => void;
  panel: boolean;
  setPanel: (value:boolean) => void;
  hasPanel: boolean;
  registerPanel: (available:boolean) => void;
}

const Desk = createContext<Layout | null>(null);

export function useDesk() {
  const state = useContext(Desk);
  if (!state) throw new Error("관리 화면 안에서만 사용할 수 있습니다.");
  return state;
}

export function useDetailPanel(available:boolean) {
  const { registerPanel, panel, setPanel } = useDesk();
  useEffect(() => {
    registerPanel(available);
    return () => registerPanel(false);
  }, [registerPanel, available]);
  return { panel, setPanel };
}

function Shortcuts({ close }: { close: () => void }) {
  const {hasPanel} = useDesk();
  return <Modal title="키보드 단축키" close={close}>
    <dl className="desk-shortcuts">
      <div><dt>통합 검색</dt><dd><kbd>Ctrl / ⌘ + K</kbd></dd></div>
      <div><dt>{hasPanel ? "목록에서 검색" : "검색 열기"}</dt><dd><kbd>/</kbd></dd></div>
      {hasPanel && <>
        <div><dt>이전 행 또는 다음 행</dt><dd><kbd>↑</kbd> <kbd>↓</kbd></dd></div>
        <div><dt>선택한 항목 열기</dt><dd><kbd>Enter</kbd></dd></div>
        <div><dt>상세 패널 열기·닫기</dt><dd><kbd>[</kbd> <kbd>]</kbd></dd></div>
      </>}
      <div><dt>열린 창 닫기 · 집중 모드 종료</dt><dd><kbd>Esc</kbd></dd></div>
      <div><dt>단축키 안내</dt><dd><kbd>?</kbd></dd></div>
    </dl>
  </Modal>;
}

export function WorkspaceFrame({ children, className = "", placement, roleName, current }: {
  children: ReactNode; className?: string; placement:"side"|"top"; roleName:string; current:string;
}) {
  const [compact, density] = useState(false);
  const [focused, focus] = useState(false);
  const [help, showHelp] = useState(false);
  const [panel, setPanel] = useState(true);
  const [hasPanel, registerPanel] = useState(false);
  useEffect(() => {
    function handle(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
          document.querySelector("dialog[open], .picker-layer") ||
          (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]"))) return;
      if (event.key === "?") showHelp(true);
      else if (hasPanel && (event.key === "[" || event.key === "]")) setPanel(value => !value);
      else if (event.key === "Escape" && focused) focus(false);
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [focused, hasPanel]);
  const layout: Layout = {
    compact, toggleDensity: () => density(value => !value), focused, toggleFocus: () => focus(value => !value),
    shortcuts: () => showHelp(true), panel, setPanel, hasPanel, registerPanel,
  };
  return <Desk.Provider value={layout}>
    <div className={"shell desk-shell " + className} data-placement={placement} onClickCapture={focusDialogTrigger}
      data-density={compact ? "compact" : "normal"} data-focused={focused}>
      {children}
      <footer className="desk-status">
        <span className="desk-role">{roleName}</span>
        <span>{current}</span><ChevronRight aria-hidden size={12}/>
        <span>{hasPanel ? "목록" : compact ? "좁은 행" : "기본 행"}</span>
        <div>{hasPanel && <><kbd>↑ ↓</kbd> 행 이동 <kbd>Enter</kbd> 열기</>}
          <button type="button" onClick={layout.shortcuts}><kbd>?</kbd> 단축키</button>
        </div>
      </footer>
      {help && <Shortcuts close={() => showHelp(false)}/>}
    </div>
  </Desk.Provider>;
}

export function DeskActions() {
  const { shortcuts, hasPanel, panel, setPanel } = useDesk();
  return <>
    <button className="tool-button desk-keys" type="button" aria-label="단축키 안내" aria-haspopup="dialog"
      data-tip="키보드 단축키" onClick={shortcuts}><Keyboard/></button>
    {hasPanel && <button className="tool-button desk-panel-switch" type="button" aria-label="상세 패널"
      data-tip={panel ? "상세 접기" : "상세 펼치기"} aria-pressed={panel} onClick={() => setPanel(!panel)}><PanelRight/></button>}
  </>;
}

export function AccountLabel({ login }: { login:string }) {
  return <>
    <span className="avatar">{login.charAt(0).toUpperCase()}</span>
    <b title={login}>{login}</b><ChevronDown size={13} aria-hidden/>
  </>;
}

export function DensityButton({label = false}:{label?:boolean}) {
  const { compact, toggleDensity } = useDesk();
  return <button className="desk-density" aria-label="좁은 행" aria-pressed={compact} type="button"
    title={compact ? "기본 행 높이로 전환" : "좁은 행 높이로 전환"} onClick={toggleDensity}>
    {compact ? <Rows4/> : <Rows3/>}{label && (compact ? "좁은 행" : "기본 행")}
  </button>;
}

// Only remember menu routes within the current authenticated workspace. Links that
// carry an organization, search term or device id never go into browser storage.
export function WindowStrip<T extends string>({ items, current, navigate, route, initial = [] }: {
  items: MenuItem<T>[]; current:T; navigate?:(key:T)=>void; route?:string; initial?:T[];
}) {
  const { focused, toggleFocus } = useDesk();
  const first = items[0]?.id ?? current;
  const [opened, setOpened] = useState(() => Array.from(new Set([first, ...initial, current])));
  const [paths, setPaths] = useState<Partial<Record<T, string>>>(() => {
    const initialPaths:Partial<Record<T, string>> = {};
    initialPaths[current] = route;
    return initialPaths;
  });
  const [last, track] = useState({current, route});
  if (last.current !== current || last.route !== route) {
    track({current, route});
    if (!opened.includes(current)) setOpened([...opened, current]);
    setPaths({...paths, [current]:route});
  }
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView({block:"nearest", inline:"nearest"});
  }, [current]);
  function visit(id:T) {
    if (navigate) navigate(id);
    else window.location.assign(paths[id] || "#" + id);
  }
  function closeTab(id:T) {
    const rest = opened.filter(key => key !== id);
    const next = rest.at(Math.max(0, opened.indexOf(id) - 1)) ?? first;
    if (id === current) visit(next);
    setOpened(rest);
    setPaths({...paths, [id]:undefined});
  }
  return <div className="desk-windows">
    <nav aria-label="열린 업무">
      {opened.map(key => {
        const item = items.find(x => x.id === key);
        if (!item) return null;
        const Icon = item.icon;
        return <div key={key} className="desk-window" data-active={current===key}>
          <button type="button" aria-current={current===key?"page":undefined}
            aria-label={item.label+" 작업 탭"} title={countDescription(item.count, item.id)} ref={current===key ? selected : null}
            onClick={()=>{ if(current!==key) visit(key); }}><Icon aria-hidden/>{item.label}<MenuCount count={item.count}/></button>
          {key !== first && <button type="button" className="desk-window-close" aria-label={item.label+" 탭 닫기"}
            onClick={()=>closeTab(key)}><X/></button>}
        </div>;
      })}
      <button type="button" aria-label="새 업무 열기" title="통합 검색에서 업무 열기"
        onClick={() => document.querySelector<HTMLButtonElement>(".desk-shell .directory-search")?.click()}><Plus/></button>
    </nav>
    <DensityButton/>
    <button type="button" title={focused ? "집중 모드 종료" : "집중 모드"} aria-label="집중 모드"
      aria-pressed={focused} onClick={toggleFocus}>{focused ? <Minimize2/> : <Maximize2/>}</button>
  </div>;
}
