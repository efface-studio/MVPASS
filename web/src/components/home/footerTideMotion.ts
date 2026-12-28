const slogan = "Just Show up.";
const font = '710 128px "MovePass Home", sans-serif';
const logoHold = 1.55;
const change = logoHold + 1.65;
const textHold = change + 1.95;
const release = textHold + 1.85;
const disperse = 1.45;
const cycle = release + disperse + 2.65;
const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};

function drawSlogan(pen: CanvasRenderingContext2D, w: number, h: number) {
  pen.font = font;
  pen.letterSpacing = "-4.5px";
  const m = pen.measureText(slogan);
  const scale = (w - 8) / (m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
  pen.translate(w / 2, h / 2);
  pen.scale(scale, scale);
  pen.fillStyle = "white";
  pen.fillText(
    slogan,
    (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2,
    (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2,
  );
}

// Only particle targets use the coarse grid. Draw the resting shape at the
// canvas resolution so curves and diagonals keep their antialiased edges.
function artwork(maxWidth: number, pitch: number, count: number, density: number, logo?: HTMLImageElement) {
  const cols = Math.floor(maxWidth / pitch);
  const rows = Math.ceil((cols * 590) / 2084);
  const width = cols * pitch,
    height = rows * pitch;
  const surface = document.createElement("canvas");
  surface.width = width * density;
  surface.height = height * density;
  const pen = surface.getContext("2d")!;
  const { width: w, height: h } = surface;
  if (logo) pen.drawImage(logo, 0, 0, w, h);
  else drawSlogan(pen, w, h);

  const image = pen.getImageData(0, 0, w, h);
  const pixels = image.data;
  const step = pitch * density;
  const middle = Math.floor(step / 2);
  const cells: number[] = [];
  for (let col = 0; col < cols; col++) {
    for (let row = 0; row < rows; row++) {
      const sample = (row * step + middle) * w + col * step + middle;
      if (pixels[4 * sample + 3]! >= 96) cells.push(row * cols + col);
    }
  }
  if (logo) {
    // Preserve the V's blue–mint hue and a faint pixel texture in the ink.
    // The slogan uses the original font without a perforated screen.
    const gap = Math.max(1, Math.round(step * 0.22));
    for (let y = 0; y < h; y++) {
      for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
        if (!pixels[i + 3]) continue;
        const tint = pixels[i + 2]! - pixels[i]! > 75 ? 0.52 : 0;
        pixels[i] = mix(255, pixels[i]!, tint);
        pixels[i + 1] = mix(255, pixels[i + 1]!, tint);
        pixels[i + 2] = mix(255, pixels[i + 2]!, tint);
        if (x % step < gap || y % step < gap) pixels[i + 3] = pixels[i + 3]! * 0.79;
      }
    }
    pen.putImageData(image, 0, 0);
  }
  // Both grids share the same number of moving particles, sampled left
  // to right to avoid crossing the entire stage between the two holds.
  const xs = new Float32Array(count),
    ys = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    const cell = cells[Math.floor(((k + 0.5) * cells.length) / count)] ?? 0;
    xs[k] = ((cell % cols) + 0.5) * pitch - width / 2;
    ys[k] = (Math.floor(cell / cols) + 0.5) * pitch - height / 2;
  }
  return { surface, xs, ys, width, height };
}

type Artwork = Omit<ReturnType<typeof artwork>, "surface"> & { surface: HTMLCanvasElement | ImageBitmap };
type Pen = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
function drawArtwork(ctx: Pen, art: Artwork, cx: number, cy: number) {
  ctx.drawImage(
    art.surface,
    Math.round(cx - art.width / 2),
    Math.round(cy - art.height / 2),
    art.width,
    art.height,
  );
}

// Apply the reflection only to lit pixels, never the sky between them.
function illuminate(ctx: Pen, art: Artwork, x: number, cy: number, strength: number) {
  if (strength <= 0) return;
  const r = art.width * 0.19;
  const beam = ctx.createLinearGradient(x - r, cy, x + r, cy + r * 0.6);
  beam.addColorStop(0, "#c7efff00");
  beam.addColorStop(0.36, "#b3faff78");
  beam.addColorStop(0.53, "#ffffffa8");
  beam.addColorStop(0.7, "#e4f0ff52");
  beam.addColorStop(1, "#c7efff00");
  ctx.save();
  ctx.globalCompositeOperation = "source-atop";
  ctx.globalAlpha = strength;
  ctx.fillStyle = beam;
  ctx.fillRect(x - 2 * r, cy - art.height, 4 * r, art.height * 2);
  ctx.restore();
}

function transfer(
  ctx: Pen,
  from: Artwork,
  to: Artwork,
  cx: number,
  cy: number,
  t: number,
  dx: Float32Array,
  dy: Float32Array,
  pitch: number,
) {
  const { width, height } = to;
  const center = cx + mix(-0.76, 0.76, t) * width;
  const gap = width * 0.16;
  // Keep the two readable halves on the original grid and dissolve only
  // the columns passing through the moving band.
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - width, cy - height, center - cx + width, height * 2);
  ctx.clip();
  ctx.globalAlpha = 0.91;
  drawArtwork(ctx, to, cx, cy);
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.rect(center, cy - height, cx + width - center, height * 2);
  ctx.clip();
  ctx.globalAlpha = 0.91;
  drawArtwork(ctx, from, cx, cy);
  ctx.restore();

  const edge = ctx.createLinearGradient(center - gap, 0, center + gap, 0);
  edge.addColorStop(0, "#fff");
  edge.addColorStop(0.36, "#ffffff00");
  edge.addColorStop(0.64, "#ffffff00");
  edge.addColorStop(1, "#fff");
  ctx.save();
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = edge;
  ctx.fillRect(cx - width, cy - height, width * 2, height * 2);
  ctx.restore();
  illuminate(ctx, from, center + gap, cy, 0.65);
  const light = ctx.createLinearGradient(center - gap, cy, center + gap, cy);
  light.addColorStop(0, "#eef6ff");
  light.addColorStop(0.36, "#d9fffa");
  light.addColorStop(0.7, "#ffffff");
  light.addColorStop(1, "#ccdaff");
  ctx.fillStyle = light;
  ctx.beginPath();
  for (let k = 0; k < from.xs.length; k++) {
    const ax = cx + from.xs[k]!,
      bx = cx + to.xs[k]!;
    if (center < ax - gap || center > bx + gap) continue;
    const p = smooth((center - ax + gap) / (bx - ax + 2 * gap));
    const intensity = 4 * p * (1 - p);
    const x = mix(ax, bx, p) + intensity * gap * (0.48 * dx[k]! + 0.24 * dy[k]!);
    const y = cy + mix(from.ys[k]!, to.ys[k]!, p) + intensity * height * (0.22 * dy[k]! - 0.28 * dx[k]!);
    const r = pitch * (0.12 + 0.14 * Math.abs(dx[k]!));
    ctx.globalAlpha = intensity * 0.85;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    if (k % 7 === 0) {
      ctx.moveTo(x, y);
      ctx.lineTo(x - intensity * width * 0.022, y + intensity * height * 0.03 * dx[k]!);
    }
  }
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = light;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function compose(w: number, h: number, ratio: number, logo?: HTMLImageElement) {
  const columns = clamp(Math.ceil(w / 5.2), 116, 376);
  const rows = clamp(Math.round(w * 0.022), 22, 42);
  const count = rows * columns;
  const width = Math.min(w * 0.64, h * 1.26);
  const pitch = clamp(Math.round(width / 155), 2, 4);
  const density = Math.ceil(ratio);
  const brand = logo && artwork(width, pitch, count, density, logo);
  const text = logo && artwork(width * 1.12, pitch, count, density);
  return { w, h, columns, rows, pitch, ratio, brand, text };
}

export type Scene = Omit<ReturnType<typeof compose>, "brand" | "text"> & {
  brand?: Artwork;
  text?: Artwork;
};

export function createTide(ctx: Pen, scene: Scene) {
  const { w, h, columns, rows, pitch, ratio, brand, text } = scene;
  const count = columns * rows;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const cx = w / 2,
    cy = h * (w < 760 ? 0.56 : 0.53);
  const wave = ctx.createLinearGradient(0, 0, w, 0);
  wave.addColorStop(0, "#e0f2ff");
  wave.addColorStop(0.25, "#b1d5ff");
  wave.addColorStop(0.44, "#f0f1ff");
  wave.addColorStop(0.56, "#c6ceff");
  wave.addColorStop(0.72, "#b6efff");
  wave.addColorStop(0.86, "#aefff3");
  wave.addColorStop(1, "#f1f9ff");
  const dx = new Float32Array(count),
    dy = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    dx[k] = Math.cos(k * 2.399963);
    dy[k] = Math.sin(k * 4.079937);
  }
  const strands = Array.from({ length: rows }, (_, j) => ({
    z: j / (rows - 1),
    arc: 0,
    band: 0,
    x: new Float32Array(columns),
    y: new Float32Array(columns),
  }));
  const crest = (u: number, center: number, spread: number) => Math.exp(-(((u - center) / spread) ** 2));

  return (phase: number, elapsed: number) => {
    const form = brand
      ? smooth((elapsed - 0.28) / (logoHold - 0.28)) - smooth((elapsed - release) / disperse)
      : 0;
    const shape = elapsed < change ? brand : text;
    const solid = smooth((form - 0.87) / 0.13);
    ctx.clearRect(0, 0, w, h);
    if (brand && text && elapsed >= change && elapsed < textHold) {
      transfer(ctx, brand, text, cx, cy, (elapsed - change) / (textHold - change), dx, dy, pitch);
      return;
    }
    if (shape && solid) {
      const appearance =
        shape === brand
          ? (elapsed - logoHold) / (change - logoHold)
          : (elapsed - textHold) / (release - textHold);
      const sweep = smooth(appearance);
      ctx.globalAlpha = solid * (0.91 + 0.09 * Math.sin(sweep * Math.PI));
      drawArtwork(ctx, shape, cx, cy);
      ctx.globalAlpha = 1;
      illuminate(ctx, shape, cx + (sweep - 0.5) * shape.width * 1.64, cy, Math.sin(sweep * Math.PI));
      if (solid === 1) return;
    }
    const tilt = 0.054 * Math.sin(phase);
    const mesh = 1 - smooth(form / 0.27);
    const spread = 4 * form * (1 - form);
    ctx.fillStyle = wave;
    ctx.strokeStyle = wave;
    ctx.lineWidth = 0.72;
    const trails = spread > 0 ? new Path2D() : null;
    for (const row of strands) {
      row.arc = 3.6 * row.z + 0.38 * Math.sin(phase + row.z * 3);
      row.band = 3 * row.z + 0.74 * Math.sin(phase * 0.8 + row.z);
    }
    for (let i = 0; i < columns; i++) {
      const u = (1.52 * i) / (columns - 1) - 0.22;
      const high =
        0.65 -
        0.56 * crest(u, 0.19 + tilt, 0.136) -
        0.59 * crest(u, 0.59 - 0.65 * tilt, 0.16) -
        0.84 * crest(u, 1.1 + 0.04 * Math.sin(phase + 1.7), 0.18);
      const depth = 0.25 - 0.37 * crest(u, 0.38, 0.16) + 0.23 * crest(u, 0.14, 0.17);
      const light = 0.5 + 0.5 * Math.cos(14 * u - phase * 2.2);
      const wire = mesh && i % 6 === 0;
      if (wire) ctx.beginPath();
      for (let j = 0; j < rows; j++) {
        const k = i * rows + j;
        const row = strands[j]!;
        const { z, arc, band } = row;
        const wx = (u + (0.32 - u) * 0.16 * z + 0.117 * Math.sin(arc + 5 * u) + 0.065 * z) * w;
        const wy =
          (high + z * depth + 0.058 * Math.sin(11 * u - z * 4.4 + phase) - 0.08 * Math.cos(band + 4 * u)) * h;
        if (mesh) {
          row.x[i] = wx;
          row.y[i] = wy;
          if (wire) ctx.lineTo(wx, wy);
        }

        let x = wx,
          y = wy;
        if (shape && form) {
          const tx = cx + shape.xs[k]!,
            ty = cy + shape.ys[k]!;
          // Points travel in gently twisting strands on the way in and fan
          // out along the current wave on release.
          const offsetX = h * (0.047 * dx[k]! + 0.115 * Math.cos(phase + u * 9 + z * 5.2));
          const offsetY = h * (0.074 * dy[k]! + 0.19 * Math.sin(phase + u * 9 + z * 5.2));
          x = mix(wx, tx, form) + spread * offsetX;
          y = mix(wy, ty, form) + spread * offsetY;
          if (trails && k % 6 === 0) {
            const trail = spread * 0.046;
            trails.moveTo(x, y);
            const direction = elapsed < change ? 1 : -1;
            trails.lineTo(x - direction * trail * (tx - wx), y - direction * trail * (ty - wy));
          }
        }
        const r = mix((w < 760 ? 0.82 : 0.98) * (1 - z * 0.31), pitch * 0.31, form);
        const alpha = (1 - solid) * mix((0.64 + 0.25 * light) * (1 - z * 0.64), 0.92, form);
        // Keep the mesh continuous while skipping fully clipped dots.
        if (x < -r || y < -r || x > w + r || y > h + r) continue;
        ctx.globalAlpha = alpha;
        ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
      if (wire) {
        ctx.globalAlpha = 0.27 * mesh;
        ctx.stroke();
      }
    }
    if (trails) {
      ctx.globalAlpha = 0.24 * spread * (1 - solid);
      ctx.stroke(trails);
    }
    for (let j = 0; mesh && j < rows; j += 5) {
      const row = strands[j]!;
      ctx.beginPath();
      for (let i = 0; i < columns; i++) ctx.lineTo(row.x[i]!, row.y[i]!);
      ctx.globalAlpha = 0.36 * mesh;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
}

export async function prepareTide(src: string) {
  const logo = new Image();
  logo.src = src;
  const usable = await Promise.all([logo.decode(), document.fonts.load(font, slogan)]).then(
    () => logo,
    () => undefined,
  );
  // The wave can still play when an image or the font is unavailable.
  return {
    cycle,
    logoHold,
    compose: (w: number, h: number, ratio: number) => compose(w, h, ratio, usable),
  };
}
