"use client";

import { useEffect, useRef } from "react";
import { wordmarkSrc } from "../Wordmark";

type Module = typeof import("./tidePainter");
type Tide = Awaited<ReturnType<Module["prepareTide"]>> & Pick<Module, "painter">;

export function FooterTide() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext("2d");
    if (!node || !ctx) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let tide: Tide | undefined;
    let visible = false,
      started = false,
      frame = 0,
      last = 0,
      elapsed = 0,
      phase = 0;
    let width = 0,
      height = 0,
      disposed = false;
    let renderer: ReturnType<Tide["painter"]> | undefined;
    let animated = false;

    const update = (now: number) => {
      if (!tide || !renderer) return;
      const dt = last ? Math.max(0, Math.min((now - last) / 1000, 0.05)) : 0;
      phase += dt * 0.35;
      if (started) elapsed = (elapsed + dt) % tide.cycle;
      renderer.draw(phase, reduce.matches ? tide.logoHold : elapsed);
      last = now;
      if (!reduce.matches) frame = requestAnimationFrame(update);
    };

    const sync = () => {
      cancelAnimationFrame(frame);
      last = 0;
      if (!tide || !visible || document.hidden || !width || !height || disposed) {
        renderer?.pause();
        return;
      }
      const ratio = Math.min(3, Math.max(2, Math.ceil(devicePixelRatio)), 4096 / width);
      const w = Math.round(width * ratio),
        h = Math.round(height * ratio);
      if (!renderer || node.width !== w || node.height !== h || animated === reduce.matches) {
        renderer?.dispose();
        animated = !reduce.matches;
        node.width = w;
        node.height = h;
        renderer = tide.painter(ctx, tide.compose(width, height, ratio), animated);
      }
      update(performance.now());
    };
    const size = new ResizeObserver(([entry]) => {
      if (!entry) return;
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      sync();
    });
    const view = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        visible = entry.isIntersecting;
        if (!visible) {
          started = false;
          elapsed = 0;
        } else if (entry.intersectionRatio >= 0.5) started = true;
        sync();
      },
      { threshold: [0, 0.5] },
    );
    const preload = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        preload.disconnect();
        void import("./tidePainter")
          .then(async ({ prepareTide, painter }) => ({ ...await prepareTide(wordmarkSrc), painter }))
          .then((motion) => {
            if (disposed) return;
            tide = motion;
            sync();
          })
          .catch(() => {
            // All links and the static logo remain available if loading fails.
          });
      },
      { rootMargin: "640px" },
    );
    preload.observe(node);
    view.observe(node);
    size.observe(node);
    reduce.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      disposed = true;
      renderer?.dispose();
      preload.disconnect();
      view.disconnect();
      size.disconnect();
      reduce.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      cancelAnimationFrame(frame);
    };
  }, []);
  return <canvas aria-hidden="true" ref={canvas} className="mp-foot-tide" />;
}
