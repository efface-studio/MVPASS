// All coordinates are in logical screen pixels, independent of export resolution.
export function ease(a, b, t) {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}
const ink = "#121c2b",
  blue = "#154dea",
  green = "#007b52";
export function label(c, str, x, y, size, weight = 600, color = ink, align = "left") {
  c.font = weight + " " + size + "px Pretendard";
  c.fillStyle = color;
  c.textAlign = align;
  c.fillText(str, x, y);
}
export function rect(c, x, y, w, h, r, fill, stroke, line = 1) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = line;
    c.stroke();
  }
}
function disk(c, x, y, r, fill) {
  c.fillStyle = fill;
  c.beginPath();
  c.arc(x, y, r, 0, 2 * Math.PI);
  c.fill();
}
export function tick(c, x, y, size, p) {
  c.save();
  c.translate(x, y);
  c.scale(size, size);
  disk(c, 0, 0, 1, green);
  c.lineWidth = 0.16;
  c.lineCap = "round";
  c.lineJoin = "round";
  c.strokeStyle = "white";
  c.setLineDash([1.65 * p, 2]);
  c.beginPath();
  c.moveTo(-0.46, 0);
  c.lineTo(-0.09, 0.37);
  c.lineTo(0.5, -0.39);
  c.stroke();
  c.restore();
}
export function receipt(c) {
  // Bleed the ink to the edges. A single mesh defines the rounded silhouette.
  const color = c.createLinearGradient(0, 0, 560, 168);
  color.addColorStop(0, "#1a3045");
  color.addColorStop(1, "#0f1c2d");
  c.fillStyle = color;
  c.fillRect(0, 0, 560, 168);
  tick(c, 64, 84, 32, 1);
  label(c, "홍길동", 119, 77, 40, 690, "white");
  label(c, "출석 완료", 239, 75, 26, 620, "#77efc9");
  label(c, "본점 · 1층 로비", 120, 120, 28, 490, "#cbd8e6");
  label(c, "13:10:41", 522, 97, 37, 570, "#ffffff", "right");
}

// Keep the captured kiosk header stationary through the tap, scan and confirmation.
export function kiosk(c, t, { ready, done, face }) {
  const scan = ease(1.22, 1.6, t);
  const verified = ease(3.16, 3.49, t);
  const reset = ease(9.4, 10.05, t);
  c.fillStyle = "white";
  c.fillRect(0, 0, 405, 630);
  c.drawImage(ready, 0, 0, 405, 630);
  c.fillStyle = "white";
  c.fillRect(24, 57, 200, 24);
  label(c, "이페이스", 28, 75, 12, 540, "#465569");
  if (t < 1.62) {
    const down = ease(0.76, 0.99, t) - ease(0.99, 1.29, t);
    const ripple = ease(0.83, 1.43, t);
    c.fillStyle = "white";
    c.fillRect(25, 139, 117, 139);
    c.save();
    c.translate(84, 207);
    c.scale(1 - 0.07 * down, 1 - 0.07 * down);
    c.drawImage(
      ready,
      (26 * ready.width) / 405,
      (140 * ready.height) / 630,
      (116 * ready.width) / 405,
      (136 * ready.height) / 630,
      -58,
      -67,
      116,
      136,
    );
    rect(
      c,
      -56,
      -65,
      112,
      131,
      15,
      "rgba(24,84,237," + down * 0.15 + ")",
      "rgba(24,84,237," + down + ")",
      1.8,
    );
    c.translate(0, -10);
    c.globalAlpha = ease(0.69, 0.91, t) * (1 - ripple);
    disk(c, 0, 0, 15 + 18 * ripple, "#ffffff85");
    rect(c, -18 - 26 * ripple, -18 - 26 * ripple, 36 + 52 * ripple, 36 + 52 * ripple, 50, null, blue, 3);
    c.restore();
  }
  if (!scan || reset === 1) return;
  c.save();
  c.globalAlpha = scan * (1 - reset);
  c.fillStyle = "white";
  c.fillRect(0, 48, 405, 582);
  if (verified < 1) {
    c.save();
    c.globalAlpha *= 1 - verified;
    c.translate(0, 15 * (1 - scan) - 18 * verified);
    label(c, "얼굴 인증", 27, 98, 23, 720);
    const lock = ease(1.64, 2.53, t);
    const ok = t >= 2.65;
    c.save();
    rect(c, 26, 126, 353, 353, 17);
    c.clip();
    c.drawImage(face, 26, 126, 353, 353);
    const focus = 1 - lock;
    const x = 108 - focus * 32,
      y = 185 - focus * 25,
      w = 191 + focus * 64,
      h = 219 + focus * 50;
    rect(c, x, y, w, h, 23, null, ok ? "#43ffb4" : "#f8fbff", 3.2);
    c.restore();
    label(c, ok ? "얼굴 확인 완료" : "카메라를 바라봐 주세요", 202, 533, 20, 690, ok ? green : ink, "center");
    c.restore();
  }
  if (verified > 0) {
    c.save();
    c.globalAlpha *= verified;
    const pop = ease(3.24, 3.63, t);
    const button = ease(3.54, 3.92, t);
    const draw = (from, to, dy) =>
      c.drawImage(
        done,
        0,
        (done.height * from) / 630,
        done.width,
        (done.height * (to - from)) / 630,
        0,
        from + dy,
        405,
        to - from,
      );
    tick(c, 202.5, 263, 22 * pop, ease(3.43, 3.84, t));
    draw(294, 396, 15 * (1 - pop));
    c.globalAlpha *= button;
    draw(553, 630, 12 * (1 - button));
    c.restore();
  }
  c.restore();
}

const pointer = new Path2D("M0 0L2.7 26.4L9.4 19.6L15.8 31L21.8 27.6L15.4 16.5L25.8 15.8Z");
// X and Y refer to the actual targets on the admin screen, not to the camera.
const moves = [
  [10.3, 349, 462],
  [11.52, 676, 328],
  [12, 676, 328],
  [13.22, 229, 165],
  [14.47, 231, 165],
  [15.36, 971, 164],
  [15.7, 971, 164],
  [16.3, 907, 245],
  [17.31, 809, 106],
  [18.06, 809, 106],
  [18.82, 869, 199],
];
function cursor(c, t) {
  if (t < 10.3 || t > 18.82) return;
  const next = moves.findIndex(([time]) => time >= t);
  const [start, x, y] = moves[Math.max(next - 1, 0)];
  const [end, toX, toY] = moves[next];
  const u = end === start ? 1 : ease(start, end, t);
  c.save();
  c.globalAlpha = ease(10.3, 10.63, t) * (1 - ease(18.41, 18.8, t));
  c.translate(x + (toX - x) * u, y + (toY - y) * u + Math.sin(Math.PI * u) * (toX - x) * 0.058);
  for (const at of [11.66, 13.36, 15.47, 17.48]) {
    if (t < at - 0.15 || t > at + 0.39) continue;
    const tap = ease(at - 0.11, at, t) - ease(at, at + 0.18, t);
    const ripple = ease(at, at + 0.39, t);
    disk(c, 0, 0, 13 + 21 * ripple, "rgba(21,77,234," + 0.17 * (1 - ripple) + ")");
    c.scale(1 - 0.19 * tap, 1 - 0.19 * tap);
  }
  c.shadowColor = "#07142860";
  c.shadowBlur = 6;
  c.shadowOffsetY = 3;
  c.lineWidth = 3.5;
  c.strokeStyle = "white";
  c.lineJoin = "round";
  c.stroke(pointer);
  c.shadowColor = "transparent";
  c.fillStyle = ink;
  c.fill(pointer);
  c.restore();
}

function dashboard(c, t, img) {
  c.drawImage(img, 0, 0, 1040, 664);
  const add = ease(9.24, 9.94, t);
  if (add < 1) {
    c.save();
    c.fillStyle = "#f4f8fb";
    c.fillRect(129, 195, 51, 41);
    c.beginPath();
    c.rect(129, 195, 51, 41);
    c.clip();
    label(c, "85", 134, 228 - 45 * add, 31, 730, blue);
    label(c, "86", 134, 273 - 45 * add, 31, 730, blue);
    c.restore();
    const shift = 51 * (1 - add);
    c.fillStyle = "#fff";
    c.fillRect(111, 397, 609, 267);
    c.drawImage(
      img,
      (111 * img.width) / 1040,
      ((397 + shift) * img.height) / 664,
      (609 * img.width) / 1040,
      ((267 - shift) * img.height) / 664,
      111,
      397,
      609,
      267 - shift,
    );
  }
  const accent = ease(9.24, 9.83, t) - ease(10.35, 11.25, t);
  rect(c, 111, 397, 609, 51, 0, "rgba(23,86,245," + 0.09 * accent + ")");
  rect(c, 110, 397, 4, 51 * accent, 2, blue);
  const hover = ease(11.27, 11.5, t) - ease(11.68, 11.9, t);
  rect(c, 643, 313, 67, 33, 9, "rgba(21,77,234," + hover * 0.12 + ")");
}
function results(c, t, img) {
  c.drawImage(img, 0, 0, 1040, 664);
  const focus = ease(13.21, 13.43, t) - ease(15.33, 15.52, t);
  rect(c, 110, 150, 222, 33, 7, "white", focus ? blue : "#dce3ee", 1 + focus);
  c.drawImage(
    img,
    (117 * img.width) / 1040,
    (152 * img.height) / 664,
    (29 * img.width) / 1040,
    (29 * img.height) / 664,
    117,
    152,
    29,
    29,
  );
  const input = t < 13.76 ? "" : t < 14.03 ? "홍" : t < 14.3 ? "홍길" : "홍길동";
  if (!input && !focus) label(c, "이름, 소속, 서비스 검색", 150, 171, 12, 470, "#637286");
  if (input) label(c, input, 150, 171, 13, 630);
  if (focus) rect(c, 151 + c.measureText(input).width, 159, 1.4, 15, 0, blue);
  const filter = ease(15.54, 15.98, t);
  rect(c, 947, 150, 51, 33, 6, "rgba(0,21,127," + (ease(15.19, 15.46, t) - filter) * 0.32 + ")");
  if (filter > 0) {
    c.save();
    c.globalAlpha = filter;
    c.fillStyle = "white";
    c.fillRect(97, 291, 918, 373);
    rect(c, 110, 291, 888, 1, 0, "#dce3ec");
    label(c, "총 1건", 112, 326, 13, 590, "#536176");
    rect(c, 110, 241, 4, 50, 2, blue);
    c.restore();
  }
  const hover = ease(17.05, 17.37, t) - ease(17.52, 17.73, t);
  rect(c, 740, 90, 127, 34, 8, "rgba(21,77,234," + hover * 0.09 + ")", "rgba(21,77,234," + hover + ")", 1.6);
  if (t >= 17.5) download(c, t);
}
function download(c, t) {
  const show = ease(17.52, 17.86, t);
  const saved = ease(17.91, 18.59, t);
  c.save();
  c.translate(0, (1 - show) * 14);
  c.globalAlpha = show;
  c.shadowColor = "#12264429";
  c.shadowBlur = 34;
  c.shadowOffsetY = 11;
  rect(c, 520, 359, 465, 110, 16, "#fff");
  c.shadowColor = "transparent";
  rect(c, 520, 359, 465, 110, 16, null, "#d4ddeb");
  rect(c, 547, 388, 48, 51, 8, "#008457");
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) rect(c, 556 + i * 11, 401 + j * 9, 8, 6, 1, "white");
  label(c, "MovePass-출석이용기록.xlsx", 614, 407, 21, 710);
  if (saved === 1) label(c, "다운로드 완료", 614, 438, 16, 580, green);
  else {
    rect(c, 614, 426, 281, 5, 3, "#e4edf2");
    rect(c, 614, 426, 281 * saved, 5, 3, green);
  }
  if (t > 18.52) tick(c, 936, 414, 19 * ease(18.52, 18.79, t), ease(18.67, 18.92, t));
  c.restore();
}
export function monitor(c, t, { overview, record }) {
  const list = ease(11.74, 12.13, t);
  if (list < 1) dashboard(c, t, overview);
  if (list > 0) {
    c.save();
    c.globalAlpha = list;
    c.translate(0, 18 * (1 - list));
    results(c, t, record);
    c.restore();
  }
  cursor(c, t);
}
