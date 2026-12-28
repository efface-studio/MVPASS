// Measure every active scene before any of them changes styles in this frame.
type Measure = () => (() => void) | undefined;
const pending = new Set<Measure>();
let frame = 0;

function flush() {
  frame = 0;
  const reads = Array.from(pending);
  pending.clear();
  const writes = reads.map(read => read());
  for (const write of writes) write?.();
}

export function scheduleScroll(measure: Measure) {
  pending.add(measure);
  if (!frame) frame = requestAnimationFrame(flush);
}

export function cancelScroll(measure: Measure) {
  pending.delete(measure);
  if (!pending.size && frame) {
    cancelAnimationFrame(frame);
    frame = 0;
  }
}
