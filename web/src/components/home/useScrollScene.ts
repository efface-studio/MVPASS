"use client";

import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

export function ramp(t: number, from: number, to: number) {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
}

/** Map equal scroll distances to existing key frames. The inverse keeps
 * buttons, animated seeks and deep links at the same frame on touch screens. */
export function sceneSteps(...cuts: number[]) {
  const times = [0, ...cuts, 1];
  const count = times.length - 1;
  function index(time: number) {
    let i = 0;
    while (i + 1 < count && time >= (times[i + 1] ?? 1)) i++;
    return i;
  }
  return {
    index,
    time(position: number) {
      if (position <= 0 || position >= 1) return position;
      const step = position * count;
      const i = Math.floor(step);
      const from = times[i] ?? 0, to = times[i + 1] ?? 1;
      return from + (step - i) * (to - from);
    },
    position(time: number) {
      const i = index(time);
      const from = times[i] ?? 0, to = times[i + 1] ?? 1;
      return (i + (time - from) / (to - from)) / count;
    },
  };
}

/**
 * Each pair of adjacent scenes shares one transition. CSS keeps both stages
 * pinned while the outgoing scene fades. Progress is -1…0 for entry and 0…1 for
 * the story. Read layout only during a ScrollTrigger refresh, never per frame.
 */
export function useScrollScene(
  paint: (stage: HTMLElement, progress: number) => void,
  onPosition?: (p: number) => void,
  steps?: ReturnType<typeof sceneSteps>,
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
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    media.add(motion.media, () => {
      let distance = 1, entrance = 0, departure = 0, height = 0;
      let viewport = window.innerHeight, width = window.innerWidth;
      let mobileSteps: typeof steps;
      const start = () => {
        const style = getComputedStyle(root);
        mobileSteps = style.getPropertyValue("--mobile-step") ? steps : undefined;
        const top = parseFloat(getComputedStyle(stage).top);
        const lead = Math.max(0, top - parseFloat(style.scrollMarginTop));
        // The preceding scene's overlap is this scene's entrance, even when
        // the entire transition fits in one viewport and the lead is zero.
        const before = root.previousElementSibling;
        entrance = before ? Math.max(0, -parseFloat(getComputedStyle(before).marginBottom)) : 0;
        const bridge = Math.max(0, entrance - lead);
        departure = Math.max(0, -parseFloat(style.marginBottom));
        viewport = window.innerHeight;
        width = window.innerWidth;
        height = root.offsetHeight;
        distance = Math.max(1, height - stage.offsetHeight - departure - lead);
        return "top " + (top + bridge) + "px";
      };
      const total = () => entrance + distance + departure;
      // Independent timed scrubs drift apart on fast scrolls, refresh and
      // anchor jumps. Both pins must paint from the same actual scroll offset.
      let previous = NaN, lastEnter = NaN, lastLeave = NaN;
      const update = (self: ScrollTrigger) => {
        // The shorter static layout can dispatch a final scroll before GSAP
        // detaches this trigger. Keep the visitor's current tab in that case.
        if (!motion.matches) return;
        // WebKit can clamp scrollY to a shorter page before delivering the
        // resize. Don't interpret that offset using the old scene geometry.
        if (ScrollTrigger.isTouch && viewport !== window.innerHeight) {
          if (root.offsetHeight !== height) return;
          viewport = window.innerHeight;
        }
        const px = self.progress * total() - entrance;
        const incoming = entrance ? Math.min(1, 1 + px / entrance) : 1;
        const entering = ramp(incoming, .43, .86);
        const leaving = departure ? ramp(px, distance, distance + .85 * departure) : 0;
        // Opacity is local to the stage. An inherited custom property here
        // invalidates the whole dashboard or workbook on every frame.
        if (lastEnter !== entering || lastLeave !== leaving) {
          if (lastEnter !== entering) {
            stage.style.opacity = Math.min(1, entering * 5).toFixed(4);
            stage.style.setProperty("--enter", entering.toFixed(4));
          }
          if (lastLeave !== leaving) stage.style.setProperty("--leave", leaving.toFixed(4));
          const events = entering < .1 || leaving > .4 ? "none" : "";
          if (stage.style.pointerEvents !== events) stage.style.pointerEvents = events;
          lastEnter = entering;
          lastLeave = leaving;
        }
        const position = px < 0 ? incoming - 1 : Math.min(1, px / distance);
        const p = mobileSteps ? mobileSteps.time(position) : position;
        if (p === previous) return;
        previous = p;
        render(stage, p);
        report(Math.max(0, p));
      };
      const track = ScrollTrigger.create({
        trigger: root, start, end: () => "+=" + total(),
        onUpdate: update, onRefresh: update,
      });
      const offset = (p: number) => track.start + entrance + (mobileSteps ? mobileSteps.position(p) : p) * distance;
      let restore = 0;
      const seek = (p: number) => {
        cancelAnimationFrame(restore);
        // A tab can be activated before the debounced resize refresh.
        if (viewport !== window.innerHeight || width !== window.innerWidth) track.refresh();
        window.scrollTo({ top: offset(p), behavior: "instant" });
        ScrollTrigger.update();
      };
      controller.current = seek;
      // ScrollTrigger ignores small, height-only resizes on touch devices.
      // A change to viewport units can still move later scenes by thousands
      // of pixels. Remeasure only scenes whose layout actually changed.
      const resize = ScrollTrigger.isTouch && new ResizeObserver(([entry]) => {
        if (!entry || Math.round(entry.contentRect.height) === height) return;
        const before = distance;
        const frame = Math.max(0, previous);
        const current = previous >= -.001 && previous < 1;
        const from = offset(frame);
        track.refresh();
        track.update();
        const to = offset(frame);
        // Let the other scenes remeasure before updating the shared scroll
        // position, or a later scene may treat the new offset as its own.
        cancelAnimationFrame(restore);
        if (current && Math.abs(before - distance) > 1) {
          restore = requestAnimationFrame(() => {
            // WebKit may compensate partway after resize. A jump outside
            // both offsets is new navigation and must take precedence.
            const y = window.scrollY;
            if (y >= Math.min(from, to) - 2 && y <= Math.max(from, to) + 2) seek(frame);
          });
        }
      });
      if (resize) resize.observe(root);
      const revealFocus = () => {
        if (stage.style.pointerEvents === "none") seek(0);
      };
      stage.addEventListener("focusin", revealFocus);
      update(track);
      return () => {
        if (resize) resize.disconnect();
        cancelAnimationFrame(restore);
        stage.removeEventListener("focusin", revealFocus);
        controller.current = null;
        stage.removeAttribute("style");
        delete stage.dataset.state;
      };
    });
    return () => media.revert();
  }, [steps]);

  return { scene, seek: (p: number) => controller.current?.(p) };
}
