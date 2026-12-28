"use client";

import { navigation, prefix, words, type Language } from "@/lib/publicLocale";
import { Wordmark } from "../Wordmark";
import { adminPath, guidePath, type PublicPage } from "@/lib/publicSite";
import { preload } from "react-dom";
import { ArrowUpRight, ChevronDown, Menu, X } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { useInteractive } from "./useInteractive";

const features = [
  ["#tablets", "키오스크"],
  ["#console", "관리자 기능"],
] as const;
const overview = ["#overview", "서비스 소개"] as const;
const links = [
  ["/pricing", "가격 안내"],
  ["#faq", "자주 묻는 질문"],
] as const;
const menu = [overview, ...features, ...links];


export function SiteHeader({ page = "home", lang = "ko" }: { page?: PublicPage | "policies" | "contact"; lang?: Language }) {
  // A second hint during hydration makes WebKit fetch the CSS font twice.
  // Text pages use the server hint, while the home page prioritizes its photo.
  if (page !== "home" && typeof window === "undefined") {
    preload("/fonts/MovePassHome.woff2?v=177", {as: "font", type: "font/woff2", crossOrigin: "anonymous"});
  }
  const base = prefix(lang);
  const home = page === "home" ? "" : base || "/home";
  const n = navigation(lang);
  const t = words(lang);
  const names: Record<string,string> = {
    "#overview":n.home, "#tablets":n.kiosk, "#console":n.admin,
    "#faq":n.faq, "/pricing":n.prices,
  };
  const interactive = useInteractive();
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState(page === "home" ? "#overview" : "/" + page);
  const [showFeatures, setShowFeatures] = useState(false);
  const featureGroup = useRef<HTMLDivElement>(null);
  const featureToggle = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLElement>(null);

  useEffect(() => {
    if (page !== "home") return;
    let observer: IntersectionObserver;
    let contrast: IntersectionObserver;
    function watch() {
      observer?.disconnect();
      contrast?.disconnect();
      const line = Math.round((bar.current?.offsetHeight ?? 0) / 2);
      const dark = new Set<Element>();
      contrast = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) dark.add(entry.target);
          else dark.delete(entry.target);
        }
        bar.current?.toggleAttribute("data-dark", dark.size > 0);
      }, {rootMargin: "-" + line + "px 0px -" + (innerHeight-line-2) + "px 0px"});
      document.querySelectorAll("#desk .mp-film, #kiosk").forEach(section=>contrast.observe(section));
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
    // Coalesce toolbar resize events on mobile before rebuilding the observer.
    let pending = 0;
    const schedule = () => {
      if (!pending) pending = requestAnimationFrame(() => { pending = 0; watch(); });
    };
    watch();
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(pending);
      observer.disconnect();
      contrast.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [page]);

  useEffect(() => {
    if (page !== "home") return;
    // WebKit can change the height of a film while tearing down the page.
    // Keep the last displayed offset in memory and write it just once on exit.
    let top = scrollY;
    function track() { top = scrollY; }
    function remember() {
      const reading = { width: innerWidth, height: innerHeight, top };
      try {
        history.replaceState({ ...history.state, mpHome: reading }, "");
      } catch {
        // Some browsers have already made the page inactive at pagehide.
      }
    }
    window.addEventListener("scroll", track, { passive: true });
    window.addEventListener("pagehide", remember);
    return () => {
      window.removeEventListener("scroll", track);
      window.removeEventListener("pagehide", remember);
    };
  }, [page]);

  useEffect(() => {
    if (page !== "home") return;
    const navigation = performance.getEntriesByType("navigation")[0];
    const type = navigation instanceof PerformanceNavigationTiming ? navigation.type : undefined;
    const position = type === "reload" ? history.state?.mpHome : undefined;
    const saved = document.querySelector<HTMLScriptElement>(".mp-flow > script[data-fragment]")?.dataset.fragment;
    const hash = saved || location.hash;
    if (!saved && !position) {
      if (!hash.startsWith("#")) return;
      // Only help fresh deep links. Native back/forward and reload positions
      // (including the very top) take priority over any old menu selection.
      if (hash !== "#desk" && hash !== "#kiosk" && hash !== "#footer" && !menu.some(([href]) => href === hash)) return;
      if (type !== "navigate") return;
    }
    let frame = 0;
    const inputs = new AbortController();
    const cancel = () => inputs.abort();
    for (const event of ["wheel", "touchstart", "keydown", "pointerdown"]) {
      window.addEventListener(event, cancel, { once: true, passive: true, signal: inputs.signal });
    }
    const restore = () => {
      frame = requestAnimationFrame(() => {
        if (saved?.startsWith("#") && !location.hash) history.replaceState(history.state, "", saved);
        if (inputs.signal.aborted || location.hash !== hash) return;
        inputs.abort();
        if (position) {
          if (position.width === innerWidth && position.height === innerHeight && Number.isFinite(position.top)) {
            window.scrollTo({ top: position.top, behavior: "instant" });
          }
        } else if (!saved && scrollY === 0) {
          document.getElementById(hash.slice(1))?.scrollIntoView({ behavior: "instant" });
        }
      });
    };
    if (document.readyState === "complete") restore();
    else window.addEventListener("pageshow", restore, {once:true});
    return () => {
      inputs.abort();
      cancelAnimationFrame(frame);
      window.removeEventListener("pageshow", restore);
    };
  }, [page]);

  const close = useCallback(() => { setExpanded(false); setShowFeatures(false); }, [setExpanded,setShowFeatures]);

  useEffect(() => {
    if (!expanded && !showFeatures) return;
    const outside = (event: Event) => {
      if (!(event.target instanceof Node)) return;
      if (!bar.current?.contains(event.target)) close();
      else if (!featureGroup.current?.contains(event.target)) setShowFeatures(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (showFeatures) {
        setShowFeatures(false);
        featureToggle.current?.focus();
      } else {
        close();
        toggle.current?.focus();
      }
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
  }, [expanded, showFeatures, close]);

  function moveFeature(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key!=="ArrowDown" && event.key!=="ArrowUp") return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll("a"));
    const index = items.findIndex(item=>item===event.target);
    const direction = event.key==="ArrowDown" ? 1 : -1;
    const next = ((index<0 && direction<0 ? 0 : index)+direction+items.length)%items.length;
    setShowFeatures(true);
    requestAnimationFrame(()=>items[next]?.focus());
  }
  const link = ([href, label]: typeof menu[number]) =>
    <a key={href} href={href.startsWith("#") ? home + href : base + href}
       aria-current={active === href ? (page === "home" ? "location" : "page") : undefined}
       onClick={close}>{names[href] ?? label}</a>;

  return <header className="mp-header" ref={bar}>
    <div className="mp-mast">
      <a className="mp-wordmark" href={home + "#start"} aria-label={lang==="ko"?"MovePass 처음으로":"MovePass"} onClick={close}>
        <Wordmark width={142} alt="MVPASS" eager/>
      </a>
      <button className="mp-menu" ref={toggle} type="button" disabled={!interactive} onClick={() => setExpanded(!expanded)}
        aria-label={expanded ? t("메뉴 닫기","Close menu","关闭菜单","メニューを閉じる") : t("메뉴 열기","Open menu","打开菜单","メニューを開く")} aria-expanded={expanded} aria-controls="site-menu">
        {expanded ? <X /> : <Menu />}
      </button>
      <nav id="site-menu" aria-label={t("서비스 소개 메뉴","Main navigation","主菜单","メインメニュー")} className={expanded ? "expanded" : ""}>
        {link(overview)}
        <div ref={featureGroup} className="mp-features" onKeyDown={moveFeature}>
          <button ref={featureToggle} type="button" aria-expanded={showFeatures} aria-controls="feature-links"
            data-current={features.some(([href])=>active===href)} disabled={!interactive}
            onClick={()=>setShowFeatures(!showFeatures)}>
            {n.features}<ChevronDown size={16} aria-hidden/>
          </button>
          <div id="feature-links" hidden={!showFeatures}>{features.map(link)}</div>
        </div>
        {links.map(link)}
        <a className="mp-mobile-contact" href={base + "/contact"} onClick={close}>{n.contact}<ArrowUpRight size={18} aria-hidden/></a>
      </nav>
      <div className="mp-actions">
        <a className="mp-static-link" href={base + (page === "guide" ? "/pricing" : guidePath)}>
          {page === "guide" ? n.prices : n.guide}
        </a>
        <a className="mp-login" href={adminPath}>{n.login}</a>
        <a className="mp-contact" href={base + "/contact"}>{n.contact}<ArrowUpRight size={17} strokeWidth={2} aria-hidden/></a>
      </div>
    </div>
  </header>;
}
