"use client";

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
    if (!nav) return;
    const anchors = Array.from(nav.querySelectorAll("a"));
    const targets = anchors.map(a => document.getElementById(a.hash.slice(1))!);
    let points: number[] = [];
    let current = -1, frame = 0;
    function paint() {
      frame = 0;
      nav?.toggleAttribute("data-scrolled", scrollY > 30);
      if (!points.length) points = targets.map(el => el.getBoundingClientRect().top + scrollY -
        (parseFloat(getComputedStyle(el).scrollMarginTop) || 0));
      const index = points.reduce((last, y, i) => y <= scrollY + innerHeight * .35 ? i : last, 0);
      if (current !== index) {
        anchors[current]?.removeAttribute("aria-current");
        anchors[index]?.setAttribute("aria-current", "location");
        current = index;
      }
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
    const measure = () => { points = []; schedule(); };
    const observer = new ResizeObserver(measure);
    targets.forEach(target=>observer.observe(target));
    addEventListener("scroll",schedule,{passive:true});
    addEventListener("resize",measure);
    addEventListener("pageshow",measure);
    paint();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      removeEventListener("scroll",schedule);
      removeEventListener("resize",measure);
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
