"use client";

import Image from "next/image";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

const menu = [
  ["#overview", "서비스 소개"],
  ["#tablets", "키오스크"],
  ["#applications", "대관·행사·대여"],
  ["#console", "관리자 기능"],
  ["#attendance", "출석 방법"],
  ["/pricing", "가격 안내"],
  ["#faq", "자주 묻는 질문"],
] as const;
const contact = "mailto:contact@efface.dev?subject=MovePass%20도입%20문의";
const subscribe = () => () => {};

export function SiteHeader({ pricing = false }: { pricing?: boolean }) {
  const home = pricing ? "/home" : "";
  const interactive = useSyncExternalStore(subscribe, () => true, () => false);
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(pricing ? "/pricing" : "#overview");
  const toggle = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    if (pricing) return;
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
        setActive(section?.[0] ?? "#overview");
      }, {rootMargin: "-" + marker + "px 0px -" + (innerHeight-marker-2) + "px 0px"});
      for (const [href] of menu) {
        if (!href.startsWith("#")) continue;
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
  }, [pricing]);

  useEffect(() => {
    if (!expanded) return;
    const close = () => setExpanded(false);
    const outside = (event: Event) => {
      if (event.target instanceof Node && !bar.current?.contains(event.target)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { close(); toggle.current?.focus(); }
    };
    const desktop = matchMedia("(min-width: 1081px)");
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
      <a className="mp-wordmark" href={home + "#start"} aria-label="MovePass 처음으로" onClick={() => setExpanded(false)}>
        <Image src="/mvpass.svg" alt="MVPASS" width={142} height={23} loading="eager" unoptimized/>
      </a>
      <button className="mp-menu" ref={toggle} type="button" disabled={!interactive} onClick={() => setExpanded(!expanded)}
        aria-label={expanded ? "메뉴 닫기" : "메뉴 열기"} aria-expanded={expanded} aria-controls="site-menu">
        {expanded ? <X /> : <Menu />}
      </button>
      <nav id="site-menu" aria-label="서비스 소개 메뉴" className={expanded ? "expanded" : ""}>
        {menu.map(([href, label]) =>
          <a key={href} href={href.startsWith("#") ? home + href : href}
             aria-current={active === href ? (pricing ? "page" : "location") : undefined}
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
