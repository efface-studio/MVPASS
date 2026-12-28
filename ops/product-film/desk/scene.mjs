import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { ease, kiosk, monitor, receipt } from "./displays.mjs";

const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }),
  w = +location.hash.slice(1) || 1600;

const scene = new T.Scene(),
  cam = new T.PerspectiveCamera(31, 16 / 9, 0.1, 70);
const environment = new T.PMREMGenerator(renderer);
scene.environment = environment.fromScene(new RoomEnvironment(), 0.035).texture;
const mat = (color, metalness = 0.6, roughness = 0.33, more = {}) =>
  new T.MeshStandardMaterial({ color, roughness, metalness, ...more });
// Satin surfaces keep the display legible as the camera passes the window.
const steel = mat(0x7f858a, 0.61, 0.65, { envMapIntensity: 0.64 }),
  rim = mat(0xa5aab3, 0.55, 0.61, { envMapIntensity: 0.50 }),
  black = mat(0x17181b, 0.25, 0.62),
  bezel = mat(0x080a0c, 0.45, 0.79, { envMapIntensity: 0.045 }),
  rubber = mat(0x161618, 0.01, 0.7);
const basic = (color, more = {}) => new T.MeshBasicMaterial({ color, ...more });
const make = (parent, geo, m, x, y, z) => {
  let a = new T.Mesh(geo, m);
  parent.add(a);
  a.position.set(x, y, z);
  return a;
};
const box = (parent, w, h, d, r, m, x, y, z) =>
  make(parent, new RoundedBoxGeometry(w, h, d, 5, r), m, x, y, z);
const group = (parent, x, y, z) => {
  let g = new T.Group();
  parent.add(g);
  g.position.set(x, y, z);
  return g;
};
const light = new T.DirectionalLight(0xfff1d9, 1.44);
light.position.set(5, 8, 6);
scene.add(light);
const texture = async (url) => {
  let m = await new T.TextureLoader().loadAsync(url);
  m.colorSpace = T.SRGBColorSpace;
  m.anisotropy = 8;
  return m;
};
const [room, ready, done, overview, record, face, logo] = await Promise.all(
  [
    "lobby.webp",
    "/product/ready.webp",
    "/product/hero-checked.webp",
    "/product/efface-0.webp",
    "/product/efface-1.webp",
    "member.webp",
    "/mvpass.svg",
  ].map(texture),
);
const font = await new FontFace("Pretendard", "url(/fonts/PretendardVariable.woff2)", {
  weight: "100 900",
}).load();
document.fonts.add(font);
const canvasTexture = (w, h, fn) => {
  let a = document.createElement("canvas");
  a.width = w;
  a.height = h;
  let c = a.getContext("2d");
  fn(c, w, h);
  let t = new T.CanvasTexture(a);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
};
const portrait = location.search.includes("portrait");
const classic = location.search.includes("classic");
const ratio = portrait ? 0.75 : classic ? 5 / 4 : 16 / 9,
  H = w / ratio;
renderer.setSize(w, H);
cam.aspect = ratio;
cam.updateProjectionMatrix();
let bg = canvasTexture(1942, 809, (c, w, h) => {
  c.filter = "blur(2px)";
  c.drawImage(room.image, -5, -3, w + 10, h + 6);
});
bg.wrapS = T.MirroredRepeatWrapping;
scene.background = bg;
// Seed the grain so reflections move with the lens and the wood stays still.
const wood = canvasTexture(2048, 1024, (c, w, h) => {
  let rand = 7327,
    R = () => (rand = (rand * 16807) % 2147483647) / 2147483647;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i += 3) {
      let u = j + 8 * Math.sin(i * 0.004 + j * 0.02) + 4 * Math.sin(i * 0.012 + j * 0.04),
        d = Math.sin(u * 0.45) * 3 + Math.sin(u * 0.08) * 3 + Math.sin(u * 2.6) * 2 + R() * 6;
      c.fillStyle = "rgb(" + (211 + d) + "," + (191 + d) + "," + (161 + d) + ")";
      c.fillRect(i, j, 3, 1);
    }
  for (let i = -2; i < 6; i++) {
    let x = i * 430;
    let g = c.createLinearGradient(x, 0, x + 280, 160);
    g.addColorStop(0, "#ffffff00");
    g.addColorStop(0.14, "#fff9e94d");
    g.addColorStop(0.82, "#fff9e945");
    g.addColorStop(1, "#ffffff00");
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(x, 0);
    c.lineTo(x + 300, 0);
    c.lineTo(x - 285, 1024);
    c.lineTo(x - 585, 1024);
    c.fill();
  }
});

const fill = new T.DirectionalLight(0xdcefff, 1.12);
fill.position.set(-5, 4, -6);
scene.add(fill);
scene.environmentIntensity = 0.92;
box(
  scene,
  31,
  0.17,
  6,
  0.042,
  mat(0xb8aba0, 0.08, 0.78, { envMapIntensity: 0.32, map: wood }),
  0,
  -0.085,
  -0.7,
);
box(scene, 31, 0.045, 5.94, 0.012, black, 0, -0.19, -0.7);
box(scene, 31, 3, 5.9, 0.024, mat(0x826a53, 0.02, 0.69), 0, -1.73, -0.7);
const slats = canvasTexture(2048, 512, (c, w, h) => {
  for (let i = 0; i < 128; i++) {
    const g = c.createLinearGradient(i * 16, 0, i * 16 + 16, 0);
    g.addColorStop(0, "#fff6e2");
    g.addColorStop(0.68, "#c8b293");
    g.addColorStop(0.84, "#a2876c");
    g.addColorStop(0.9, "#685040");
    g.addColorStop(1, "#695840");
    c.fillStyle = g;
    c.fillRect(i * 16, 0, 16, h);
  }
});
box(scene, 17, 3, 0.01, 0.003, mat(0x846d57, 0.04, 0.63, { map: slats }), 0, -1.73, 2.26);
const shadow = canvasTexture(256, 256, (c, w, h) => {
  let g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, "#000e");
  g.addColorStop(0.58, "#0006");
  g.addColorStop(1, "#0000");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
});
function shade(obj, w, d, x, z, t, y) {
  let a = make(
    obj,
    new T.PlaneGeometry(w, d),
    basic(0x000000, { map: shadow, transparent: true, opacity: t, depthWrite: false }),
    x,
    y,
    z,
  );
  a.rotation.x = -Math.PI / 2;
}
function screen(g, w, h, z, r, m) {
  let x = -w / 2,
    y = -h / 2,
    s = new T.Shape();
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  let geo = new T.ShapeGeometry(s),
    uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) - x) / w, (uv.getY(i) - y) / h);
  return make(g, geo, m, 0, 0, z);
}
const gleam = canvasTexture(512, 512, (c, w, h) => {
  let g = c.createLinearGradient(0, 0, w, h * 0.4);
  [
    "0",
    "#fff3",
    ".12",
    "#fff1",
    ".2",
    "#fff5",
    ".205",
    "#fff2",
    ".4",
    "#fff0",
    ".65",
    "#fff0",
    ".86",
    "#fff1",
    "1",
    "#fff2",
  ].forEach((s, i, a) => {
    if (i % 2) g.addColorStop(+a[i - 1], s);
  });
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
});
const reflections = [];
const etchedMark = canvasTexture(640, 181, (c, w, h) => {
  c.drawImage(logo.image, 0, 0, w, h);
  c.globalCompositeOperation = "source-in";
  c.fillStyle = "#c0c6ca";
  c.fillRect(0, 0, w, h);
});
// Both devices share the glass, chassis and stand. Place each live canvas behind the glass.
function device(x, z, isKiosk) {
  const g = group(scene, x, 0, z);
  g.rotation.y = isKiosk ? 0.215 : -0.065;
  const sw = isKiosk ? 1.34 : 3.05,
    sh = isKiosk ? 2.09 : 1.95,
    bw = sw + (isKiosk ? 0.205 : 0.17),
    bh = sh + (isKiosk ? 0.26 : 0.17),
    y = isKiosk ? 1.735 : 1.793;
  const a = group(g, 0, y, 0.14);
  a.rotation.x = isKiosk ? -0.16 : -0.08;
  const m = isKiosk ? steel : mat(0x787c80, 0.53, 0.66, { envMapIntensity: 0.6 });
  const fw = isKiosk ? 1.46 : 1.75;
  shade(g, fw * 2.3, 2.22, -0.26, 0.02, 0.26, 0.002);
  shade(g, fw * 1.57, 1.74, 0, 0, 0.67, 0.004);
  box(g, fw - 0.05, 0.05, 1.04, 0.018, rubber, 0, 0.029, 0);
  box(g, fw, 0.065, 1.09, 0.029, m, 0, 0.07, 0);
  shade(g, fw * 1.77, 1.54, 0.02, -0.03, 0.4, 0.009);
  // The back of the display shades the top of the post even on a matte finish.
  const post = m.clone();
  post.map = canvasTexture(4, 128, (c, w, h) => {
    const penumbra = c.createLinearGradient(0, h, 0, h * (isKiosk ? .36 : .44));
    penumbra.addColorStop(0, "#bababa");
    penumbra.addColorStop(.18, "#f4f4f4");
    penumbra.addColorStop(.55, "#dfdfdf");
    penumbra.addColorStop(1, "#717171");
    c.fillStyle = penumbra;
    c.fillRect(0, 0, w, h);
  });
  const neck = box(g, isKiosk ? 0.705 : 0.545, 1.67, 0.107, 0.04, post, 0, 0.9, -0.154);
  neck.rotation.x = -0.105;
  shade(g, 1.2, 0.62, 0, -0.12, 0.49, 0.105);
  box(g, 0.48, 0.58, 0.38, 0.068, m, 0, 1.635, -0.11);
  box(a, bw, bh, 0.124, 0.06, m, 0, 0, 0);
  box(a, bw - 0.016, bh - 0.016, 0.075, 0.037, rim, 0, 0, 0.04);
  screen(a, bw - 0.011, bh - 0.009, 0.079, 0.052, bezel);
  let display = screen(a, sw, sh, 0.082, 0.037, basic(0xfdfdfd, { map: isKiosk ? ready : overview }));
  const reflection = gleam.clone();
  reflection.wrapS = T.MirroredRepeatWrapping;
  reflections.push(reflection);
  screen(
    a,
    bw - 0.011,
    bh - 0.009,
    0.083,
    0.066,
    basic(0xffffff, { map: reflection, transparent: true, opacity: 0.026 }),
  );
  for (let [r, color, dx, dy, z] of [
    [0.033, 0x37373a, 0, 0, 0.082],
    [0.026, 0x080b0f, 0, 0, 0.083],
    [0.016, 0x151e32, 0, 0, 0.084],
    [0.006, 0x607599, -0.006, 0.005, 0.085],
  ])
    make(a, new T.CircleGeometry(r, 40), basic(color), dx, sh / 2 + (isKiosk ? 0.065 : 0.043) + dy, z);
  let back = make(
    a,
    new T.PlaneGeometry(0.43, 0.122),
    basic(0xd1d5dc, { map: logo, transparent: true }),
    0,
    0.44,
    -0.065,
  );
  back.rotation.y = Math.PI;
  for (let t of [-1, 1])
    for (let u of [-1, 1]) {
      let screw = make(
        a,
        new T.CircleGeometry(0.012, 18),
        black,
        t * (bw / 2 - 0.12),
        u * (bh / 2 - 0.1),
        -0.065,
      );
      screw.rotation.y = Math.PI;
    }
  for (let i = 0; i < 25; i++) box(a, 0.016, 0.044, 0.01, 0.005, black, (i - 12) * 0.034, -bh * 0.41, -0.062);
  box(a, 0.014, 0.185, 0.038, 0.005, black, bw / 2, 0.45, 0);

  box(g, fw - 0.014, 0.012, 1.07, 0.005, rim, 0, 0.045, 0);
  box(g, fw - 0.004, 0.011, 1.074, 0.004, rim, 0, 0.089, 0);
  box(a, bw + 0.006, bh + 0.006, 0.022, 0.01, black, 0, 0, -0.008);
  for (let side of [-1, 1]) box(a, 0.006, bh - 0.08, 0.025, 0.002, rim, side * (bw / 2), 0, 0.018);
  for (let i = 0; i < 6; i++)
    make(a, new T.CircleGeometry(0.0036, 12), black, 0.103 + i * 0.014, sh / 2 + 0.055, 0.083);
  make(
    a,
    new T.CircleGeometry(0.008, 28),
    basic(0x8cfad5),
    -0.075,
    sh / 2 + (isKiosk ? 0.065 : 0.043),
    0.083,
  );
  make(
    a,
    new T.PlaneGeometry(0.21, 0.059),
    basic(0xffffff, { map: etchedMark, transparent: true, opacity: 0.55 }),
    0,
    -sh / 2 - (isKiosk ? 0.065 : 0.043),
    0.083,
  );
  shade(g, fw * 2.85, 1.65, -0.83, -0.77, 0.24, 0.006);
  // A second, wider penumbra from the side window.
  shade(g, fw * 3.1, 2.3, -1.1, 0.33, 0.17, 0.007);
  if (!isKiosk) {
    const keys = group(g, 0, 0, 1.17);
    shade(keys, 2.78, 1.2, 0, 0, 0.66, 0.003);
    box(keys, 1.93, 0.058, 0.659, 0.029, m, 0, 0.037, 0);
    for (let j = 0; j < 5; j++)
      for (let i = 0; i < 14; i++) {
        if (j === 4 && i > 3 && i < 9) continue;
        let space = j === 4 && i === 3;
        box(
          keys,
          space ? 0.79 : 0.119,
          0.031,
          0.106,
          0.009,
          rubber,
          (i - 6.5 + (space ? 2.5 : 0)) * 0.134,
          0.078,
          (j - 2) * 0.124,
        );
      }
    const legend = canvasTexture(1200, 445, (c, w, h) => {
      c.textAlign = "center";
      c.fillStyle = "#dedee1";
      c.font = "18px Arial";
      ["~1234567890-=⌫", "⇥QWERTYUIOP[]|", "⇪ASDFGHJKL;’↵ ", "⇧ZXCVBNM,./ ⇧ ", "⌃⌥⌘      ⌘⌥◁△▷"].forEach(
        (row, j) => [...row].forEach((ch, i) => c.fillText(ch, 36 + i * 86.5, 64 + j * 80)),
      );
    });
    const caps = make(
      keys,
      new T.PlaneGeometry(1.86, 0.69),
      basic(0xffffff, { map: legend, transparent: true }),
      0,
      0.095,
      0,
    );
    caps.rotation.x = -Math.PI / 2;
    shade(keys, 0.66, 0.8, 1.35, 0, 0.68, 0.005);
    const mouse = group(keys, 1.35, 0.022, 0);
    mouse.rotation.y = -0.1;
    make(mouse, new T.SphereGeometry(0.16, 40, 25), rubber, 0, 0, 0).scale.set(0.98, 0.45, 1.53);
    make(
      mouse,
      new T.SphereGeometry(0.16, 40, 25, 0, 2 * Math.PI, 0, 1.53),
      mat(0xaeaeab, 0.34, 0.32),
      0,
      0.015,
      0,
    ).scale.set(1, 0.59, 1.55);
  }
  return display;
}
const terminal = device(-2.64, 0.53, true),
  desktop = device(1.87, -0.36, false);
const textures = {
  ready: ready.image,
  done: done.image,
  face: face.image,
  overview: overview.image,
  record: record.image,
};
function display(mesh, width, height, scale, paint) {
  const panel = canvasTexture(width * scale, height * scale, () => {});
  mesh.material.map = panel;
  return (t) => {
    const c = panel.image.getContext("2d");
    c.save();
    c.scale(scale, scale);
    paint(c, t, textures);
    c.restore();
    panel.needsUpdate = true;
  };
}
const front = display(terminal, 405, 630, 4, kiosk);
const back = display(desktop, 1040, 664, 2, monitor);

// One check-in leaves the terminal, crosses the desk and docks at the exact new row.
scene.updateMatrixWorld(true);
const local = (m, x, y) => m.localToWorld(new T.Vector3(x, y, 0.018));
// Draw the trail below the receipt to keep the transmission visible even in portrait.
const path = new T.CatmullRomCurve3([
  local(terminal, 0.13, 0.01),
  new T.Vector3(-2.01, 1.54, 1.09),
  new T.Vector3(-1.51, 1.32, 1.2),
  new T.Vector3(-0.79, 1.52, 1.28),
  new T.Vector3(-0.12, 1.77, 0.91),
  new T.Vector3(0.42, 1.65, 0.42),
  local(desktop, -0.3, -0.262),
]);
const transfer = group(scene, 0, 0, 0);
// The floating record has only one edge. No offset rear plate or texture
// stroke, which would separate from the front corners as the camera turns.
screen(
  transfer,
  1.85,
  0.555,
  0.028,
  0.094,
  basic(0xffffff, {
    map: canvasTexture(1120, 336, (c) => {
      c.scale(2, 2);
      receipt(c);
    }),
  }),
);
const threads = [];
for (let j = 0; j < 3; j++) {
  const spline = new T.CatmullRomCurve3(
    path.points.map((p, i) =>
      p
        .clone()
        .add(new T.Vector3(0, (j - 1) * Math.sin(i * 1.25) * 0.126, (j - 1) * Math.sin(i * 0.54) * 0.17)),
    ),
  );
  const tube = new T.TubeGeometry(spline, 192, j === 1 ? 0.028 : 0.013, 8, false);
  const line = make(
    scene,
    tube,
    basic([0x42ebdf, 0x1854ff, 0xffffff][j], { transparent: true, depthWrite: false }),
    0,
    0,
    0,
  );
  threads.push(line);
}
const glow = canvasTexture(256, 256, (c) => {
  const g = c.createRadialGradient(128, 128, 1, 128, 128, 128);
  g.addColorStop(0, "white");
  g.addColorStop(0.11, "#a6fcffed");
  g.addColorStop(0.32, "#478aff7a");
  g.addColorStop(1, "#105aff00");
  c.fillStyle = g;
  c.fillRect(0, 0, 256, 256);
});
const pool = make(
  scene,
  new T.PlaneGeometry(3.5, 1.36),
  basic(0x77aaff, { map: glow, transparent: true, depthWrite: false, blending: T.AdditiveBlending }),
  0,
  0.014,
  0,
);
pool.rotation.x = -Math.PI / 2;
const dots = threads.map(() => {
  const a = new T.Sprite(
    new T.SpriteMaterial({ map: glow, transparent: true, depthWrite: false, blending: T.AdditiveBlending }),
  );
  scene.add(a);
  return a;
});
function deliver(t) {
  const progress = 0.44 * ease(5.42, 7.23, t) + 0.56 * ease(6.85, 9.4, t);
  const emerge = ease(5.37, 6.34, t);
  const arrive = ease(7.94, 9.3, t);
  const size = emerge * (1 - arrive) * (portrait ? 1.35 : 0.98);
  transfer.visible = size > 0;
  transfer.position.copy(path.getPointAt(progress));
  transfer.position.y += size * 0.79;
  transfer.position.z += size * 0.08;
  transfer.scale.setScalar(size);
  pool.position.set(transfer.position.x, 0.014, transfer.position.z);
  pool.material.opacity = size * 0.32;
  transfer.rotation.set(
    -0.18 + 0.08 * Math.sin(progress * 4),
    0.72 * (1 - emerge) - 0.6 * arrive + 0.12 * Math.cos(progress * 4),
    0.078 * Math.sin(progress * Math.PI * 2),
  );
  for (const [i, line] of threads.entries()) {
    const start = ease(6.83 + i * 0.13, 9.52, t);
    const end = ease(5.55 + i * 0.11, 8.94, t);
    const alpha = ease(5.24, 5.74, t) - ease(8.95, 9.34, t);
    line.visible = alpha > 0;
    line.material.opacity = alpha * (i === 1 ? 0.93 : 0.8);
    const first = Math.floor(start * 192),
      last = Math.floor(end * 192);
    line.geometry.setDrawRange(first * 48, Math.max(0, last - first) * 48);
    const dot = dots[i];
    dot.visible = alpha > 0;
    dot.material.opacity = alpha;
    dot.position.copy(line.geometry.parameters.path.getPointAt(end));
    dot.scale.setScalar(i === 1 ? 0.54 : 0.23);
  }
}

// Target, distance, horizontal orbit, lift, lens shift. Constrain the vertical
// composition separately for the 3:4 cut so the important field stays readable.
// prettier-ignore
const positions = [
  // time    focus x    y     z     distance  yaw    lift   shift     mobile distance, x, y
  [ 0,     -2.64,  1.49,  .66,  7.22,  .55, .176, .14,   6.86, -2.64,1.49],
  [ 1.28,  -2.72,  1.84,  .71,  5.28,  .31, .135, .145,  5.46, -2.67,1.73],
  [ 2.6,   -2.63,  1.78,  .72,  5.02,  .17, .146, .145,  4.96, -2.62,1.77],
  [ 4.21,  -2.60,  1.68,  .72,  5.13,  .028,.13, .145,   5.16, -2.60,1.69],
  [ 5,     -2.53,  1.61,  .72,  5.43, -.036,.105,.135,   5.76, -2.59,1.68],
  [ 6.46,  -.23,   1.54,  .25,  9.38, -.16, .245,0,    18.5, -.075,1.57],
  [ 7.29,  -.14,   1.53,  .25,  8.76, -.066,.294,0,    18.2,-.07,1.59],
  [ 8.55,  .96,   1.65,  .04,  7.17, .036, .177,.075,  10.18, 1.0,1.72],
  [ 9.55,  1.51,   1.83, -.13,  5.88, .13,  .112,.12,  5.63, 1.29,1.93],
  [ 10.43, 1.55,   1.8, -.138, 5.71, .087, .095,.12,   5.69,1.37,1.86],
  [ 11.61, 1.79,   1.80, -.14,  5.91,-.008, .08, .129,  6.47,1.77,1.82],
  [ 12.26, 1.83,   1.83, -.14,  5.19,-.09,  .075,.125,  7.96,1.82,1.81],
  [ 13.54, 1.31,   2.04, -.14,  2.16,-.26,  .10, .05,   3.96,1.14,2.02],
  [ 14.46, 1.33,   2.04, -.14,  2.13,-.236, .101,.052,  3.83,1.14,2.05],
  [ 15.53, 2.26,   2.04, -.14,  2.90, .027, .047,0,    5.64,2.41,2.04],
  [ 16.35, 2.13,   1.98, -.14,  3.23, .017,  .09, 0,    6.24,2.28,1.94],
  [ 17.56, 2.15,   1.98, -.14,  2.77,-.12,  .092,0,    5.23,2.42,1.98],
  [ 18.62, 2.16,   1.83, -.14,  2.71,-.178, .086,0,    5.15,2.44,1.81],
  [ 18.87, 2.16,   1.82, -.14,  2.78,-.19,  .09, 0,    5.20,2.44,1.81],
  [ 20,    1.85,   1.54, -.14,  6.95,-.28,  .174,.135,  9.28,1.87,1.53]
];
// Monotone tangents avoid overshooting a screen between camera keyframes.
function slope(i, k) {
  if (i === 0 || i === positions.length - 1) return 0;
  const [a, b, c] = positions.slice(i - 1, i + 2);
  const left = (b[k] - a[k]) / (b[0] - a[0]),
    right = (c[k] - b[k]) / (c[0] - b[0]);
  return left * right <= 0 ? 0 : (2 * left * right) / (left + right);
}
function track(t) {
  const i = Math.max(0, positions.findIndex(([time]) => time >= t) - 1);
  const a = positions[i],
    b = positions[i + 1];
  const dt = b[0] - a[0],
    f = (t - a[0]) / dt,
    u = ease(a[0], b[0], t);
  return a.map(
    (v, k) => v + (b[k] - v) * u + dt * f * (1 - f) * ((1 - f) * slope(i, k) - f * slope(i + 1, k)),
  );
}
function frame(t) {
  const [, x, y, z, dist, yaw, lift, shift, mobile, mx, my] = track(t);
  const target = new T.Vector3(portrait ? mx : x, portrait ? my : y, z);
  // Reserve the outer part of the shot for landscape viewport cropping.
  // Pull back during the transfer, then bring the search fields back in.
  const handoff = ease(4.8, 6.36, t) - ease(7.8, 9.38, t);
  const closeup = ease(11.8, 13.1, t) - ease(19, 20, t);
  const wideZoom = 0.91 - handoff * 0.066 + 0.035 * closeup;
  cam.zoom = portrait ? 1 : wideZoom * (ratio / (16 / 9));
  cam.position.setFromSphericalCoords(portrait ? mobile : dist, Math.PI / 2 - lift, yaw).add(target);
  cam.lookAt(target);
  cam.setViewOffset(w, H, portrait ? 0 : -w * shift, -H * (0.025 + 0.058 * (1 - ease(2.6, 4.1, dist))), w, H);
  const travel = ease(4.66, 10.74, t);
  const framing = 0.82 + 0.14 * ease(4, 9, dist);
  bg.repeat.set((portrait ? 0.289 : classic ? 0.48 : 0.674) * framing, 0.99 * framing);
  bg.offset.set((portrait ? 0.31 : classic ? 0.108 : 0.01) + 0.269 * travel + 0.08 * yaw, (1 - bg.repeat.y) * 0.62);
  reflections.forEach((m, i) => m.offset.set(0.27 * yaw + (i ? 0.2 : 0), 0.05 * lift));
}
window.draw = (t) => {
  frame(t);
  front(t);
  back(t);
  deliver(t);
  renderer.render(scene, cam);
  return renderer.domElement.toDataURL("image/jpeg", 0.985).split(",")[1];
};
