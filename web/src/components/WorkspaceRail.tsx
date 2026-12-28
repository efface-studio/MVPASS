import { useId, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

const minimum = 88;
const expanded = 220;
const maximum = 420;
const clamp = (value: number, max: number) => Math.max(minimum, Math.min(max, Math.round(value)));

function subscribe(resize: () => void) {
  window.addEventListener("resize", resize);
  return () => window.removeEventListener("resize", resize);
}
const viewportWidth = () => window.innerWidth;

function readWidth(key: string) {
  try {
    const width = Number(localStorage.getItem(key));
    if (Number.isInteger(width) && width >= minimum && width <= maximum) return width;
  } catch { /* Storage may be disabled. */ }
  return null;
}

export function WorkspaceRail({operator, allMenus, children}: {
  operator?: boolean; allMenus: ReactNode; children: ReactNode;
}) {
  const id = useId();
  const key = "mvpass.sidebar.width." + (operator ? "operator" : "admin");
  const viewport = useSyncExternalStore(subscribe, viewportWidth, () => 0);
  const wide = viewport >= 1160;
  const max = wide ? Math.min(maximum, viewport - 900) : Math.min(180, Math.max(120, viewport - 852));
  const automatic = wide ? Math.min(Math.max(300, viewport * .231), 348, viewport - 940)
    : Math.min(120, viewport - 852);
  const [saved, setSaved] = useState(() => readWidth(key));
  const [collapsed, collapse] = useState(false);
  const [preview, setPreview] = useState<number | null>(null);
  const drag = useRef<{ pointer: number; start: number; width: number } | null>(null);
  const width = clamp(preview ?? (collapsed ? 120 : saved ?? automatic), max);
  const compact = width < expanded;

  function save(value: number | null) {
    collapse(false);
    setSaved(value);
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(value));
    } catch { /* Retain the in-memory preference. */ }
  }

  function cancel() {
    drag.current = null;
    setPreview(null);
  }

  function resize(event: PointerEvent<HTMLDivElement>, finish: boolean) {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    const next = clamp(start.width + event.clientX - start.start, max);
    if (!finish) return setPreview(next);
    if (next !== start.width) save(next);
    cancel();
  }

  return <aside className="rail" data-compact={compact} style={{width}}>
    <div className="rail-scroll" id={id}>
      <div className="rail-head">
        {allMenus}
        <button type="button" className="icon rail-resize" aria-label={compact ? "사이드바 펼치기" : "사이드바 접기"}
          aria-expanded={!compact} onClick={() => {
            if (compact && saved !== null && saved < expanded) save(null);
            else collapse(!compact);
          }}>
          {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
        </button>
      </div>
      {children}
    </div>
    <div className="rail-grip" role="separator" tabIndex={0} aria-label="사이드바 너비 조절"
      aria-controls={id} aria-orientation="vertical" aria-valuemin={minimum} aria-valuemax={max}
      aria-valuenow={width} aria-valuetext={width + "픽셀"} data-dragging={preview !== null}
      title="드래그 또는 좌우 방향키로 조절 · 두 번 클릭 또는 Enter로 기본 너비"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.focus({preventScroll:true});
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {pointer:event.pointerId, start:event.clientX, width};
      }}
      onPointerMove={event => resize(event, false)} onPointerUp={event => resize(event, true)}
      onPointerCancel={cancel} onLostPointerCapture={cancel} onDoubleClick={() => save(null)}
      onKeyDown={event => {
        if (event.key === "Escape") return cancel();
        if (drag.current) return;
        switch (event.key) {
          case "ArrowLeft": save(clamp(width - 10, max)); break;
          case "ArrowRight": save(clamp(width + 10, max)); break;
          case "Home": save(minimum); break;
          case "End": save(max); break;
          case "Enter": save(null); break;
          default: return;
        }
        event.preventDefault();
      }}
    />
  </aside>;
}
