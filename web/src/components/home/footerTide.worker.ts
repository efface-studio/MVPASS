import { createTide, type Scene } from "./footerTideMotion";

export type Frame = { phase: number; elapsed: number };
export type TideMessage = { scene: Scene } | Frame;

let surface: OffscreenCanvas;
let draw: ReturnType<typeof createTide>;

self.onmessage = ({data}: MessageEvent<TideMessage>) => {
  if ("scene" in data) {
    const { w, h, ratio } = data.scene;
    surface = new OffscreenCanvas(Math.round(w * ratio), Math.round(h * ratio));
    const ctx = surface.getContext("2d");
    if (!ctx) throw Error("Canvas 2D unavailable");
    draw = createTide(ctx, data.scene);
    return;
  }
  draw(data.phase, data.elapsed);
  const bitmap = surface.transferToImageBitmap();
  self.postMessage(bitmap, {transfer: [bitmap]});
};
