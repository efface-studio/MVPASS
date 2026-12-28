// Product turntable. This module runs in the offline renderer, never on the site.
import * as T from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { Reflector } from "three/addons/objects/Reflector.js";

const width = Number(location.hash.slice(1));
const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(width, width * 0.8);
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(25, 1.25, 0.1, 50);
const env = new T.PMREMGenerator(renderer);
scene.environment = env.fromScene(new RoomEnvironment(), 0.03).texture;
scene.environmentIntensity = 0.62;
scene.background = new T.Color(0x0b0c0f);
function place(parent, node, x = 0, y = 0, z = 0) {
  parent.add(node);
  node.position.set(x, y, z);
  return node;
}
function mesh(parent, shape, material, ...xyz) {
  return place(parent, new T.Mesh(shape, material), ...xyz);
}
const flat = (color, more = {}) => new T.MeshBasicMaterial({ color, ...more });
const metal = (color, roughness = 0.22, metalness = 0.87) =>
  new T.MeshStandardMaterial({ color, roughness, metalness });
const steel = metal(0xb7bac2),
  edge = metal(0xf5f8ff, 0.13, 0.96),
  titanium = metal(0x868788, 0.32),
  carbon = metal(0x26282e, 0.27),
  black = metal(0x0b0c0d, 0.31, 0.32);
place(scene, new T.DirectionalLight(0xfff7ed, 2.4), -4, 6, 3);
place(scene, new T.DirectionalLight(0xd8e8ff, 3.2), 3, 4, -4);
const rim = place(scene, new T.DirectionalLight(0xf6faff, 1.9), 0.5, 1, 6);
// A satin tabletop reflects the screens along the axis of the brushed finish.
const floor = new Reflector(new T.PlaneGeometry(80, 80), {
  textureWidth: 640,
  textureHeight: 512,
  multisample: 0,
  shader: {
    uniforms: { tDiffuse: { value: null }, color: { value: null }, textureMatrix: { value: null } },
    vertexShader: `uniform mat4 textureMatrix;
     varying vec4 reflection, projected;
     varying vec3 point;
     void main(){
       reflection=textureMatrix*vec4(position,1.);
       point=(modelMatrix*vec4(position,1.)).xyz;
       gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
       projected=gl_Position;
     }`,
    fragmentShader: `uniform sampler2D tDiffuse;
     varying vec4 reflection, projected;
     varying vec3 point;
     void main(){
       vec2 uv=reflection.xy/reflection.w;
       vec2 d=point.xz-vec2(.1,-.65);
       float falloff=exp(-.109*d.x*d.x-.42*d.y*d.y);
       float strip=exp(-.16*pow(abs(d.x-1.),2.)-.48*pow(abs(d.y+1.48),2.));
       float grain=fract(sin(dot(point.xz,vec2(72.61,322.78)))*1638.12);
       vec2 screen=projected.xy/projected.w;
       float pool=(1.-smoothstep(.36,1.,abs(screen.x)))*smoothstep(-1.,-.66,screen.y);
       vec3 base=vec3(.00335,.00368,.00478);
       vec3 light=falloff*vec3(.054,.058,.065)+strip*vec3(.087,.10,.12);
       vec3 reflected=vec3(0.);
       for(int i=0;i<40;i++){
         float a=float(i)*2.4+grain*5.;
         reflected+=texture2D(tDiffuse,uv+vec2(cos(a)*.009,sin(a)*.030)*sqrt(float(i)/40.)).rgb;
       }
       gl_FragColor=vec4(base+pool*(light+falloff*((grain-.5)*.008+reflected*.0024)),1.);
       #include <colorspace_fragment>
     }`,
  },
});
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
function shade(parent, w, d, x, z, density, y) {
  const shader = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { density: { value: density } },
    vertexShader: `varying vec2 p;void main(){p=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform float density;varying vec2 p;
    void main(){gl_FragColor=vec4(.002,.003,.004,density*(1.-smoothstep(.1,.51,length(p))));}`,
  });
  mesh(parent, new T.PlaneGeometry(w, d), shader, x, y, z).rotation.x = -Math.PI / 2;
}
function outline(w, h, r) {
  const s = new T.Shape(),
    x = w / 2 - r,
    y = h / 2 - r;
  s.absarc(x, y, r, 0, Math.PI / 2);
  s.absarc(-x, y, r, Math.PI / 2, Math.PI);
  s.absarc(-x, -y, r, Math.PI, Math.PI * 1.5);
  s.absarc(x, -y, r, Math.PI * 1.5, Math.PI * 2);
  s.closePath();
  return s;
}
function shell(g, w, h, d, r, b, material, x, y, z) {
  const shape = outline(w - 2 * b, h - 2 * b, r - b);
  const geo = new T.ExtrudeGeometry(shape, {
    depth: d - 2 * b,
    bevelSegments: 6,
    bevelThickness: b,
    bevelSize: b,
    curveSegments: 16,
  });
  geo.center();
  return mesh(g, geo, material, x, y, z);
}
function panel(g, w, h, r, m, z, x = 0, y = 0) {
  const geo = new T.ShapeGeometry(outline(w, h, r), 24),
    uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / w + 0.5, uv.getY(i) / h + 0.5);
  return mesh(g, geo, m, x, y, z);
}
const [tablet, menu, phoneImage, check] = await Promise.all(
  ["ipad-ready", "ready", "ios-ready", "ios-checked"].map(async (name) => {
    const texture = await new T.TextureLoader().loadAsync("/product/" + name + ".webp");
    texture.colorSpace = T.SRGBColorSpace;
    texture.anisotropy = 12;
    return texture;
  }),
);
const highlights = [];
function lens(g, x, y, z, scale) {
  for (const [r, c, dx, dy] of [
    [1, 0x303236, 0, 0],
    [0.82, 0x0c0d10, 0, 0],
    [0.58, 0x0f1c27, 0, 0],
    [0.33, 0x15152f, 0, 0],
    [0.15, 0x7989ab, -0.16, 0.21],
  ]) {
    mesh(g, new T.CircleGeometry(r * scale, 48), flat(c), x + dx * scale, y + dy * scale, (z += 0.0002));
  }
}
function display(g, kind, w, h, r, b, thickness, texture) {
  const mobile = kind === "phone",
    tab = kind === "tablet";
  const W = w + 2 * b,
    H = h + 2 * b;
  const m = mobile ? titanium : steel;
  shell(g, W, H, thickness, r, 0.008, m, 0, 0, -thickness / 2);
  shell(g, W - 0.004, H - 0.004, 0.008, r - 0.002, 0.002, edge, 0, 0, -0.001);
  shell(g, W - 0.014, H - 0.014, 0.009, r - 0.007, 0.002, black, 0, 0, 0.006);
  panel(g, W - 0.022, H - 0.022, r - 0.011, flat(0x060709), 0.011);
  const border = mobile ? 0.05 : tab ? 0.048 : 0.039;
  const screen = panel(g, w, h, border, flat(0xffffff, { map: texture }), 0.012);
  if (mobile) {
    panel(g, w, h, r - b, flat(0xffffff), 0.0115);
    screen.scale.y = 0.89;
    panel(g, w * 0.28, 0.048, 0.024, flat(0x08090b), 0.015, 0, h / 2 - 0.037);
    lens(g, 0.059, h / 2 - 0.037, 0.016, 0.013);
    panel(g, w * 0.3, 0.008, 0.004, flat(0x121214), 0.016, 0, -h / 2 + 0.017);
  } else {
    lens(g, 0, h / 2 + b * 0.49, 0.014, tab ? 0.016 : 0.027);
    mesh(g, new T.CircleGeometry(0.003, 24), flat(0x24262a), 0.044, h / 2 + b * 0.49, 0.016);
  }
  if (tab || mobile) {
    for (const [side, level, length] of [
      [1, 0.18, 0.14],
      [-1, 0.16, 0.091],
      [-1, 0.25, 0.091],
      [-1, 0.34, 0.057],
    ]) {
      shell(
        g,
        0.037,
        length,
        0.009,
        0.01,
        0.002,
        m,
        side * (W / 2 + 0.003),
        level * h,
        -thickness * 0.49,
      ).rotation.y = (side * Math.PI) / 2;
    }
    for (const side of [-1, 1])
      for (const level of [-0.39, 0.39]) {
        shell(
          g,
          thickness - 0.006,
          0.009,
          0.004,
          0.003,
          0.001,
          carbon,
          (side * W) / 2,
          level * h,
          -thickness * 0.5,
        ).rotation.y = (side * Math.PI) / 2;
      }
  }
  const glint = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { pan: { value: 0 } },
    vertexShader: `varying vec2 v; void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 v;uniform float pan;
     void main(){
      float t=v.x-v.y*.57+pan;
      float band=1.-smoothstep(-.11,.26,t);
      float line=1.-smoothstep(.0,.055,abs(t+.16));
      gl_FragColor=vec4(.93,.96,1.,.082*band+.037*line+.055*pow(v.y,5.));
     }`,
  });
  panel(g, W - 0.018, H - 0.018, r - 0.009, glint, 0.019);
  highlights.push(glint);
}
// Separate feet keep the glass stationary relative to its stand while the camera tracks.
function easel(phone) {
  const pivot = place(scene, new T.Group());
  const g = place(pivot, new T.Group(), 0, phone ? 0.716 : 1.163, 0);
  g.rotation.x = phone ? -0.17 : -0.204;
  const w = phone ? 0.607 : 1.438,
    h = phone ? 1.238 : 2.1;
  display(
    g,
    phone ? "phone" : "tablet",
    w,
    h,
    phone ? 0.107 : 0.106,
    phone ? 0.027 : 0.083,
    phone ? 0.071 : 0.062,
    phone ? phoneImage : tablet,
  );
  const sw = phone ? 0.584 : 1.395;
  shell(pivot, sw, phone ? 0.49 : 1.045, 0.038, 0.064, 0.006, carbon, 0, 0.025, -0.14).rotation.x = -Math.PI / 2;
  shell(
    pivot,
    sw * 0.64,
    h * 0.46,
    0.047,
    0.039,
    0.005,
    titanium,
    0,
    h * 0.209,
    -(phone ? 0.136 : 0.262),
  ).rotation.x = 0.47;
  shell(pivot, sw * 0.64, 0.096, 0.048, 0.023, 0.005, carbon, 0, 0.071, phone ? 0.092 : 0.202);
  shade(pivot, sw * 2.1, phone ? 1.06 : 1.62, -0.1, -0.17, 0.79, 0.001);
  shade(pivot, sw * 1.6, 0.45, 0, phone ? 0.014 : 0.18, 0.87, 0.002);
  return { pivot, g };
}

const pad = easel(false);
const cell = easel(true);
const kiosk = place(scene, new T.Group());
kiosk.scale.setScalar(0.97);
const front = place(kiosk, new T.Group(), 0, 1.825, 0.12);
front.rotation.x = -0.135;
display(front, "kiosk", 1.49, 2.295, 0.107, 0.115, 0.132, tablet);
const base = place(kiosk, new T.Group());
shell(base, 1.45, 1.08, 0.062, 0.09, 0.013, steel, 0, 0.065, 0.035).rotation.x = -Math.PI / 2;
shell(base, 1.39, 1.03, 0.037, 0.082, 0.009, black, 0, 0.025, 0.035).rotation.x = -Math.PI / 2;
const column = shell(base, 0.83, 1.75, 0.12, 0.05, 0.019, steel, 0, 0.912, -0.11);
column.rotation.x = -0.21;
const brushed = new T.ShaderMaterial({
  uniforms: { angle: { value: 0 } },
  vertexShader: `varying vec2 v; void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader: `varying vec2 v;uniform float angle;
  void main(){
   float shine=.46+.29*(1.-smoothstep(0.,.57,v.y))+.18*exp(-60.*pow(abs(v.y-.046),2.))-.19*exp(-9.*pow(abs(v.y-.32),2.));
   float x=v.x+angle;
   shine+=.16*exp(-11.*x*x)+.006*sin(v.y*3854.)+.06*v.x;
   gl_FragColor=vec4(shine*vec3(.958,.973,1.),1.);
  }`,
});
const plate = panel(base, 0.804, 1.68, 0.008, brushed, -0.048, 0, 0.92);
plate.rotation.x = -0.21;
shade(base, 3.1, 2.05, -0.14, -0.04, 0.68, 0.001);
shade(base, 2.2, 1.4, 0, 0.025, 0.89, 0.002);
const padMenu = panel(pad.g, 1.438, 2.1, 0.048, flat(0xffffff, { map: menu, transparent: true }), 0.013);
const receipt = panel(cell.g, 0.607, 1.238, 0.05, flat(0xffffff, { map: check, transparent: true }), 0.013);
receipt.scale.y = 0.89;
const tap = mesh(
  pad.g,
  new T.RingGeometry(0.85, 1, 64),
  flat(0xffffff, { transparent: true, depthWrite: false }),
  0,
  -0.696,
  0.018,
);
const press = mesh(
  pad.g,
  new T.CircleGeometry(0.82, 64),
  flat(0xc9e5ff, { transparent: true, depthWrite: false }),
  0,
  -0.696,
  0.017,
);
function ease(a, b, t) {
  const u = T.MathUtils.clamp((t - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
}
window.draw = (t) => {
  const open = ease(0.5, 6.45, t),
    sweep = ease(0, 8, t);
  const reveal = ease(5.14, 7.28, t),
    shift = ease(4.65, 7.22, t);
  pad.pivot.position.set(-0.11 - 0.285 * open, 0, 0.04 + open * 0.23);
  pad.pivot.rotation.y = 0.21 + 0.055 * open;
  const out = ease(1.78, 3.96, t),
    forward = ease(3.21, 5.0, t),
    settle = ease(5.22, 7.94, t);
  cell.pivot.position.set(0.44 - 1.89 * out + 0.287 * settle, 0, -1.215 + forward * 2.17);
  cell.pivot.rotation.y = 0.36 - 0.18 * settle;
  const fold = 1 - ease(4.86, 7.25, t),
    z = -3.09 + 2.465 * shift;
  const yaw = -0.538 + 0.43 * sweep;
  const align =
    pad.pivot.position.x + Math.tan(yaw) * (z - pad.pivot.position.z) - 0.255 * (1 - ease(1.8, 4.3, t)) - 0.045;
  kiosk.position.set(align * (1 - shift) + 1.24 * shift, 0, z);
  kiosk.rotation.y = yaw + 0.28 * (1 - shift) - 0.27 * shift;
  front.position.y = 1.825 - 0.7 * fold;
  front.rotation.x = -0.135 - 0.645 * fold;
  front.position.z = 0.12 + 0.052 * fold;
  for (const part of [column, plate]) {
    part.scale.y = 1 - fold * 0.53;
    part.position.y = 0.91 - fold * 0.45;
  }

  const target = new T.Vector3(
    -0.12 + 0.335 * reveal - 0.47 * (ease(2.15, 4.7, t) - ease(4.7, 6.55, t)),
    1.152 + 0.205 * open - 0.065 * (ease(3.1, 4.55, t) - ease(4.55, 6.35, t)),
    0.02,
  );
  camera.position
    .setFromSphericalCoords(6.72 + 2.12 * open, Math.PI / 2 - (0.2 - 0.082 * sweep), -0.538 + 0.43 * sweep)
    .add(target);
  camera.lookAt(target);
  rim.position.x = -3 + sweep * 7;
  brushed.uniforms.angle.value = 0.65 - sweep * 0.92;
  for (const [i, light] of highlights.entries()) light.uniforms.pan.value = 0.35 - 0.2 * i - 0.57 * sweep;
  // Reversible on every seek, including if the user starts halfway through the scene.
  const down = ease(1.6, 1.95, t) - ease(1.95, 2.34, t);
  tap.scale.setScalar(0.035 + 0.139 * ease(1.63, 2.53, t));
  press.scale.setScalar(0.077 + 0.02 * (1 - down));
  press.material.opacity = down * 0.56;
  tap.material.opacity = (ease(1.55, 1.79, t) - ease(1.99, 2.47, t)) * 0.9;
  padMenu.material.opacity = ease(2.14, 2.38, t);
  receipt.material.opacity = ease(4.26, 4.45, t);
  renderer.render(scene, camera);
  return renderer.domElement.toDataURL("image/jpeg", 0.985).split(",")[1];
};
