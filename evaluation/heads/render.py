"""Metric, perspective 3D rendering with independently projected surface depth."""

import ctypes as ct
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
from PIL import Image

from mesh import HERE, Mesh, head

CHANNELS = ["skin", "eyes", "teeth", "brows", "lashes", "hair", "cloth", "frame"]


class Object(ct.Structure):
    _fields_ = [(s, ct.c_int) for s in ("kind", "n", "faces", "width", "height")] + [
        (s, ct.c_void_p) for s in ("xyz", "triangles", "uv", "texture")
    ]


class Projection(ct.Structure):
    _fields_ = [("width", ct.c_int), ("height", ct.c_int)] + [
        (s, ct.c_float)
        for s in ("cx", "cy", "focal", "distance", "exposure", "fill", "x", "y")
    ]


@lru_cache
def library():
    render = ct.CDLL(str(HERE / "raster.dylib")).render_heads
    render.argtypes = [
        ct.POINTER(Object),
        ct.c_int,
        ct.POINTER(Projection),
        ct.POINTER(ct.c_float),
        ct.c_void_p,
        ct.c_void_p,
    ]
    render.restype = None
    return render


@dataclass(frozen=True)
class Pose:
    yaw: float = 0.0
    pitch: float = 0.0
    roll: float = 0.0
    blink: float = 0.0
    smile: float = 0.0
    jaw: float = 0.0
    glasses: bool = False
    fringe: bool = False

    def rotation(self):
        y, p, r = np.deg2rad([self.yaw, -self.pitch, self.roll])
        a, b, c = np.cos([y, p, r])
        d, e, f = np.sin([y, p, r])
        ry = np.array([[a, 0, d], [0, 1, 0], [-d, 0, a]])
        rx = np.array([[1, 0, 0], [0, b, -e], [0, e, b]])
        rz = np.array([[c, -f, 0], [f, c, 0], [0, 0, 1]])
        return (rz @ rx @ ry).astype(np.float32)


@dataclass(frozen=True)
class Lighting:
    key: tuple = (-0.5, 0.55, 0.85)
    exposure: float = 1.03
    fill: float = 0.52


def tube(role, xyz, rgb):
    m, n, _ = xyz.shape
    i, j = np.meshgrid(np.arange(m - 1), np.arange(n), indexing="ij")
    a, b = i * n + j, i * n + (j + 1) % n
    f = np.stack((a, b, b + n, a, b + n, a + n), axis=2).reshape(-1, 3).astype(np.int32)
    points = np.ascontiguousarray(xyz.reshape(-1, 3), np.float32)
    return Mesh(
        role,
        points,
        f,
        np.zeros((len(f), 3, 2), np.float32),
        np.uint8([[(*rgb, 255)]]),
        *([np.zeros_like(points)] * 3),
    )


def collar():
    rings = []
    theta = np.linspace(0, 2 * np.pi, 96, endpoint=False)
    for y, rx, rz in [
        (-0.118, 0.064, 0.074),
        (-0.123, 0.066, 0.078),
        (-0.14, 0.068, 0.081),
        (-0.15, 0.113, 0.093),
        (-0.17, 0.171, 0.11),
        (-0.195, 0.204, 0.103),
        (-0.28, 0.232, 0.123),
        (-0.58, 0.23, 0.13),
        (-1.2, 0.24, 0.14),
    ]:
        rings.append(
            np.stack(
                (
                    rx * np.sin(theta),
                    np.full_like(theta, y),
                    rz * np.cos(theta) - 0.055,
                ),
                axis=-1,
            )
        )
    return tube("cloth", np.array(rings), (57, 76, 96))


def spectacles(parts):
    eyes = next(m for m in parts if m.role == "eyes").xyz
    d = eyes[eyes[:, 0] > 0, 0].mean()
    z = eyes[:, 2].max() + 0.012
    t = np.linspace(0, 2 * np.pi, 80)
    a = np.linspace(0, 2 * np.pi, 10, endpoint=False)
    frames = []
    for side in (1, -1):
        rim = []
        for k in t:
            x = side * d + (0.025 + 0.0016 * np.cos(a)) * np.cos(k)
            y = -0.002 + (0.019 + 0.0016 * np.cos(a)) * np.sin(k)
            rim.append(np.stack((x, y, z + 0.0016 * np.sin(a)), axis=1))
        frames.append(tube("frame", np.array(rim), (41, 37, 33)))
        arm = [
            np.stack(
                (
                    side * (d + 0.025 + 0.014 * k) + 0.0017 * np.cos(a),
                    0.007 + 0.0017 * np.sin(a),
                    np.full_like(a, z - 0.104 * k),
                ),
                axis=1,
            )
            for k in (0, 0.25, 0.9, 1)
        ]
        frames.append(tube("frame", np.array(arm), (35, 35, 35)))
    bridge = [
        np.stack(
            (
                np.full_like(a, x),
                0.004 + 0.0015 * np.cos(a) - 24 * x * x,
                z + 0.0015 * np.sin(a),
            ),
            axis=1,
        )
        for x in np.linspace(-0.011, 0.011, 18)
    ]
    frames.append(tube("frame", np.array(bridge), (41, 37, 33)))
    return frames


@lru_cache(maxsize=6)
def model(label, fringe=False):
    parts = head(label, fringe)
    return parts + [collar()], spectacles(parts)


def draw(
    label,
    pose,
    width,
    height,
    focal,
    distance,
    light=Lighting(),
    shift=(0, 0),
    samples=1,
    offset=(0, 0),
):
    if (
        distance < 0.4
        or width <= 0
        or height <= 0
        or not 1 <= samples <= 4
        or focal <= 0
    ):
        raise ValueError("Invalid projection")
    parts, glasses = model(label, pose.fringe)
    instances = parts + glasses if pose.glasses else parts
    objects = (Object * len(instances))()
    arrays = []
    rot = pose.rotation()
    for slot, mesh in zip(objects, instances):
        p = mesh.xyz
        if mesh.role != "cloth":
            for weight, delta in (
                (pose.smile, mesh.smile),
                (pose.blink, mesh.blink),
                (pose.jaw, mesh.jaw),
            ):
                if weight:
                    p = p + np.float32(weight) * delta
            moved = p @ rot.T
            # Anchor the neck at the collar instead of rotating the torso.
            joint = np.clip((p[:, 1:2] + 0.132) / 0.040, 0, 1)
            p = p + (moved - p) * joint if mesh.role == "skin" else moved
        p = np.ascontiguousarray(p, np.float32)
        arrays.append(p)  # keep ctypes data alive through the call
        slot.kind = CHANNELS.index(mesh.role)
        slot.n, slot.faces = len(p), len(mesh.faces)
        slot.height, slot.width = mesh.texture.shape[:2]
        slot.xyz, slot.triangles = p.ctypes.data, mesh.faces.ctypes.data
        slot.uv, slot.texture = mesh.uv.ctypes.data, mesh.texture.ctypes.data
    rgb = np.zeros((height * samples, width * samples, 4), np.uint8)
    depth = np.full(rgb.shape[:2], np.inf, dtype=np.float32)
    camera = Projection(
        width * samples,
        height * samples,
        (width * 0.5 + shift[0]) * samples,
        (height * 0.5 + shift[1]) * samples,
        focal * samples,
        distance,
        light.exposure,
        light.fill,
        *offset,
    )
    library()(
        objects,
        len(objects),
        ct.byref(camera),
        (ct.c_float * 3)(*light.key),
        rgb.ctypes.data,
        depth.ctypes.data,
    )
    if samples > 1:
        depth = depth[samples // 2 :: samples, samples // 2 :: samples]
        rgb = np.asarray(
            Image.fromarray(rgb).resize((width, height), Image.Resampling.BOX)
        )
    return rgb, depth
