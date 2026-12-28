"use client";

import { cancelScroll, scheduleScroll } from "./scrollFrame";
import { useEffect, useRef } from "react";
import { navigation, words, type Language } from "@/lib/publicLocale";

export function SectionRail({lang = "ko"}: {lang?: Language}) {
  const rail = useRef<HTMLElement>(null);
  const t = words(lang);
  const n = navigation(lang);
  const sections = [
    ["start", "MovePass"], ["overview", n.home], ["tablets", n.kiosk],
    ["applications", n.apply], ["console", n.admin], ["desk", t("기기 연동","Connected devices","设备联动","端末連携")], ["attendance", n.check],
    ["kiosk", t("얼굴 등록","Face enrollment","人脸注册","顔登録")], ["faq", n.faq],
  ];
  useEffect(() => {
    const nav = rail.current;
    const site = nav?.closest(".mp-flow");
    const header = site?.querySelector<HTMLElement>(".mp-header");
    if (!nav || !site || !header) return;
    // Clip foreground content only. Photos and film stay behind the transparent masthead.
    // The hero and desk film intentionally move inside a pinned parent.
    // Use their actual coordinates even where view timelines are available.
    const nativeClip = CSS.supports("animation-timeline: view(block 1px 0px)") &&
      CSS.supports("animation-range: exit-crossing 0% exit-crossing 100%");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const content = () => site.querySelectorAll<HTMLElement>(nativeClip && !reduced.matches
      ? "#start .mp-frame, #desk .mp-frame, #desk-title"
      : "main .mp-frame, .mp-footer > .mp-frame, .mp-tablet-stage, #desk-title");
    const crossing = new Set<HTMLElement>();
    let boundary: IntersectionObserver;
    let edge = 0;
    const watchEdge = () => {
      boundary?.disconnect();
      crossing.forEach(block => block.style.removeProperty("clip-path"));
      crossing.clear();
      edge = header.offsetHeight;
      boundary = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const block = entry.target as HTMLElement;
          if (entry.isIntersecting) crossing.add(block);
          else {
            crossing.delete(block);
            block.style.removeProperty("clip-path");
          }
        }
        schedule();
      }, {rootMargin:"100px 0px " + (edge + 120 - innerHeight) + "px 0px"});
      content().forEach(block => boundary.observe(block));
    };
    const anchors = Array.from(nav.querySelectorAll("a"));
    const targets = anchors.map(a => document.getElementById(a.hash.slice(1))!);
    let points: number[] = [];
    let current = -1;
    function read() {
      const cuts = Array.from(crossing, block => {
        const {top,height} = block.getBoundingClientRect();
        return {block,cut:Math.min(height,edge-top)};
      });
      if (!points.length) points = targets.map(el => el.getBoundingClientRect().top + scrollY -
        (parseFloat(getComputedStyle(el).scrollMarginTop) || 0));
      const index = points.reduce((last, y, i) => y <= scrollY + innerHeight * .35 ? i : last, 0);
      if (!cuts.length && current === index) return;
      return () => {
        for (const {block,cut} of cuts) {
          const clip = cut > .5 ? "inset(" + Math.round(cut) + "px -100vw -100vh)" : "";
          if (block.style.clipPath !== clip) block.style.clipPath = clip;
        }
        if (current !== index) {
          anchors[current]?.removeAttribute("aria-current");
          anchors[index]?.setAttribute("aria-current", "location");
          current = index;
        }
      };
    }
    const schedule = () => scheduleScroll(read);
    const measure = () => { points = []; schedule(); };
    const observer = new ResizeObserver(measure);
    targets.forEach(target=>observer.observe(target));
    addEventListener("scroll",schedule,{passive:true});
    const resize = () => { watchEdge(); measure(); };
    watchEdge();
    reduced.addEventListener("change",resize);
    addEventListener("resize",resize);
    addEventListener("pageshow",measure);
    read()?.();
    return () => {
      observer.disconnect();
      cancelScroll(read);
      removeEventListener("scroll",schedule);
      boundary.disconnect();
      crossing.forEach(block => block.style.removeProperty("clip-path"));
      reduced.removeEventListener("change",resize);
      removeEventListener("resize",resize);
      removeEventListener("pageshow",measure);
    };
  }, []);
  return <nav className="mp-rail" ref={rail} aria-label={t("콘텐츠 탐색","Page sections","页面导航","ページ内ナビゲーション")}>
    {sections.map(([id,name]) => <a key={id} href={"#"+id} aria-label={name}>
      <span aria-hidden/>{/* Labels stay clear of the active section until focus. */}
      <b aria-hidden>{name}</b>
    </a>)}
  </nav>;
}
