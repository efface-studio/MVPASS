import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, CornerDownLeft, Search, X } from "lucide-react";
import { query, useResource } from "@/lib/api";
import { groups, pageSize, type Match, type Matches, type SearchScope } from "./consoleResults";
import { Loading } from "./Skeleton";
import "./unified-search.css";

export function UnifiedSearch(scope: SearchScope) {
  const [open, show] = useState(()=>scope.area==="admin" && !!scope.ctx.session.platform && location.hash==="#search");
  useEffect(()=>{
    if (open && location.hash==="#search") history.replaceState(history.state,"","#dashboard");
  },[open]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.key !== "/" || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey ||
        document.querySelector("dialog[open], .picker-layer") ||
        (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]"))) return;
      e.preventDefault();
      show(true);
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  return <>
    <button type="button" className="directory-search" aria-label="통합 검색 열기"
      aria-haspopup="dialog" aria-keyshortcuts="/" onClick={() => show(true)}>
      <Search size={17} aria-hidden/><span>통합 검색</span><kbd aria-hidden>/</kbd>
    </button>
    {open && <SearchDialog scope={scope} close={()=>show(false)}/>}
  </>;
}

function SearchDialog({scope, close}: { scope: SearchScope; close: () => void }) {
  const listId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [raw, type] = useState("");
  const [composing, compose] = useState(false);
  const [selected, highlight] = useState("");
  const [page, turn] = useState(0);
  const [version, retry] = useState(0);
  const submitted = useRef(false);
  const [ready, setReady] = useState("");
  const text = raw.trim().normalize("NFC");
  const term = scope.area === "platform" ?
    text.replace(/^https?:\/\//i, "").replace(/\.mvpass\.kr(?:[/?#].*)?$/i, "") : text;
  const site = scope.area === "admin" ? scope.ctx.site : undefined;
  const label = scope.area === "admin" ?
    scope.ctx.sites.find(s=>s.id === site)?.name || scope.ctx.session.organization : "서비스 운영";
  const path = term && term === ready && !composing ?
    "/search" + query({ q:term, site_id:site, offset:page ? page * pageSize : undefined }) : null;
  const { data, error } = useResource<Matches>(path, version, 0, scope.area);
  const pending = !!term && !data && !error;
  const {results,more} = groups(scope,term,data,page);
  const rows = results.flatMap(g => g.rows);
  const active = rows.find(row => row.key === selected) ?? rows[0];
  const optionId = (key: string) => listId + "-" + key;

  useLayoutEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    input.current?.focus({preventScroll:true});
    return () => panel?.close();
  }, []);
  useEffect(() => {
    if (!term || composing) return;
    const timer = setTimeout(() => setReady(term), 180);
    return () => clearTimeout(timer);
  }, [term, composing, raw]);
  function visit(row: Match) {
    if (row.href !== undefined) {
      document.getElementById(optionId(row.key))?.click();
      return;
    }
    dialog.current?.close();
    close();
    row.visit();
  }
  // Enter during debounce should use this query's first match, never a previous response.
  const finish = useEffectEvent(() => {
    if (submitted.current && active && !error) visit(active);
    submitted.current = false;
  });
  useEffect(() => {
    if (!pending) finish();
  }, [pending]);
  function change(value: string) {
    type(value);
    turn(0);
    highlight("");
    submitted.current = false;
    setReady("");
    list.current?.scrollTo(0, 0);
  }
  function changePage(next: number) {
    turn(next);
    highlight("");
    submitted.current = false;
    list.current?.scrollTo(0,0);
    input.current?.focus({preventScroll:true});
  }
  function move(direction: number) {
    if (!active) return;
    const next = rows[(rows.indexOf(active) + direction + rows.length) % rows.length];
    if (!next) return;
    highlight(next.key);
    submitted.current = false;
    document.getElementById(optionId(next.key))?.scrollIntoView({block:"nearest"});
  }
  return <dialog className="unified-search" aria-label="통합 검색" ref={dialog} onCancel={close}
    onClick={e=>{if(e.target === e.currentTarget) close();}}>
    <div className="search-panel">
      <div className="search-entry">
        <Search size={21} aria-hidden/>
        <input ref={input} aria-label="통합 검색어" role="combobox" aria-autocomplete="list"
          aria-controls={listId} aria-expanded aria-activedescendant={active ? optionId(active.key) : undefined}
          placeholder={scope.area === "admin" ? "메뉴, 사용자, 예약, 신청 내역 검색" : "기관, 기기, 기능, 문의 접수번호 검색"}
          maxLength={80} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" value={raw}
          onChange={e=>change(e.target.value)} onCompositionStart={()=>compose(true)}
          onCompositionEnd={()=>compose(false)}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing || composing || e.keyCode === 229) return;
            if(e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              move(e.key === "ArrowDown" ? 1 : -1);
            } else if(e.key === "Enter") {
              e.preventDefault();
              if (pending && !selected) { submitted.current = true; setReady(term); }
              else if (active) visit(active);
            }
          }}/>
        {raw && <button type="button" aria-label="검색어 지우기" onClick={()=>{ change("");input.current?.focus(); }}><X size={18}/></button>}
        <button type="button" aria-label="검색 닫기" onClick={close}>닫기</button>
      </div>
      <div className="search-results" ref={list}>
        <div id={listId} role="listbox" aria-label="통합 검색 결과" aria-busy={pending}>
          {results.map(group => <div key={group.label} role="group" aria-label={group.label}>
            <div className="result-heading" aria-hidden>{group.label}</div>
            {group.rows.map(row => {
              const option = {
                id: optionId(row.key), role:"option", "aria-selected":active === row,
                tabIndex:-1, onMouseDown:(e: MouseEvent)=>e.preventDefault(),
              };
              const label = <>
                <row.icon size={19} aria-hidden/>
                <span><strong>{row.title}</strong><small>{row.hint}</small></span>
                <ArrowUpRight size={16} aria-hidden/>
              </>;
              return row.href !== undefined
                ? <a key={row.key} {...option} href={row.href}>{label}</a>
                : <button key={row.key} {...option} type="button" onClick={()=>visit(row)}>{label}</button>;
            })}
          </div>)}
        </div>
        {pending ? <Loading shape="list" label="통합 검색 중"/>
          : error ? <div className="search-note" role="alert">{error}
            <button type="button" className="link" onClick={()=>{retry(n=>n+1); input.current?.focus();}}>다시 검색</button>
          </div>
          : rows.length === 0 && <div className="search-note">
            <span role="status">검색 결과가 없습니다.</span>
            {scope.area==="platform" && <p>사용자와 신청 내역은 기관명을 검색한 뒤 해당 기관에서 찾을 수 있습니다.</p>}
          </div>}
      </div>
      <div className="search-info"><span title={label}>{label}</span>
        {page || more ? <div className="search-pages" role="group" aria-label="검색 결과 페이지">
          <button type="button" aria-label="이전 결과" disabled={!page || pending} onClick={()=>changePage(page-1)}>
            <ChevronLeft aria-hidden size={16}/>이전
          </button>
          <span aria-live="polite">{page+1}쪽</span>
          <button type="button" aria-label="다음 결과" disabled={!more || pending} onClick={()=>changePage(page+1)}>
            다음<ChevronRight aria-hidden size={16}/>
          </button>
        </div> : <span>↑ ↓ 이동 <CornerDownLeft size={13}/> 열기</span>}
      </div>
    </div>
  </dialog>;
}
