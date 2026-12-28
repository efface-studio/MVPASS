// Offline shot, 30 fps. World units throughout the close-up are decimetres.
import * as T from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const width = Number(location.hash.slice(1));
const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(width, width);
const scene = new T.Scene();
const lensCamera = new T.PerspectiveCamera(32, 1, 0.001, 75);
const environment = new T.PMREMGenerator(renderer);
scene.environment = environment.fromScene(new RoomEnvironment(), 0.035).texture;
scene.environmentIntensity = 0.73;

const flat = (color, properties = {}) => new T.MeshBasicMaterial({ color, ...properties });
const metal = (color, roughness = 0.32, metalness = 0.82) =>
  new T.MeshStandardMaterial({ color, roughness, metalness });
const smooth = (start, end, t) => T.MathUtils.smoothstep(t, start, end);
function place(parent, object, x, y, z) {
  parent.add(object);
  object.position.set(x, y, z);
  return object;
}
function add(parent, shape, material, ...xyz) {
  return place(parent, new T.Mesh(shape, material), ...xyz);
}
async function texture(src) {
  const map = await new T.TextureLoader().loadAsync(src);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}
const [arrival, hand, lobby, terminal, face, logo, font] = await Promise.all([
  texture("arrival.webp"),
  texture("hand.webp"),
  texture("lobby.webp"),
  texture("terminal.webp"),
  texture("opening.png"),
  texture("/mvpass.svg"),
  new FontFace("Pretendard", "url(/fonts/PretendardVariable.woff2)", { weight: "100 900" }).load(),
]);
document.fonts.add(font);

// Opening shot across the desk. Keep the plate intact while the camera tracks in.
const wide = new T.Scene();
add(wide, new T.PlaneGeometry(2, 2), flat(0xffffff, { map: arrival }), 0, 0, 0);
const establishing = new T.PerspectiveCamera(32, 1, 0.05, 10);
place(scene, new T.DirectionalLight(0xfff6e9, 2.1), -3.7, 5.1, 2.9);
place(scene, new T.DirectionalLight(0xd2e7ff, 2.5), 2.7, 3, -1);
place(scene, new T.DirectionalLight(0xfff9ef, 1.6), 4, 3, 6);
// Set focus on the glass. A fixed, distant lobby lies behind the moving camera.
const background = add(
  scene,
  new T.PlaneGeometry(10.2, 10.2),
  flat(0xffffff, { map: lobby }),
  -0.04,
  -0.6,
  -4.8,
);
background.material.onBeforeCompile = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    "diffuseColor *= texture2D(map, vMapUv, 0.48);",
  );
};
const shell = (w, h, depth, round, m, z) =>
  add(scene, new RoundedBoxGeometry(w, h, depth, 9, round), m, 0, 0, z);
shell(2.44, 3.78, 0.208, 0.094, metal(0xcccaca), -0.132);
shell(2.425, 3.761, 0.092, 0.045, metal(0x9c9fa2, 0.59, 0.53), -0.065);
// A diffuse section of the photographed bezel, away from the indicator.
const graphite = terminal.clone();
graphite.repeat.set(0.17, 0.019);
graphite.offset.set(0.213, 0.914);
graphite.needsUpdate = true;
shell(2.41, 3.75, 0.073, 0.036, flat(0xeeeeee, { map: graphite }), -0.039);

const canvas = document.createElement("canvas");
canvas.width = 1320;
canvas.height = 2040;
const ctx = canvas.getContext("2d");
const display = new T.CanvasTexture(canvas);
display.colorSpace = T.SRGBColorSpace;
display.anisotropy = 8;
const glass = new T.PlaneGeometry(2.2, 3.4);
add(scene, glass, flat(0xffffff, { map: display, transparent: true }), 0, 0, 0);
function label(text, x, y, size, weight, color) {
  ctx.fillStyle = color;
  ctx.font = weight + " " + size + "px Pretendard";
  ctx.letterSpacing = -size * 0.033 + "px";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}
function rect(x, y, w, h, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}
const click = 1.88;
const blue = "#1d54e7",
  ink = "#141c2b";
function screen(t) {
  const press = smooth(click - 0.06, click + 0.02, t) - smooth(click + 0.105, click + 0.3, t);
  const wave = smooth(click, click + 0.49, t);
  ctx.clearRect(0, 0, 1320, 2040);
  rect(0, 0, 1320, 2040, 44, "#fbfcff");
  ctx.drawImage(logo.image, 77, 80, 272, 77);
  rect(1084, 108, 19, 19, 10, "#159262");
  label("온라인", 1175, 119, 39, 570, "#4b586b");
  ctx.save();
  ctx.translate(660, 528);
  ctx.lineWidth = 20;
  ctx.strokeStyle = blue;
  ctx.lineCap = "round";
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(-116, -60);
    ctx.arcTo(-116, -116, -60, -116, 35);
    ctx.lineTo(-60, -116);
    ctx.stroke();
    ctx.rotate(Math.PI / 2);
  }
  for (const x of [-42, 42]) rect(x - 10, -47, 20, 36, 10, blue);
  ctx.beginPath();
  ctx.arc(0, 8, 54, 0.67, Math.PI - 0.67);
  ctx.stroke();
  ctx.restore();
  label("얼굴 등록", 660, 817, 109, 750, ink);
  label("카메라를 바라봐 주세요", 660, 959, 56, 500, "#4f6071");
  rect(
    139 + press * 8,
    1126 + press * 3,
    1042 - press * 16,
    187 - press * 6,
    36,
    press > 0.45 ? "#113caa" : blue,
  );
  label(t < click + 0.23 ? "카메라 시작" : "준비 중", 660, 1221, 62, 680, "white");
  if (wave > 0 && wave < 1) {
    ctx.strokeStyle = "rgba(255,255,255," + (1 - wave) * 0.82 + ")";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(906, 1218, 46 + wave * 160, 0, 2 * Math.PI);
    ctx.stroke();
  }
  // Broad softbox and a narrow window reflected in the cover glass.
  const edge = 330 - 220 * smooth(1, 3.5, t);
  const reflection = ctx.createLinearGradient(edge - 280, 0, edge + 160, 130);
  reflection.addColorStop(0, "#b0c6d822");
  reflection.addColorStop(0.23, "#e3f5ff34");
  reflection.addColorStop(0.25, "#ffffff2f");
  reflection.addColorStop(0.26, "#b4c2c508");
  reflection.addColorStop(0.3, "#aecbdc0c");
  reflection.addColorStop(0.315, "#ffffff35");
  reflection.addColorStop(0.98, "#feffea20");
  reflection.addColorStop(1, "#feffea00");
  ctx.globalCompositeOperation = "source-atop";
  ctx.globalAlpha = 0.24;
  ctx.fillStyle = reflection;
  ctx.fillRect(0, 0, 1320, 2040);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  display.needsUpdate = true;
}

// A rounded fingertip rests on the cover glass. Depth rises towards the knuckles
// and the sleeve so the wrist can pivot forward without piercing the display.
const handGeometry = new T.PlaneGeometry(1, 1, 144, 144);
const points = handGeometry.attributes.position;
for (let i = 0; i < points.count; i++) {
  const x = points.getX(i) + 0.5,
    y = 0.5 - points.getY(i);
  const across = (x - y + 0.012) * 0.707;
  const down = (x + y - 0.26) * 0.707;
  const fingertip = Math.sqrt(Math.max(0, 0.043 ** 2 - across ** 2));
  const depth = 0.032 + fingertip + 0.14 * smooth(0.075, 0.55, down) + 0.17 * smooth(0.55, 1.05, down);
  points.setXYZ(i, (x - 0.151) * 2.68, (0.164 - y) * 2.68, depth * 2.68);
}
points.needsUpdate = true;
handGeometry.computeVertexNormals();
const finger = add(scene, handGeometry, flat(0xffffff, { map: hand, transparent: true }), 0, 0, 0);
finger.renderOrder = 4;
const shade = add(
  scene,
  new T.PlaneGeometry(2.68, 2.68),
  flat(0x10223e, {
    map: hand,
    transparent: true,
    depthWrite: false,
  }),
  0,
  0,
  0.001,
);
shade.material.onBeforeCompile = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    "diffuseColor.a *= texture2D(map,vMapUv,3.0).a * (1.-smoothstep(.14,.6,1.-vMapUv.y));",
  );
};
shade.renderOrder = 2;
const tipX = (906 - 660) / 600,
  tipY = (1020 - 1218) / 600;
function reach(t) {
  const approach = 1 - smooth(0.94, click, t);
  const recoil = smooth(click + 0.16, click + 0.88, t);
  const force = smooth(click - 0.08, click + 0.04, t) - smooth(click + 0.11, click + 0.28, t);
  const d = approach + 0.98 * recoil;
  const x = tipX + 0.73 * approach + 0.92 * recoil - 0.009 * force;
  const y = tipY - 0.48 * approach - 0.72 * recoil + 0.092 * Math.sin(d * Math.PI);
  finger.position.set(x, y, 0.53 * d + 0.012 - 0.01 * force);
  finger.rotation.set(0.05 - 0.08 * recoil, 0.035 - 0.09 * approach, -0.06 * d + 0.035 * force);
  shade.position.set(x + 0.349 * 2.68 + 0.035, y - 0.336 * 2.68 - 0.069 - 0.19 * d, 0.001);
  shade.material.opacity = 0.19 * (1 - d);
  finger.visible = shade.visible = t < 2.74;
}

// The machined bezel and lens elements keep real separations as the camera
// moves from an over-the-shoulder view down the optical axis.
const lensY = 1.789;
const lens = place(scene, new T.Group(), 0, lensY, 0);
const circle = (r, m, x, y, z) => add(lens, new T.CircleGeometry(r, 128), m, x, y, z);
const ring = (r, tube, m, z) => add(lens, new T.TorusGeometry(r, tube, 16, 128), m, 0, 0, z);
circle(0.059, metal(0x16171c), 0, 0, 0.0001);
ring(0.0565, 0.0021, metal(0x343941, 0.21), 0.0015);
ring(0.052, 0.0007, metal(0xc8cfda, 0.25), 0.0015);
circle(0.051, flat(0x07090c), 0, 0, 0.0006);
for (let i = 0; i < 7; i++) ring(0.049 - i * 0.0013, 0.00032, metal(0x2f3440, 0.4), 0.001);
ring(0.039, 0.0017, metal(0x373746, 0.18), 0.001);
circle(0.038, metal(0x101a2c, 0.25, 0.28), 0, 0, 0.001);
ring(0.033, 0.0009, metal(0x162b40, 0.21), 0.0014);
circle(0.0315, flat(0x060913), 0, 0, 0.0017);
ring(0.029, 0.0008, metal(0x243350), 0.0021);
const lamp = circle(0.0065, flat(0x263035), 0.095, 0, 0);
const glassLens = add(
  lens,
  new T.SphereGeometry(0.039, 64, 32),
  new T.MeshPhysicalMaterial({
    color: 0x21344f,
    metalness: 0.68,
    clearcoat: 1,
    roughness: 0.17,
    clearcoatRoughness: 0.08,
    transparent: true,
    opacity: 0.49,
    depthWrite: false,
  }),
  0,
  0,
  0.0023,
);
glassLens.scale.z = 0.21;
glassLens.renderOrder = 1;
const glint = circle(0.0063, flat(0xafdbff, { transparent: true, opacity: 0.52 }), -0.015, 0.017, 0.011);
glint.scale.y = 0.41;
glint.rotation.z = 0.64;
glint.renderOrder = 2;
const sparkle = circle(0.0019, flat(0xfffbf5, { transparent: true }), -0.021, 0.014, 0.011);
sparkle.renderOrder = 2;
// The sensor fills the lens with the exact first frame of the original scan.
const iris = circle(0.0257, flat(0xffffff, { map: face, transparent: true }), 0, 0, 0.0021);
iris.material.onBeforeCompile = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    "diffuseColor *= texture2D(map,gl_FragCoord.xy/" + width + ".0);",
  );
};

function closeup(t) {
  if (t < 3.4 || display.version === 1) screen(t);
  reach(t);
  const turn = smooth(0.52, 2.85, t),
    aim = smooth(2.25, 3.53, t),
    macro = smooth(2.68, 4.32, t);
  const enter = smooth(4, 4.98, t);
  const z = (6.51 - 1.22 * turn) * Math.exp(-3.08 * macro - 2.02 * enter);
  const y = 0.39 + (lensY - 0.39) * aim;
  // Use the available depth precision around the device at every focal distance.
  lensCamera.near = z * 0.15;
  lensCamera.updateProjectionMatrix();
  lensCamera.position.set(
    z * (-0.16 + 0.09 * turn) * (1 - macro),
    y + z * (0.142 - 0.125 * aim) * (1 - macro),
    z,
  );
  lensCamera.lookAt(0.33 * (1 - aim), y, 0);
  lensCamera.rotateZ(-0.035 * (1 - aim));
  lamp.material.color.setHex(t > 2.16 ? 0x26d384 : 0x263035);
  const reveal = smooth(4.07, 4.72, t);
  iris.material.opacity = reveal;
  glassLens.material.opacity = 0.49 * (1 - reveal);
  glint.position.x = -0.021 + 0.009 * macro;
  glint.material.opacity = 0.32 * (1 - reveal);
  sparkle.material.opacity = 0.76 * (1 - reveal);
  renderer.render(scene, lensCamera);
}
// Return to the same reception desk. The display has its own physical plane.
// Reconstruct its corner depths from the two vanishing directions so the
// checkmark, text and control all share the photographed glass perspective.
function returnToDesk() {
  const room = new T.Scene();
  add(room, new T.PlaneGeometry(2, 2), flat(0xffffff, { map: terminal }), 0, 0, 0);
  const camera = new T.PerspectiveCamera(32, 1, 0.01, 8);
  const d = 1 / Math.tan(T.MathUtils.degToRad(camera.fov / 2));
  camera.position.z = d;
  const plane = new T.PlaneGeometry(1, 1);
  const corners = [
    [264, 119],
    [767, 116],
    [310, 897],
    [807, 870],
  ];
  const [a, b, c, e] = corners.map(([x, y]) => new T.Vector3((x - 627) / 627, (627 - y) / 627, -d));
  // The four rays intersect the glass at the corners of a parallelogram.
  const matrix = new T.Matrix3().set(b.x, c.x, -e.x, b.y, c.y, -e.y, b.z, c.z, -e.z).invert();
  const k = a.clone().applyMatrix3(matrix);
  const depths = [1, k.x, k.y, k.z];
  const scale = 0.99 / Math.max(...depths);
  [a, b, c, e].forEach((v, i) => {
    const point = v
      .clone()
      .multiplyScalar(depths[i] * scale)
      .add(camera.position);
    plane.attributes.position.setXYZ(i, point.x, point.y, point.z);
  });
  add(room, plane, flat(0xffffff, { map: display, transparent: true }), 0, 0, 0);
  const ready = (t) => {
    ctx.clearRect(0, 0, 1320, 2040);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, 1320, 2040, 41);
    ctx.clip();
    ctx.fillStyle = "#070f22";
    ctx.fillRect(0, 0, 1320, 2040);
    ctx.drawImage(face.image, 0, 318, 1320, 1320);
    // The wireframe contracts into the confirmation symbol.
    const open = smooth(0.29, 1.11, t);
    const shrink = 1 - smooth(0.12, 0.93, t);
    const iconY = 809 + 169 * shrink;
    const radius = 119 + 530 * shrink + 285 * (1 - smooth(0, 0.34, t));
    ctx.fillStyle = "#fafcff";
    ctx.beginPath();
    ctx.rect(0, 0, 1320, 2040);
    ctx.moveTo(660 + radius, iconY);
    if (shrink > 0) ctx.arc(660, iconY, radius, 0, Math.PI * 2, true);
    ctx.fill("evenodd");
    ctx.globalAlpha = open;
    ctx.drawImage(logo.image, 77, 80, 272, 77);
    rect(1084, 108, 19, 19, 10, "#159262");
    label("온라인", 1175, 119, 39, 570, "#4b586b");
    ctx.beginPath();
    ctx.arc(660, iconY, radius, 0, Math.PI * 2);
    ctx.fillStyle = "#147d55";
    ctx.fill();
    ctx.globalAlpha = smooth(0.88, 1.14, t);
    ctx.save();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 20;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash([162, 168]);
    ctx.lineDashOffset = 162 * (1 - smooth(0.88, 1.34, t));
    ctx.beginPath();
    ctx.moveTo(605, 809);
    ctx.lineTo(646, 850);
    ctx.lineTo(720, 764);
    ctx.stroke();
    ctx.restore();
    const rise = smooth(1.03, 1.52, t);
    ctx.globalAlpha = rise;
    label("얼굴 등록 완료", 660, 1082 + 45 * (1 - rise), 100, 745, ink);
    label("이제 얼굴로 출석할 수 있어요.", 660, 1210 + 45 * (1 - rise), 55, 500, "#4b586b");
    const action = smooth(1.32, 1.78, t);
    ctx.globalAlpha = action;
    rect(83, 1744 + 34 * (1 - action), 1154, 196, 38, blue);
    label("처음으로", 660, 1842 + 34 * (1 - action), 61, 680, "white");
    ctx.restore();
    display.needsUpdate = true;
  };
  return (t) => {
    ready(t);
    // Starting on the last scan frame, reveal the lobby through an optical zoom out.
    const u = smooth(0, 2.97, t);
    const shot = 0.385 + 0.595 * (1 - (1 - u) ** 2.35);
    const centerX = 537 + 90 * u;
    const centerY = 488 + 139 * u;
    const w = shot * 1254;
    camera.setViewOffset(1254, 1254, centerX - w / 2, centerY - w / 2, w, w);
    renderer.render(room, camera);
  };
}
const finish = location.search === "?finish" ? returnToDesk() : null;

window.draw = (t) => {
  if (finish) finish(t);
  else if (t < 1) {
    const move = t * (0.6 + 0.4 * t);
    establishing.position.set(-0.071 * move, 0.012 * move, 3.47 - 0.29 * move);
    renderer.render(wide, establishing);
  } else closeup(t);
  return renderer.domElement.toDataURL("image/jpeg", 0.985).split(",")[1];
};
