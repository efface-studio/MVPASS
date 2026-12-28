"use client";

import { useEffectEvent, useLayoutEffect, useRef } from "react";


export function ramp(t: number, from: number, to: number) {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
}

export function useScrollScene<T extends HTMLElement = HTMLElement>(
  paint: (stage: HTMLElement, progress: number) => void,
) {
  const scene = useRef<T>(null);
  const render = useEffectEvent(paint);
  useLayoutEffect(() => {
    const root = scene.current;
    const stage = root?.querySelector<HTMLElement>("[data-pin]");
    if (!root || !stage) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0, visible = false, last = -1;
    const draw = () => {
      frame = 0;
      const {top, height} = root.getBoundingClientRect();
      const distance = Math.max(1, height - stage.offsetHeight);
      const p = motion.matches ? 0 : Math.min(1, Math.max(0, -top / distance));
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
    observer.observe(root);
    size.observe(root);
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
  }, []);
  return {scene};
}

export function sceneSteps(...cuts:number[]) {
  return {index:(progress:number)=>cuts.filter(cut=>progress>=cut).length};
}
