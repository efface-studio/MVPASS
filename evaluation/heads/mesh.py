"""Head-only geometry from the CC0 MakeHuman hm08 mesh and adult morph targets.

Metric right-handed space, +Y up and +Z towards the viewer. The origin is
the midpoint between the eye centres. Texture coordinates use a top-left origin.
"""

from dataclasses import dataclass
from functools import lru_cache
from io import BytesIO
from zipfile import ZipFile

import numpy as np
from PIL import Image

from assets import HERE
from fifth_specs import PEOPLE, traits


@dataclass(frozen=True)
class Subject:
    skin: str
    maturity: float  # interpolation between MakeHuman's young adult and old
    ipd_mm: float
    hair: str
    brow: int
    iris: str
    shape: dict


# Define identities independently of the detector and matcher. A-D are the
# roster in the primary run. E and F are never added to that roster.
SUBJECTS = {
    "A": Subject(
        "young_asian_female",
        0.08,
        61,
        "long01",
        5,
        "brown",
        {
            "head-oval": 0.34,
            "chin-width-decr": 0.22,
            "nose-point-up": 0.21,
            "mouth-angles-up": 0.15,
            "eye-height2-incr": 0.16,
            "cheek-volume-incr": 0.24,
        },
    ),
    "B": Subject(
        "middleage_caucasian_male",
        0.48,
        66,
        "short04",
        1,
        "grey",
        {
            "head-rectangular": 0.5,
            "chin-width-incr": 0.26,
            "nose-curve-convex": 0.36,
            "mouth-scale-horiz-incr": 0.29,
            "eye-bag-incr": 0.21,
            "eyebrows-angle-down": 0.14,
        },
    ),
    "C": Subject(
        "young_african_male",
        0.13,
        65,
        "short01",
        8,
        "brown",
        {
            "head-diamond": 0.33,
            "chin-height-incr": 0.24,
            "nose-scale-horiz-incr": 0.16,
            "mouth-upperlip-height-incr": 0.17,
            "eye-scale-incr": 0.18,
            "cheek-bones-incr": 0.3,
        },
    ),
    "D": Subject(
        "middleage_asian_female",
        0.55,
        63,
        "ponytail01",
        7,
        "brownlight",
        {
            "head-round": 0.5,
            "chin-height-decr": 0.34,
            "nose-base-down": 0.21,
            "mouth-scale-horiz-decr": 0.28,
            "eye-corner1-up": 0.29,
            "cheek-volume-incr": 0.31,
        },
    ),
    "E": Subject(
        "young_asian_male",
        0.17,
        64,
        "short02",
        3,
        "brown",
        {
            "head-square": 0.42,
            "chin-prominent-incr": 0.31,
            "nose-scale-depth-incr": 0.28,
            "mouth-scale-vert-decr": 0.14,
            "eye-corner2-up": 0.29,
            "eyebrows-trans-down": 0.14,
        },
    ),
    "F": Subject(
        "old_caucasian_female",
        0.84,
        62,
        "short02",
        11,
        "bluegreen",
        {
            "head-triangular": 0.31,
            "chin-width-decr": 0.26,
            "nose-curve-concave": 0.3,
            "mouth-lowerlip-height-decr": 0.15,
            "eye-bag-height-incr": 0.31,
            "cheek-bones-incr": 0.32,
        },
    ),
    # Second, separately reported cohort. Keep A–F and their original results.
    "G": Subject(
        "old_asian_male",
        0.94,
        67,
        "short04",
        10,
        "brown",
        {
            "head-rectangular": 0.44,
            "nose-volume-incr": 0.47,
            "chin-cleft-incr": 0.5,
            "chin-prognathism-incr": 0.31,
            "eye-bag-incr": 0.46,
            "eye-height2-decr": 0.2,
            "mouth-scale-horiz-incr": 0.44,
            "cheek-inner-decr": 0.44,
        },
    ),
    "H": Subject(
        "young_caucasian_female",
        0.04,
        59,
        "braid01",
        4,
        "green",
        {
            "head-invertedtriangular": 0.51,
            "chin-triangle": 0.4,
            "nose-curve-concave": 0.38,
            "nose-base-up": 0.39,
            "mouth-lowerlip-height-incr": 0.35,
            "eye-scale-incr": 0.36,
            "cheek-bones-incr": 0.28,
            "eyebrows-trans-up": 0.22,
        },
    ),
    "I": Subject(
        "middleage_african_female",
        0.58,
        62,
        "ponytail01",
        9,
        "brown",
        {
            "head-round": 0.48,
            "chin-width-decr": 0.31,
            "chin-height-decr": 0.32,
            "nose-scale-depth-decr": 0.28,
            "nose-nostrils-width-incr": 0.24,
            "mouth-scale-vert-incr": 0.32,
            "eye-corner2-up": 0.25,
            "cheek-volume-incr": 0.47,
        },
    ),
    "J": Subject(
        "old_caucasian_male",
        0.91,
        65,
        "short02",
        2,
        "lightblue",
        {
            "head-oval": 0.51,
            "chin-height-incr": 0.36,
            "nose-curve-convex": 0.39,
            "nose-point-down": 0.37,
            "mouth-scale-horiz-decr": 0.35,
            "mouth-scale-vert-decr": 0.3,
            "eye-height2-decr": 0.22,
            "cheek-volume-decr": 0.45,
        },
    ),
    "K": Subject(
        "young_caucasian_male",
        0.15,
        64,
        "short04",
        2,
        "blue",
        {
            "head-square": 0.54,
            "chin-width-incr": 0.33,
            "nose-scale-depth-incr": 0.28,
            "mouth-scale-horiz-incr": 0.15,
            "eye-corner2-down": 0.18,
            "cheek-volume-decr": 0.31,
        },
    ),
    "L": Subject(
        "young_african_female",
        0.11,
        60,
        "long01",
        7,
        "brown",
        {
            "head-diamond": 0.46,
            "chin-triangle": 0.27,
            "nose-scale-horiz-decr": 0.19,
            "mouth-angles-up": 0.19,
            "eye-height1-incr": 0.23,
            "cheek-volume-incr": 0.25,
        },
    ),
}


# Unseen shapes for the independent camera replay. Keep the initial 12
# subjects unchanged, including consumers that iterate over SUBJECTS.
HOLDOUT_SUBJECTS = {
    "M": Subject(
        "middleage_african_male",
        0.42,
        64,
        "short01",
        5,
        "brownlight",
        {
            "head-triangular": 0.29,
            "chin-width-incr": 0.25,
            "nose-curve-concave": 0.27,
            "mouth-scale-vert-incr": 0.19,
            "eye-height2-decr": 0.17,
            "cheek-volume-incr": 0.27,
        },
    ),
    "N": Subject(
        "old_african_female",
        0.78,
        60,
        "braid01",
        9,
        "brown",
        {
            "head-rectangular": 0.28,
            "chin-height-incr": 0.18,
            "nose-point-up": 0.21,
            "mouth-angles-up": 0.16,
            "eye-bag-incr": 0.29,
            "cheek-bones-incr": 0.33,
        },
    ),
    "O": Subject(
        "old_asian_female",
        0.76,
        62,
        "ponytail01",
        5,
        "brown",
        {
            "head-diamond": 0.22,
            "chin-width-decr": 0.32,
            "nose-curve-convex": 0.27,
            "mouth-scale-horiz-decr": 0.16,
            "eye-corner2-down": 0.20,
            "cheek-volume-incr": 0.21,
        },
    ),
    "P": Subject(
        "old_african_male",
        0.81,
        65,
        "short02",
        3,
        "brownlight",
        {
            "head-oval": 0.38,
            "chin-prominent-incr": 0.26,
            "nose-scale-horiz-incr": 0.24,
            "mouth-scale-vert-decr": 0.27,
            "eye-height2-decr": 0.22,
            "cheek-bones-incr": 0.30,
        },
    ),
    "Q": Subject(
        "middleage_asian_male",
        0.45,
        63,
        "short04",
        4,
        "brown",
        {
            "head-square": 0.31,
            "chin-width-incr": 0.29,
            "nose-curve-convex": 0.21,
            "mouth-angles-up": 0.12,
            "eye-height2-decr": 0.22,
            "cheek-bones-incr": 0.28,
        },
    ),
    "R": Subject(
        "middleage_caucasian_female",
        0.49,
        62,
        "long01",
        7,
        "grey",
        {
            "head-round": 0.34,
            "chin-height-decr": 0.20,
            "nose-point-up": 0.28,
            "mouth-scale-vert-decr": 0.18,
            "eye-corner2-up": 0.14,
            "cheek-volume-incr": 0.25,
        },
    ),
}


@dataclass
class Mesh:
    role: str
    xyz: np.ndarray
    faces: np.ndarray
    uv: np.ndarray  # per corner, so texture seams do not introduce normal seams
    texture: np.ndarray
    blink: np.ndarray
    smile: np.ndarray
    jaw: np.ndarray


def obj(source, group=None):
    xyz, coords, faces, uv = [], [], [], []
    active = None
    for line in source.splitlines():
        if line.startswith("v "):
            xyz.append(line.split()[1:4])
        elif line.startswith("vt "):
            coords.append(line.split()[1:3])
        elif line.startswith("g "):
            active = line.split()[1]
        elif line.startswith("f ") and (group is None or group == active):
            corners = [p.split("/") for p in line.split()[1:]]
            faces.append([int(p[0]) - 1 for p in corners])
            uv.append([int(p[1]) - 1 for p in corners])
    coords = np.asarray(coords, np.float64)
    coords[:, 1] = 1 - coords[:, 1]
    return np.asarray(xyz, np.float64), np.asarray(faces, np.int32), coords[uv]


@lru_cache
def base():
    return obj((HERE / "data/3dobjs/base.obj").read_text(), "body")


@lru_cache
def morph(path):
    values = np.loadtxt(HERE / "data/targets" / (path + ".target"), ndmin=2)
    return values[:, 0].astype(np.int32), values[:, 1:]


def shape(subject):
    _, family, sex = subject.skin.split("_")
    neutral = base()[0].copy()

    def apply(dest, name, weight):
        indices, delta = morph(name)
        dest[indices] += delta * weight

    for stage, weight in [("young", 1 - subject.maturity), ("old", subject.maturity)]:
        apply(neutral, f"macrodetails/{family}-{sex}-{stage}", weight)
    for name, weight in subject.shape.items():
        group = name.split("-")[0]
        if group in ("eye", "cheek"):
            for side in ("r", "l"):
                apply(
                    neutral,
                    f"{'eyes' if group == 'eye' else group}/{side}-{name}",
                    weight,
                )
        else:
            apply(neutral, f"{group}/{name}", weight)
    poses = [neutral]
    for motions in [
        {"eye-left-closure": 1.0, "eye-right-closure": 1.0},
        {
            "mouth-corner-puller": 0.7,
            "mouth-upward-retraction": 0.25,
            "eye-right-slit": 0.09,
            "eye-left-slit": 0.09,
        },
        {"mouth-open": 0.65},
    ]:
        posed = neutral.copy()
        for name, weight in motions.items():
            apply(posed, f"expression/units/{family}/{name}", weight)
        poses.append(posed)
    left = neutral[14598:14670].mean(axis=0)
    right = neutral[14670:14742].mean(axis=0)
    return (
        np.array(poses),
        (left + right) / 2,
        subject.ipd_mm * 0.001 / np.linalg.norm(left - right),
    )


def fit(source, poses):
    """Fit the asset's vertex bindings to each morphed base, including eyelids."""
    scale = np.ones((len(poses), 3))
    bindings = []
    reading = False
    for line in source.splitlines():
        args = line.split()
        if not args or args[0].startswith("#"):
            continue
        if args[0] in ("x_scale", "y_scale", "z_scale"):
            axis = "xyz".index(args[0][0])
            scale[:, axis] = abs(
                poses[:, int(args[1]), axis] - poses[:, int(args[2]), axis]
            ) / float(args[3])
        elif args[0] == "verts":
            reading = True
        elif reading:
            if not args[0].isdecimal():
                if bindings:
                    break
                continue
            bindings.append(args)
    if all(len(row) == 1 for row in bindings):
        return poses[:, [int(row[0]) for row in bindings]]
    data = np.asarray(bindings, float)
    if data.shape[1] != 9:
        raise ValueError("Unsupported hm08 binding format")
    points = poses[:, data[:, :3].astype(int)]
    return (points * data[None, :, 3:6, None]).sum(2) + data[None, :, 6:] * scale[
        :, None, :
    ]


def smooth(poses, faces, uv):
    """One Catmull-Clark step. Shared edges, fixed open boundary at base of neck."""
    count = poses.shape[1]
    pairs = np.stack((faces, np.roll(faces, -1, axis=1)), axis=2).reshape(-1, 2)
    edges, slots, occurrences = np.unique(
        np.sort(pairs, axis=1), axis=0, return_inverse=True, return_counts=True
    )
    slots = slots.ravel()
    centres = poses[:, faces].mean(axis=2)
    mid = poses[:, edges].mean(axis=2)
    split = mid * 2
    for i, points in enumerate(centres):
        np.add.at(split[i], slots, np.repeat(points, 4, axis=0))
    split /= 2 + occurrences[None, :, None]
    accum = np.zeros_like(poses)
    for i in range(len(poses)):
        np.add.at(accum[i], faces.ravel(), np.repeat(centres[i], 4, axis=0))
        np.add.at(accum[i], edges.ravel(), 2 * np.repeat(mid[i], 2, axis=0))
    degrees = np.bincount(faces.ravel(), minlength=count)
    n = np.maximum(degrees, 1)[None, :, None]
    new = (accum / n + (n - 3) * poses) / n
    boundary = edges[occurrences == 1].ravel()
    new[:, boundary] = poses[:, boundary]
    face_points = np.broadcast_to(
        (count + len(edges) + np.arange(len(faces)))[:, None], faces.shape
    )
    edge_points = count + slots.reshape(faces.shape)
    cells = np.stack(
        (faces, edge_points, face_points, np.roll(edge_points, 1, axis=1)), axis=2
    )
    uv_edges = 0.5 * (uv + np.roll(uv, -1, axis=1))
    mapped = np.stack(
        (
            uv,
            uv_edges,
            np.broadcast_to(uv.mean(1, keepdims=True), uv.shape),
            np.roll(uv_edges, 1, axis=1),
        ),
        axis=2,
    )
    return (
        np.concatenate((new, split, centres), axis=1),
        cells.reshape(-1, 4),
        mapped.reshape(-1, 4, 2),
    )


def make_mesh(role, points, cells, uv, texture, subdivide=False):
    if len(cells) != len(uv) or cells.min() < 0 or cells.max() >= points.shape[1]:
        raise ValueError("Invalid mesh indices")
    if subdivide:
        points, cells, uv = smooth(points, cells, uv)
    triangles = [0, 1, 2, 0, 2, 3] if cells.shape[1] == 4 else [0, 1, 2]
    faces = cells[:, triangles].reshape(-1, 3)
    corners = uv[:, triangles].reshape(-1, 3, 2)
    points = points.astype(np.float32)
    return Mesh(
        role,
        points[0],
        np.ascontiguousarray(faces, np.int32),
        np.ascontiguousarray(corners, np.float32),
        texture,
        *(points[1:] - points[0]),
    )


# New geometry is independent of model choice. Additional materials are blended
# from the same synthetic texture atlas, with two distinct variants for visitors.
FOURTH = {
    "S": Subject(
        "middleage_asian_male",
        0.37,
        64,
        "short04",
        7,
        "brown",
        {
            "head-triangular": 0.29,
            "chin-height-incr": 0.15,
            "nose-curve-concave": 0.27,
            "mouth-lowerlip-height-incr": 0.21,
            "eye-height2-decr": 0.17,
            "cheek-volume-incr": 0.28,
        },
    ),
    "T": Subject(
        "young_african_female",
        0.15,
        60.5,
        "long01",
        1,
        "brown",
        {
            "head-round": 0.25,
            "chin-width-incr": 0.23,
            "eye-corner2-down": 0.23,
            "nose-scale-depth-incr": 0.15,
            "mouth-upperlip-height-incr": 0.22,
            "cheek-inner-decr": 0.17,
        },
    ),
    "U": Subject(
        "young_caucasian_female",
        0.21,
        63.5,
        "long01",
        3,
        "grey",
        {
            "head-oval": 0.22,
            "chin-prominent-incr": 0.2,
            "eye-corner2-up": 0.19,
            "nose-point-down": 0.18,
            "cheek-bones-incr": 0.32,
            "eyebrows-trans-down": 0.13,
        },
    ),
    "V": Subject(
        "young_caucasian_male",
        0.12,
        65.5,
        "short04",
        4,
        "brown",
        {
            "head-diamond": 0.28,
            "chin-width-incr": 0.18,
            "nose-scale-depth-incr": 0.21,
            "mouth-scale-horiz-incr": 0.25,
            "cheek-volume-decr": 0.24,
            "eye-height1-incr": 0.12,
        },
    ),
}
MATERIALS = {
    "S": ("young_asian_male", 0.48),
    "T": ("middleage_african_female", 0.39),
    "U": ("young_caucasian_female2", 1.0),
    "V": ("young_caucasian_male2", 1.0),
}


FIFTH = {}
for label, (skin, other, fraction, age, ipd, hair, brows, iris) in PEOPLE.items():
    FIFTH[label] = Subject(skin, age, ipd, hair, brows, iris, traits(label))
    MATERIALS[label] = (other, fraction)


def resident(label):
    if label in FIFTH:
        return FIFTH[label]
    if label in FOURTH:
        return FOURTH[label]
    return HOLDOUT_SUBJECTS[label] if label in HOLDOUT_SUBJECTS else SUBJECTS[label]


def head(label, fringe=False):
    s = resident(label)
    poses, origin, unit = shape(s)
    parts = []
    with ZipFile(HERE / "official.zip") as archive:

        def rgba(name):
            with Image.open(BytesIO(archive.read(name))) as raw:
                return np.asarray(raw.convert("RGBA"))

        _, cells, coords = base()
        xyz = (poses - origin) * unit
        # The source is a full generic mesh. Neither render nor export a body.
        keep = xyz[0, cells, 1].min(1) > -0.15
        keep &= (xyz[0, cells, 1].max(1) > -0.122) | (
            np.abs(xyz[0, cells, 0]).max(1) < 0.061
        )
        used, indices = np.unique(cells[keep], return_inverse=True)
        (skin,) = [
            name
            for name in archive.namelist()
            if name.startswith(f"skins/{s.skin}/") and name.endswith(".png")
        ]
        surface = rgba(skin)
        if label in MATERIALS:
            variant, weight = MATERIALS[label]
            (key,) = [
                name
                for name in archive.namelist()
                if name.startswith(f"skins/{variant}/") and name.endswith(".png")
            ]
            alt = rgba(key)
            surface = np.asarray(
                Image.blend(Image.fromarray(surface), Image.fromarray(alt), weight)
            )
        parts.append(
            make_mesh(
                "skin",
                xyz[:, used],
                indices.reshape(-1, 4),
                coords[keep],
                surface,
                True,
            )
        )
        for role, path, texture in [
            ("eyes", "eyes/high-poly", f"eyes/materials/{s.iris}_eye.png"),
            ("teeth", "teeth/teeth_base", "teeth/teeth_base/teeth.png"),
            ("brows", f"eyebrows/eyebrow{s.brow:03}", None),
            ("lashes", "eyelashes/eyelashes01", None),
            ("hair", "hair/bob01" if fringe else f"hair/{s.hair}", None),
        ]:
            key = path + "/" + path.split("/")[-1]

            def get(suffix, role=role, key=key):
                if role == "eyes":
                    return (HERE / "data" / (key + suffix)).read_text()
                return archive.read(key + suffix).decode("utf8")

            verts, cells, uv = obj(get(".obj"))
            placed = fit(get(".mhclo"), poses)
            if placed.shape[1] != len(verts):
                raise ValueError(key)
            if texture is None:
                (file,) = [
                    row.split()[1]
                    for row in get(".mhmat").splitlines()
                    if row.startswith("diffuseTexture ")
                ]
                texture = path + "/" + file
            parts.append(
                make_mesh(
                    role,
                    (placed - origin) * unit,
                    cells,
                    uv,
                    rgba(texture),
                    role == "eyes",
                )
            )
    return parts
