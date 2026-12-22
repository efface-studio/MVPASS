"use client";

import Image from "next/image";
import { Expand, X } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";

const screens = [
  {
    label: "운영 현황",
    src: "/product/admin-overview.webp",
    alt: "운영 현황의 출석 건수, 예약 이용, 최근 기록과 키오스크 연결 상태",
    copy: "오늘의 출석 수와 연결된 키오스크를 지점별로 확인하세요.",
  },
  {
    label: "출석·이용 기록",
    src: "/product/admin-visits.webp",
    alt: "시간, 사용자, 사업장과 확인 방법을 담은 출석·이용 기록 목록",
    copy: "이름과 날짜로 기록을 찾고, 필요한 내역만 엑셀로 내려받으세요.",
  },
  {
    label: "예약 관리",
    src: "/product/admin-bookings.webp",
    alt: "서비스 이름과 예약 시간, 이용 상태를 보여 주는 예약 관리 목록",
    copy: "지점별 예약을 등록하고 이용을 마친 내역과 남은 예약을 구분하세요.",
  },
] as const;

export function ConsoleTour() {
  const [selected, select] = useState(0);
  const screen = screens[selected] ?? screens[0];
  const dialog = useRef<HTMLDialogElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  function arrows(event: KeyboardEvent) {
    const n = screens.length;
    const position = { ArrowRight:(selected+1)%n, ArrowLeft:(selected+n-1)%n, Home:0, End:n-1 };
    if (!Object.hasOwn(position, event.key)) return;
    const next = position[event.key as keyof typeof position];
    event.preventDefault();
    select(next);
    tabs.current?.querySelectorAll("button")[next]?.focus();
  }
  return <section className="mp-tour" id="console" aria-labelledby="tour-title">
    <div className="mp-frame">
      <h2 id="tour-title">여러 지점의 출석과 예약을<br/>한 화면에서 관리하세요.</h2>
      <div ref={tabs} role="tablist" aria-label="관리자 화면 선택" className="mp-tabs" onKeyDown={arrows}>
        {screens.map(({label}, i) => <button key={label} role="tab" id={"tour-tab-"+i}
          type="button" aria-selected={selected === i} aria-controls="tour-panel" tabIndex={selected === i ? 0 : -1}
          onClick={() => select(i)}>{label}</button>)}
      </div>
      <div role="tabpanel" id="tour-panel" aria-labelledby={"tour-tab-"+selected}>
        <p>{screen.copy}</p>
        <button className="mp-window" type="button" aria-label={screen.label+" 화면 크게 보기"}
          onClick={() => dialog.current?.showModal()}>
          <Image key={screen.src} src={screen.src} alt={screen.alt} width={1995} height={1275} unoptimized/>
          <span><Expand size={18} aria-hidden="true"/></span>
        </button>
        <small>이해를 돕기 위해 예시 데이터를 사용한 실제 관리자 화면입니다.</small>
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
