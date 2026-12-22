import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { Layer } from "./Picker";

type PopProps = {
  label: string;
  icon: ReactNode;
  className?: string;
  children: ReactNode;
};

export function ToolPopup({ label, icon, className = "", children }: PopProps) {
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

export function DirectorySearch({onSearch,subject="사용자",placeholder="이름, 소속, 사용자 번호 검색"}:
  {onSearch:(value:string)=>void; subject?:string; placeholder?:string}) {
  const input = useRef<HTMLInputElement>(null);
  const [expanded, expand] = useState(false);
  function search(e: FormEvent) {
    e.preventDefault();
    const query = input.current?.value.trim();
    if (!query) { input.current?.focus(); return; }
    onSearch(query);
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
      <button aria-label={subject+" 찾기"} className="find"><Search size={17} /></button>
      <input ref={input} type="text" name="directory" aria-keyshortcuts="/" aria-label={"통합 "+subject+" 검색"}
        placeholder={placeholder} autoComplete="off" maxLength={80} />
      <kbd aria-hidden="true">/</kbd>
      <button type="button" className="close-search" aria-label="검색 닫기" onClick={() => expand(false)}><X size={18}/></button>
    </form>
  </>;
}
