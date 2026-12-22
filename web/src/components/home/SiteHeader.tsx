"use client";

import Image from "next/image";
import { Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const menu = [
  ["#start", "서비스 소개"],
  ["#kiosk", "키오스크"],
  ["#console", "관리자 기능"],
  ["#faq", "자주 묻는 질문"],
] as const;

export function SiteHeader() {
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!expanded) return;
    const close = () => setExpanded(false);
    const outside = (event: Event) => {
      if (event.target instanceof Node && !bar.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { close(); toggle.current?.focus(); }
    };
    const desktop = matchMedia("(min-width: 801px)");
    desktop.addEventListener("change", close);
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      desktop.removeEventListener("change", close);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [expanded]);
  return <header className="mp-header" ref={bar}>
    <div className="mp-frame flex h-full items-center">
      <a href="#start" aria-label="MovePass 처음으로" onClick={() => setExpanded(false)}>
        <Image src="/mvpass.svg" alt="MVPASS" width={128} height={20} unoptimized/>
      </a>
      <a className="mp-login" href="/admin">관리자 로그인</a>
      <button className="mp-menu" ref={toggle} type="button" onClick={() => setExpanded(!expanded)}
        aria-label={expanded ? "메뉴 닫기" : "메뉴 열기"} aria-expanded={expanded} aria-controls="site-menu">
        {expanded ? <X /> : <Menu />}
      </button>
      <nav id="site-menu" aria-label="서비스 소개 메뉴" className={expanded ? "expanded" : ""}>
        {menu.map(([href, label]) =>
          <a key={href} href={href} onClick={() => setExpanded(false)}>{label}</a>)}
      </nav>
    </div>
  </header>;
}
