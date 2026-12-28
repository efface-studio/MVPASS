// Three locations, one device in each. Keep the photographs intact, projecting
// the working interfaces and reach gesture on a separate physical glass plane.
import * as T from "three";
import { glassSurface, pointingHand } from "/studio/geometry.mjs";
import { kiosk, ease } from "/studio/desk/displays.mjs";
import { phone, lobbyKiosk } from "./displays.mjs";

const width = Number(location.hash.slice(1));
const W = 1672,
  H = 941,
  headroom = 107;
const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(width, Math.round((width * (H + headroom)) / W));
const camera = new T.PerspectiveCamera(32, W / H, 0.01, 15);
camera.position.z = 1 / Math.tan(T.MathUtils.degToRad(camera.fov / 2));
camera.setViewOffset(W, H, 0, -headroom, W, H + headroom);
const loader = new T.TextureLoader();
const material = (options) => new T.MeshBasicMaterial({ color: 0xffffff, ...options });
async function load(src) {
  const map = await loader.loadAsync(src);
  map.anisotropy = 8;
  map.colorSpace = T.SRGBColorSpace;
  return map;
}
const [tablet, cell, terminal, hand, ...captures] = await Promise.all(
  [
    "tablet.webp",
    "phone.webp",
    "kiosk.webp",
    "/studio/enroll/hand.webp",
    "/product/ready.webp",
    "/product/hero-checked.webp",
    "/studio/desk/member.webp",
    "/product/member-qr.webp",
    "/studio/enroll/lobby.webp",
    "/product/apply-visitor.webp",
    "/mvpass.svg",
  ].map(load),
);
const [ready, done, face, qr, lobby, form, logo] = captures.map((t) => t.image);
const images = { ready, done, face, qr, lobby, form, logo };
const font = await new FontFace("Pretendard", "url(/fonts/PretendardVariable.woff2)", {
  weight: "100 900",
}).load();
document.fonts.add(font);

function locationShot(plate, corners, radius, height, display) {
  const scene = new T.Scene();
  // Leave room for the transparent navigation on landscape displays.
  // Only extend the out-of-focus light above the objects. All product
  // coordinates remain in the original, unscaled camera space.
  const backdrop = material({ map: plate });
  backdrop.onBeforeCompile = (shader) => {
    shader.uniforms.topSpace = { value: headroom / H };
    shader.fragmentShader =
      "uniform float topSpace;\n" +
      shader.fragmentShader.replace(
        "#include <map_fragment>",
        `float h = vMapUv.y * (1.0 + topSpace);
       float defocus = smoothstep(.955,1.083,h);
       vec2 backgroundUV = vec2(vMapUv.x, h>1.0 ? 1.0-.31*(h-1.0) : h);
       diffuseColor *= textureLod(map, backgroundUV, 5.15*defocus);`,
      );
  };
  const room = new T.Mesh(new T.PlaneGeometry((2 * W) / H, 2 * (1 + headroom / H)), backdrop);
  room.position.y = headroom / H;
  scene.add(room);
  const canvas = document.createElement("canvas");
  canvas.width = 405 * 3;
  canvas.height = height * 3;
  const ctx = canvas.getContext("2d");
  const panel = new T.CanvasTexture(canvas);
  panel.anisotropy = 8;
  panel.colorSpace = T.SRGBColorSpace;
  const plane = glassSurface(camera, W, H, corners);
  const lcd = new T.Mesh(plane, material({ map: panel, transparent: true }));
  lcd.renderOrder = 1;
  scene.add(lcd);
  return {
    scene,
    plane,
    display(t) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.save();
      ctx.scale(3, 3);
      ctx.beginPath();
      ctx.roundRect(0, 0, 405, height, radius);
      ctx.clip();
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 405, height);
      display(ctx, t, images);
      ctx.restore();
      panel.needsUpdate = true;
    },
  };
}
const desk = locationShot(
  tablet,
  [
    [929, 129],
    [1366, 115],
    [903, 745],
    [1335, 764],
  ],
  14,
  600,
  (ctx, t, assets) => {
    ctx.scale(1, 600 / 630);
    kiosk(ctx, t, assets);
  },
);
const event = locationShot(
  cell,
  [
    [921, 71],
    [1250, 71],
    [925, 764],
    [1252, 761],
  ],
  65,
  855,
  phone,
);
const hall = locationShot(
  terminal,
  [
    [966, 102],
    [1291, 82],
    [966, 676],
    [1291, 679],
  ],
  1.5,
  727,
  lobbyKiosk,
);
const shots = [desk, event, hall];

// Approach the face-authentication tile along a curved path. The hand moves
// towards the glass and the shadow converges on the contact point.
const finger = new T.Mesh(pointingHand(), material({ map: hand, transparent: true }));
finger.renderOrder = 3;
desk.scene.add(finger);
const shadow = new T.Mesh(
  new T.PlaneGeometry(2.68, 2.68),
  material({
    color: 0x151110,
    map: hand,
    transparent: true,
    depthWrite: false,
  }),
);
shadow.material.onBeforeCompile = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <map_fragment>",
    "diffuseColor.a *= texture2D(map,vMapUv,3.).a * (1.-smoothstep(.16,.49,1.-vMapUv.y));",
  );
};
shadow.renderOrder = 2;
desk.scene.add(shadow);
const panel = desk.plane.attributes.position;
const corner = (i) => new T.Vector3().fromBufferAttribute(panel, i);
const contact = corner(0)
  .lerp(corner(1), 84 / 405)
  .lerp(corner(2).lerp(corner(3), 84 / 405), 207 / 630);
function tap(t) {
  const reach = 1 - ease(0.05, 0.99, t);
  const lift = ease(1.07, 1.93, t);
  const away = reach + lift;
  const pressure = ease(0.91, 1, t) - ease(1.07, 1.17, t);
  const size = 0.502;
  const x = contact.x + 1.48 * away,
    y = contact.y - 1.02 * away + 0.11 * Math.sin(away * Math.PI);
  finger.position.set(x, y, contact.z + 0.12 + 0.43 * away - 0.013 * pressure);
  finger.rotation.set(0.03 - 0.08 * lift, 0.035 - 0.07 * reach, -0.063 - 0.083 * away + 0.018 * pressure);
  finger.scale.set(size, size, 0.65);
  shadow.position.set(
    x + 0.349 * 2.68 * size + 0.008,
    y - 0.336 * 2.68 * size - 0.034 - 0.12 * away,
    contact.z + 0.075,
  );
  shadow.scale.setScalar(size);
  shadow.material.opacity = 0.17 * (1 - away);
  finger.visible = shadow.visible = away < 0.99;
}

window.draw = (t) => {
  const index = Math.min(2, Math.floor(t / 5));
  const s = t - index * 5;
  const shot = shots[index];
  shot.display(s);
  if (index === 0) tap(s);
  renderer.render(shot.scene, camera);
  return renderer.domElement.toDataURL("image/jpeg", 0.985).split(",")[1];
};
