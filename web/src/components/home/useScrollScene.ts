"use client";

import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

export function ramp(t: number, from: number, to: number) {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
}

/**
 * Each pair of adjacent scenes shares one transition. CSS keeps both stages
 * pinned while the outgoing scene fades. Progress is -1…0 for entry and 0…1 for
 * the story. Read layout only during a ScrollTrigger refresh, never per frame.
 */
export function useScrollScene(
  paint: (stage: HTMLElement, progress: number) => void,
  onPosition?: (p: number) => void,
) {
  const scene = useRef<HTMLElement>(null);
  const controller = useRef<((p: number) => void) | null>(null);
  const render = useEffectEvent(paint);
  const report = useEffectEvent((p: number) => onPosition?.(p));

  useLayoutEffect(() => {
    const root = scene.current;
    const stage = root?.querySelector<HTMLElement>("[data-pin]");
    if (!root || !stage) return;
    gsap.registerPlugin(ScrollTrigger);
    const media = gsap.matchMedia(root);
    media.add("(prefers-reduced-motion: no-preference)", () => {
      let distance = 1, entrance = 0, departure = 0;
      const start = () => {
        const style = getComputedStyle(root);
        const top = parseFloat(getComputedStyle(stage).top);
        const lead = Math.max(0, top - parseFloat(style.scrollMarginTop));
        const pace = Number(style.getPropertyValue("--pace"));
        const bridge = lead / (pace - 1);
        entrance = lead + bridge;
        departure = Math.max(0, -parseFloat(style.marginBottom));
        distance = Math.max(1, root.offsetHeight - stage.offsetHeight - departure - lead);
        return "top " + (top + bridge) + "px";
      };
      const total = () => entrance + distance + departure;
      // Independent timed scrubs drift apart on fast scrolls, refresh and
      // anchor jumps. Both pins must paint from the same actual scroll offset.
      let previous = NaN;
      const update = (self: ScrollTrigger) => {
        const px = self.progress * total() - entrance;
        const incoming = entrance ? Math.min(1, 1 + px / entrance) : 1;
        const entering = ramp(incoming, .43, .84);
        const leaving = departure ? ramp(px, distance, distance + .85 * departure) : 0;
        // Opacity is local to the stage. An inherited custom property here
        // invalidates the whole dashboard or workbook on every frame.
        stage.style.opacity = entering.toFixed(4);
        stage.style.setProperty("--leave", Math.min(leaving,.6).toFixed(4));
        stage.style.pointerEvents = entering < .1 || leaving > .4 ? "none" : "";
        const p = px < 0 ? incoming - 1 : Math.min(1, px / distance);
        if (p === previous) return;
        previous = p;
        render(stage, p);
        report(Math.max(0, p));
      };
      const track = ScrollTrigger.create({
        trigger: root, start, end: () => "+=" + total(),
        onUpdate: update, onRefresh: update,
      });
      const seek = (p: number) => {
        window.scrollTo({ top: track.start + entrance + p * distance, behavior: "instant" });
        ScrollTrigger.update();
      };
      controller.current = seek;
      const revealFocus = () => {
        if (stage.style.pointerEvents === "none") seek(0);
      };
      stage.addEventListener("focusin", revealFocus);
      update(track);
      return () => {
        stage.removeEventListener("focusin", revealFocus);
        controller.current = null;
        stage.removeAttribute("style");
        delete stage.dataset.state;
      };
    });
    return () => media.revert();
  }, []);

  return { scene, seek: (p: number) => controller.current?.(p) };
}
