"use client";

import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { scrollTrack, seekFrame } from "./scrollFrame";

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
 * the story. Read layout only when geometry changes, never per frame.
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
    return scrollTrack(root, () => {
      let distance=1,entrance=0,departure=0,start=0;
      let previous=NaN,lastEnter=NaN,lastLeave=NaN;
      // Touch WebKit can report zero touch points with a coarse primary pointer.
      // Follow the same media query that determines layout and overlap in CSS.
      const coarse=window.matchMedia("(pointer: coarse)");
      let mobileSteps:typeof steps;
      const offset=(p:number)=>start+entrance+(mobileSteps?mobileSteps.position(p):p)*distance;
      const measure=(y:number)=>{
        const active=previous>=-.001&&previous<1&&(coarse.matches||navigator.maxTouchPoints>0);
        const frame=Math.max(0,previous);
        const from=offset(frame);
        const oldDistance=distance;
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
        distance=Math.max(1,root.offsetHeight-stage.offsetHeight-departure-lead);
        start=root.getBoundingClientRect().top+y-top-bridge;
        // Touch browsers may change the viewport while hiding their controls.
        // Preserve the active frame unless the visitor has sought elsewhere.
        const to=offset(frame);
        if(active&&Math.abs(oldDistance-distance)>1&&y>=Math.min(from,to)-2&&y<=Math.max(from,to)+2)return to;
        return undefined;
      };
      const paint=(y:number)=>{
        const px=Math.max(-entrance,Math.min(distance+departure,y-start-entrance));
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
      const seek=(p:number)=>seekFrame(()=>offset(p));
      controller.current=seek;
      const revealFocus=()=>{if(stage.style.pointerEvents==="none")seek(0);};
      stage.addEventListener("focusin",revealFocus);
      return {measure,paint,dispose(){
        stage.removeEventListener("focusin",revealFocus);
        controller.current=null;
        stage.removeAttribute("style");
        delete stage.dataset.state;
      }};
    });
  }, [steps]);

  return { scene, seek: (p: number) => controller.current?.(p) };
}
