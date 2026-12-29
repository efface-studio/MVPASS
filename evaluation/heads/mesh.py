"""Head-only geometry from the CC0 MakeHuman hm08 mesh and adult morph targets.

Metric right-handed space, +Y up and +Z towards the viewer. The origin is
the midpoint between the eye centres. Texture coordinates use a top-left origin.
"""

from functools import lru_cache

import numpy as np

from assets import HERE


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
