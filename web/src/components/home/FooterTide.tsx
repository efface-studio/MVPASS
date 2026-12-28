"use client";

import { useEffect, useRef } from "react";

// Project a rippling sheet of points. The crests trace the two folds of the MV mark.
function drawTide(ctx: CanvasRenderingContext2D, w: number, h: number, time: number) {
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = ctx.strokeStyle = "#fff";
  const rows = w < 760 ? 32 : 54;
  const columns = Math.min(270, Math.max(80, Math.ceil(w / 7)));
  const crest = (x: number, middle: number, spread: number) =>
    Math.exp(-(((x - middle) / spread) ** 2));
  const offsets = new Float32Array(rows + 1);
  const contours: Path2D[] = [];
  const bands = new Float32Array(rows + 1);
  for (let j = 0; j <= rows; j++) {
    const z = j / rows;
    if (j % 6 === 0) contours.push(new Path2D());
    offsets[j] = 3.6 * z + .38 * Math.sin(time + z * 3);
    bands[j] = 3 * z + .74 * Math.sin(time * .8 + z);
  }
  const sweep = .054 * Math.sin(time);
  for (let i = 0; i <= columns; i++) {
    const u = -.22 + i * 1.52 / columns;
    const left = crest(u, .19 + sweep, .136);
    const peak = crest(u, .59 - .65 * sweep, .16);
    const turn = crest(u, 1.1 + .04 * Math.sin(time + 1.7), .18);
    const y0 = .65 - .56 * left - .59 * peak - .84 * turn;
    const depth = .25 - .37 * crest(u, .38, .16) + .23 * crest(u, .14, .17);
    const brightness = .5 + .5 * Math.cos(12 * u - time * 1.7);
    const wire = i % 6 === 0;
    ctx.beginPath();
    for (let j = 0; j <= rows; j++) {
      const z = j / rows;
      const x = (u + (.32 - u) * .16 * z + .117 * Math.sin(offsets[j]! + 5 * u) + .065 * z) * w;
      const y = (y0 + z * depth + .058 * Math.sin(11*u - z*4.4 + time) - .08 * Math.cos(bands[j]! + 4*u)) * h;
      if (wire) ctx.lineTo(x, y);
      if (j % 6 === 0) contours[j/6]!.lineTo(x, y);
      const r = (w < 760 ? .68 : .86) * (1 - z * .44);
      ctx.globalAlpha = (.66 + .24 * brightness) * (1 - .72 * z);
      ctx.fillRect(x - r, y - r, 2*r, 2*r);
    }
    if (wire) {
      ctx.globalAlpha = .36;
      ctx.lineWidth = .65;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = .31;
  for (const line of contours) ctx.stroke(line);
}

export function FooterTide() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext("2d");
    if (!node || !ctx) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false, frame = 0, last = 0, phase = 0;
    let w = 0, h = 0;
    const update = (now: number) => {
      // Advance on every refresh. A stall or foreground return must not
      // fast-forward the surface to catch up to wall clock time.
      if (last) phase += Math.max(0, Math.min(34, now - last)) * .00035;
      drawTide(ctx, w, h, phase);
      last = now;
      if (!reduce.matches) frame = requestAnimationFrame(update);
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      last = 0;
      if (!visible || document.hidden || !w || !h) return;
      // Defer allocating the full backing store until the footer is in view.
      const ratio = Math.min(2, Math.max(1.5, devicePixelRatio), 3200 / w);
      const width = Math.round(w * ratio), height = Math.round(h * ratio);
      if (node.width !== width || node.height !== height) {
        node.width = width;
        node.height = height;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      }
      update(performance.now());
    };
    const size = new ResizeObserver(([entry]) => {
      if (!entry) return;
      w = entry.contentRect.width;
      h = entry.contentRect.height;
      sync();
    });
    const view = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      sync();
    });
    view.observe(node);
    size.observe(node);
    reduce.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      view.disconnect();
      size.disconnect();
      reduce.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      cancelAnimationFrame(frame);
    };
  }, []);
  return <canvas aria-hidden="true" ref={canvas} className="mp-foot-tide"/>;
}
