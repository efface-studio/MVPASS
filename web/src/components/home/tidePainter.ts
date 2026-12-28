import { createTide, type Scene } from "./footerTideMotion";
import type { Frame, TideMessage } from "./footerTide.worker";

export { prepareTide } from "./footerTideMotion";

// One frame in flight. Slow devices skip stale work instead of queueing frames
// that would play after the footer has left the screen or motion is disabled.
export function painter(ctx: CanvasRenderingContext2D, scene: Scene, animate: boolean) {
  let worker: Worker | undefined;
  let local: ReturnType<typeof createTide> | undefined;
  let busy = false, disposed = false;
  let next: Frame | undefined;
  let sent: Frame | undefined;
  const send = (payload: TideMessage, transfer: Transferable[] = []) => worker?.postMessage(payload, transfer);
  function fallback() {
    worker?.terminate();
    worker = undefined;
    if (disposed || local) return;
    local = createTide(ctx, scene);
    const frame = next ?? sent;
    if (frame) local(frame.phase, frame.elapsed);
    next = sent = undefined;
  }
  function flush() {
    if (busy || !worker || !next || disposed) return;
    busy = true;
    sent = next;
    next = undefined;
    send(sent);
  }
  async function begin() {
    const { brand, text } = scene;
    if (!animate || !brand || !text || typeof Worker === "undefined" ||
      typeof OffscreenCanvas === "undefined" || typeof createImageBitmap === "undefined") return fallback();
    try {
      worker = new Worker(new URL("./footerTide.worker.ts", import.meta.url));
      worker.onerror = fallback;
      worker.onmessageerror = fallback;
      worker.onmessage = ({data}: MessageEvent<ImageBitmap>) => {
        if (!disposed && worker && sent) {
          ctx.globalCompositeOperation = "copy";
          ctx.drawImage(data, 0, 0);
          ctx.globalCompositeOperation = "source-over";
        }
        data.close();
        sent = undefined;
        busy = false;
        flush();
      };
      busy = true;
      // Use the page's loaded font and SVG, including the original pixel density.
      const [logo, words] = await Promise.all([createImageBitmap(brand.surface), createImageBitmap(text.surface)]);
      if (disposed || !worker) { logo.close(); words.close(); return; }
      send({scene: {...scene, brand:{...brand,surface:logo}, text:{...text,surface:words}}}, [logo, words]);
      busy = false;
      flush();
    } catch {
      fallback();
    }
  }
  void begin();
  return {
    draw(phase: number, elapsed: number) {
      if (local) local(phase, elapsed);
      else { next = {phase, elapsed}; flush(); }
    },
    pause() {
      // Discard both the outstanding response and any queued input while hidden.
      next = sent = undefined;
    },
    dispose() {
      disposed = true;
      worker?.terminate();
      worker = undefined;
    },
  };
}
