import * as T from "three";

// A world-space screen fitted to the four photographed corners in reading order.
// The camera faces down the Z axis and the background is two world units tall.
export function glassSurface(camera, width, height, corners) {
  const plane = new T.PlaneGeometry(1, 1);
  const [a, b, c, e] = corners.map(
    ([x, y]) => new T.Vector3((2 * x - width) / height, 1 - (2 * y) / height, -camera.position.z),
  );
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
  return plane;
}

export function pointingHand() {
  const smooth = (start, end, t) => T.MathUtils.smoothstep(t, start, end);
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
  return handGeometry;
}
