"use client";

import { useEffectEvent, useLayoutEffect, useRef } from "react";


export function ramp(t: number, from: number, to: number) {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
}

// Only animate the illustration. Reading order and anchor positions follow the DOM.
export function useScrollScene(
  paint: (stage: HTMLElement, progress: number) => void,
  duration: number,
) {
  const scene = useRef<HTMLElement>(null);
  const render = useEffectEvent(paint);
  useLayoutEffect(() => {
    const stage = scene.current?.querySelector<HTMLElement>("[data-pin]");
    if (!stage) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const play = () => {
      cancelAnimationFrame(frame);
      if (motion.matches) return render(stage, 1);
      const start = performance.now();
      const tick = (now:number) => {
        const p = Math.max(0, Math.min(1, (now-start)/duration));
        render(stage, p);
        if (p < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      play();
    }, {rootMargin:"0px 0px -20%"});
    observer.observe(stage);
    motion.addEventListener("change",play);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change",play);
      cancelAnimationFrame(frame);
    };
  }, [duration]);
  return {scene};
}

export function sceneSteps(...cuts:number[]) {
  return {index:(progress:number)=>cuts.filter(cut=>progress>=cut).length};
}
