"use client";

import Image from "next/image";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const menu = [
  ["#start", "서비스 소개"],
  ["#tablets", "키오스크"],
  ["#kiosk", "얼굴 등록"],
  ["#console", "관리자 기능"],
  ["#pricing", "요금 안내"],
  ["#faq", "자주 묻는 질문"],
] as const;
const contact = "mailto:contact@efface.dev?subject=MovePass%20도입%20문의";

export function SiteHeader() {
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState("#start");
  const toggle = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    let observer: IntersectionObserver;
    function watch() {
      observer?.disconnect();
      const visible = new Set<string>();
      const marker = Math.floor(innerHeight * .4);
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const link = "#" + entry.target.id;
          if (entry.isIntersecting) visible.add(link);
          else visible.delete(link);
        }
        const section = menu.findLast(([href]) => visible.has(href));
        if (section) setActive(section[0]);
      }, {rootMargin: "-" + marker + "px 0px -" + (innerHeight-marker-2) + "px 0px"});
      for (const [href] of menu) {
        const section = document.querySelector(href);
        if (section) observer.observe(section);
      }
    }
    watch();
    window.addEventListener("resize", watch);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", watch);
    };
  }, []);

  useEffect(() => {
    if (!expanded) return;
    const close = () => setExpanded(false);
    const outside = (event: Event) => {
      if (event.target instanceof Node && !bar.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { close(); toggle.current?.focus(); }
    };
    const desktop = matchMedia("(min-width: 941px)");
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
    <div className="mp-mast">
      <a className="mp-wordmark" href="#start" aria-label="MovePass 처음으로" onClick={() => setExpanded(false)}>
        <Image src="/mvpass.svg" alt="MVPASS" width={142} height={23} unoptimized/>
      </a>
      <button className="mp-menu" ref={toggle} type="button" onClick={() => setExpanded(!expanded)}
        aria-label={expanded ? "메뉴 닫기" : "메뉴 열기"} aria-expanded={expanded} aria-controls="site-menu">
        {expanded ? <X /> : <Menu />}
      </button>
      <nav id="site-menu" aria-label="서비스 소개 메뉴" className={expanded ? "expanded" : ""}>
        {menu.map(([href, label]) =>
          <a key={href} href={href} aria-current={active === href ? "location" : undefined}
             onClick={() => setExpanded(false)}>{label}</a>)}
        <a className="mp-mobile-contact" href={contact} onClick={()=>setExpanded(false)}>도입 문의<ArrowUpRight size={18} aria-hidden/></a>
      </nav>
      <div className="mp-actions">
        <a className="mp-login" href="/admin">관리자 로그인</a>
        <a className="mp-contact" href={contact}>도입 문의<ArrowUpRight size={17} strokeWidth={2} aria-hidden/></a>
      </div>
    </div>
  </header>;
}
