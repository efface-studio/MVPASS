"use client";

import { useEffectEvent, useLayoutEffect, useRef } from "react";


export function ramp(t: number, from: number, to: number) {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
}

// The hero follows travel from the page top. Later illustrations unfold as
// their focal element enters the viewport, without trapping wheel/touch input.
export function useScrollScene(
  paint: (stage: HTMLElement, progress: number) => void,
  target: "hero" | "devices" | "report" | "enrollment",
) {
  const scene = useRef<HTMLElement>(null);
  const render = useEffectEvent(paint);
  useLayoutEffect(() => {
    const stage = scene.current?.querySelector<HTMLElement>("[data-pin]");
    if (!stage) return;
    const subject = stage.querySelector<HTMLElement>("[data-focus]") ?? stage;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0, visible = false, last = -1;
    const draw = () => {
      frame = 0;
      const {top, height} = subject.getBoundingClientRect();
      const range = Math.min(innerHeight, height);
      let p = target === "hero"
        ? -top / (range * (innerHeight > innerWidth ? .48 : .29))
        : (innerHeight - top) / (range * .86);
      if (motion.matches) p = target === "hero" ? 0 : 1;
      p = Math.min(1, Math.max(0, p));
      if (p === last) return;
      last = p;
      render(stage, p);
    };
    const schedule = () => {
      if (visible && !frame) frame = requestAnimationFrame(draw);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      schedule();
    }, {rootMargin:"120px"});
    const size = new ResizeObserver(schedule);
    observer.observe(stage);
    size.observe(stage);
    motion.addEventListener("change",schedule);
    window.addEventListener("scroll",schedule,{passive:true});
    window.addEventListener("resize",schedule);
    window.addEventListener("pageshow",schedule);
    draw();
    return () => {
      observer.disconnect();
      size.disconnect();
      motion.removeEventListener("change",schedule);
      window.removeEventListener("scroll",schedule);
      window.removeEventListener("resize",schedule);
      window.removeEventListener("pageshow",schedule);
      cancelAnimationFrame(frame);
    };
  }, [target]);
  return {scene};
}

export function sceneSteps(...cuts:number[]) {
  return {index:(progress:number)=>cuts.filter(cut=>progress>=cut).length};
}
