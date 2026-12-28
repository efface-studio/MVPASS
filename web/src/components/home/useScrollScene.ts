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
    const demo = stage.hasAttribute("data-demo");
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0, visible = false, last = -1;
    let inset: number | undefined;
    const draw = () => {
      frame = 0;
      const {top, height} = root.getBoundingClientRect();
      const distance = Math.max(1, height - stage.offsetHeight);
      inset ??= demo ? parseFloat(getComputedStyle(stage).top) || 0 : 0;
      const p = motion.matches ? 0 : Math.min(1, Math.max(0, (inset - top) / distance));
      if (p === last) return;
      last = p;
      render(stage, p);
    };
    const schedule = () => {
      if (visible && !frame) frame = requestAnimationFrame(draw);
    };
    const measure = () => {
      inset = undefined;
      schedule();
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      // Load each scene's decorative assets once, shortly before it arrives.
      if (visible && !stage.hasAttribute("data-near")) stage.setAttribute("data-near", "");
      schedule();
    }, {rootMargin:"480px 0px"});
    const size = new ResizeObserver(() => {
      if (demo) stage.style.setProperty("--take-height", stage.offsetHeight + "px");
      measure();
    });
    observer.observe(root);
    size.observe(root);
    size.observe(stage);
    motion.addEventListener("change",measure);
    window.addEventListener("scroll",schedule,{passive:true});
    window.addEventListener("resize",measure);
    window.addEventListener("pageshow",schedule);
    draw();
    return () => {
      observer.disconnect();
      size.disconnect();
      motion.removeEventListener("change",measure);
      window.removeEventListener("scroll",schedule);
      window.removeEventListener("resize",measure);
      window.removeEventListener("pageshow",schedule);
      cancelAnimationFrame(frame);
    };
  }, []);
  // Keep manual selections in sync with the scroll position. The pinned
  // content stays in place, so the next wheel/touch continues from this step.
  function align(progress: number) {
    const root = scene.current;
    const stage = root?.querySelector<HTMLElement>("[data-demo]");
    if (!root || !stage || getComputedStyle(stage).position !== "sticky") return;
    const inset = parseFloat(getComputedStyle(stage).top) || 0;
    const top = root.getBoundingClientRect().top - inset + (root.offsetHeight - stage.offsetHeight) * progress;
    window.scrollBy({top, behavior:"instant"});
  }
  return {scene, align};
}

export function sceneSteps(...cuts:number[]) {
  return {index:(progress:number)=>cuts.filter(cut=>progress>=cut).length};
}
