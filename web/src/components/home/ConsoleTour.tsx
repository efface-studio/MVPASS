"use client";

import Image from "next/image";
import { Expand, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ramp, sceneSteps, useScrollScene } from "./useScrollScene";

// The zoom dialog below still opens the original, full-width capture.
const previewSize = "(max-width: 448px) 165vw, (max-width: 800px) 740px, (max-width: 1360px) 86vw, 1140px";
const screens = [
  {
    label: "운영 현황",
    src: "/product/admin-overview.webp?v=52v",
    alt: "운영 현황의 출석 건수, 예약 이용, 최근 기록과 키오스크 연결 상태",
    copy: "오늘의 출석 수와 연결된 키오스크를 지점별로 확인하세요.",
  },
  {
    label: "출석·이용 기록",
    src: "/product/admin-visits.webp?v=52v",
    alt: "성수점 출석·이용 기록 첫 줄에 이서윤, 정기 회원, 13:10:41, 단말 얼굴인식이 표시됩니다.",
    copy: "이서윤님(정기 회원)의 오후 1:10:41 출석이 첫 줄에 기록됐어요.",
  },
  {
    label: "예약 관리",
    src: "/product/admin-bookings.webp?v=52v",
    alt: "서비스 이름과 예약 시간, 이용 상태를 보여 주는 예약 관리 목록",
    copy: "지점별 예약을 등록하고 이용을 마친 내역과 남은 예약을 구분하세요.",
  },
] as const;

const timing = sceneSteps(.38, .69);

function moveConsole(stage: HTMLElement, p: number) {
  const inside = ramp(p, 0, 0.205);
  stage.style.setProperty("--inside", inside.toFixed(4));
}

export function ConsoleTour() {
  const [selected, select] = useState(0);
  const current = useRef(0);
  const screen = screens[selected] ?? screens[0];
  const dialog = useRef<HTMLDialogElement>(null);
  const tabs = useRef<HTMLDivElement>(null);

  function change(index: number) {
    if (index === current.current || dialog.current?.open) return;
    current.current = index;
    select(index);
  }
  // Snap the preview, tab, and caption to one index without moving the page.
  const { scene, seek } = useScrollScene(moveConsole, p => change(timing.index(p)), timing);
  // Prepare all three tabs while the preceding scene is fading. Native lazy
  // loading alone can miss the two offscreen slides on narrow viewports.
  const [near, setNear] = useState(false);
  useEffect(() => {
    const root = scene.current;
    if (!root) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      setNear(true);
      observer.disconnect();
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [scene]);

  function goTo(index: number) {
    change(index);
    seek([0.21, 0.535, 0.87][index] ?? 0);
  }
  function arrows(event: KeyboardEvent) {
    const n = screens.length;
    const position = { ArrowRight:(selected+1)%n, ArrowLeft:(selected+n-1)%n, Home:0, End:n-1 };
    if (!Object.hasOwn(position, event.key)) return;
    const next = position[event.key as keyof typeof position];
    event.preventDefault();
    goTo(next);
    tabs.current?.querySelectorAll("button")[next]?.focus({preventScroll:true});
  }
  return <section ref={scene} className="mp-tour" id="console" aria-labelledby="tour-title">
    <div className="mp-tour-stage" data-pin>
      <div className="mp-frame mp-theater" data-index={selected}>
        <h2 id="tour-title">여러 지점의 출석과 예약을 <br/>한 화면에서 관리하세요.</h2>
        <div ref={tabs} role="tablist" aria-label="관리자 화면 선택" className="mp-tabs" onKeyDown={arrows}>
          {screens.map(({label}, i) => <button key={label} role="tab" id={"tour-tab-"+i}
            type="button" aria-selected={selected === i} aria-controls="tour-panel" tabIndex={selected === i ? 0 : -1}
            onClick={() => goTo(i)}>{label}</button>)}
        </div>
        <div role="tabpanel" id="tour-panel" aria-labelledby={"tour-tab-"+selected}>
          <div className="mp-caption">
            {screens.map(({label,copy}, i) => <p key={label} aria-hidden={selected !== i}>{copy}</p>)}
          </div>
          <div className="mp-workstation">
            <button className="mp-window" type="button" aria-label={screen.label+" 화면 크게 보기"}
              onClick={() => dialog.current?.showModal()}>
              <span className="mp-view">
                <span className="mp-slides">
                  {screens.map(({label,src,alt}, i) =>
                    <span key={label} aria-hidden={selected !== i} className="mp-slide">
                      <Image src={src} alt={alt} width={1995} height={1275} sizes={previewSize} loading={near ? "eager" : "lazy"} />
                      {i===1 && <span className="mp-latest-visit" aria-hidden/>}
                    </span>)}
                </span>
                <span className="mp-window-bar" aria-hidden="true">
                  <Image src={screens[0].src} alt="" width={1995} height={1275} sizes={previewSize} loading={near ? "eager" : "lazy"} />
                </span>
              </span>
              <span className="mp-expand"><Expand size={18} aria-hidden="true"/></span>
            </button>
          </div>
          <small>예시 데이터로 구성한 실제 관리자 화면입니다.</small>
        </div>
      </div>
    </div>
    <dialog className="mp-zoom" ref={dialog} aria-label={screen.label+" 화면 크게 보기"}>
      <header><h3>{screen.label}</h3><button type="button" aria-label="닫기" onClick={() => dialog.current?.close()}><X /></button></header>
      <div tabIndex={0} role="region" aria-label="관리자 화면 확대">
        <Image src={screen.src} alt={screen.alt} width={1995} height={1275} unoptimized />
      </div>
    </dialog>
  </section>;
}
