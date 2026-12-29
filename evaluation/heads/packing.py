"""Pack a visible, clothed head mesh for glTF without the source body atlas."""

from dataclasses import dataclass
from io import BytesIO

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import maximum_filter

from mesh import Mesh


@dataclass(frozen=True)
class Geometry:
    positions: np.ndarray
    normals: np.ndarray
    uv: np.ndarray
    faces: np.ndarray
    targets: tuple[np.ndarray, ...]
    normal_deltas: tuple[np.ndarray, ...]


def _smooth(points, faces):
    a, b, c = points[faces].transpose(1, 0, 2)
    normal = np.zeros_like(points)
    weighted = np.cross(b - a, c - a)
    for k in range(3):
        np.add.at(normal, faces[:, k], weighted)
    normal[np.linalg.norm(normal, axis=1) == 0] = (0, 0, 1)
    normal /= np.linalg.norm(normal, axis=1)[:, None]
    return normal


def _trim_hair(g: Geometry, floor=-0.28):
    """Clip long strands at the bottom of the bust, interpolating UVs and expressions."""
    y = g.positions[:, 1]
    if y.min() >= floor:
        return g
    kept = np.flatnonzero(y >= floor)
    slots = {i: k for k, i in enumerate(kept)}
    cut = {}
    triangles = []
    for face in g.faces:
        polygon = []
        for i, j in zip(face, (face[1], face[2], face[0])):
            if y[i] >= floor:
                polygon.append(slots[i])
            if min(y[i], y[j]) < floor < max(y[i], y[j]):
                edge = (min(i, j), max(i, j))
                polygon.append(cut.setdefault(edge, len(kept) + len(cut)))
        for i in range(2, len(polygon)):
            triangles.append([polygon[0], polygon[i - 1], polygon[i]])
    if not triangles or len(kept) + len(cut) >= 65536:
        raise ValueError("invalid cropped strand mesh")
    left, right = np.asarray(list(cut), dtype=int).reshape(-1, 2).T
    t = ((floor - y[left]) / (y[right] - y[left]))[:, None]

    def blend(a):
        return np.vstack((a[kept], a[left] + t * (a[right] - a[left])))

    def unit(a):
        n = blend(a)
        n[np.linalg.norm(n, axis=1) < 1e-6] = (0, 0, 1)
        return n / np.linalg.norm(n, axis=1)[:, None]

    normals = unit(g.normals)
    return Geometry(
        blend(g.positions),
        normals,
        blend(g.uv),
        np.asarray(triangles, dtype="<u2"),
        tuple(blend(d) for d in g.targets),
        tuple(unit(g.normals + d) - normals for d in g.normal_deltas),
    )


def geometry(mesh: Mesh):
    faces, uv = mesh.faces, mesh.uv
    if mesh.role == "cloth":
        # Keep the collar and shoulders only. The rest of the cloth extends
        # past the borders of the source projection and has inward winding.
        keep = (mesh.xyz[faces, 1] >= -0.281).all(1)
        faces, uv = faces[keep, ::-1], uv[keep, ::-1]
    normal = _smooth(mesh.xyz, faces)
    # Split the attributes at UV seams after smoothing, never the face itself.
    corners = np.column_stack([faces.flatten(), uv.reshape(-1, 2)])
    unique, indices = np.unique(corners, axis=0, return_inverse=True)
    ids = unique[:, 0].astype(np.int32)
    triangles = indices.reshape(-1, 3)
    if len(ids) >= 65536:
        raise ValueError("mesh is too large for the portable index buffer")
    targets = (mesh.blink, mesh.smile, mesh.jaw)
    result = Geometry(
        mesh.xyz[ids],
        normal[ids],
        unique[:, 1:].astype(np.float32),
        triangles.astype("<u2"),
        tuple(d[ids] for d in targets),
        tuple((_smooth(mesh.xyz + d, faces) - normal)[ids] for d in targets),
    )
    return _trim_hair(result) if mesh.role == "hair" else result


def head_atlas(mesh: Mesh):
    h, w = mesh.texture.shape[:2]
    stencil = Image.new("L", (w, h))
    triangles = np.rint(mesh.uv * [w, h] - 0.5).astype(np.int32).reshape(-1, 6)
    pen = ImageDraw.Draw(stencil)
    for side in triangles.tolist():
        pen.polygon(side, fill=1)
    area = maximum_filter(np.asarray(stencil), size=9).astype(bool)
    if not area.any() or area.mean() > 0.70:
        raise ValueError("invalid head UV mask")
    return np.where(area[:, :, None], mesh.texture, np.uint8(0))


def _png(data, w, h):
    image = Image.frombytes("RGBA", (w, h), data)
    buf = BytesIO()
    image.save(buf, format="PNG", compress_level=3)
    return buf.getvalue()


def material_image(mesh: Mesh):
    values = head_atlas(mesh) if mesh.role == "skin" else mesh.texture
    h, w = values.shape[:2]
    return _png(values.tobytes(), w, h)
