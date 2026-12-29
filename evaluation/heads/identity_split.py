"""Verify this set has disjoint neutral facial geometry and skin atlases.

Only digests and aggregate distances leave this check. All geometry is synthetic.
"""

import hashlib

import numpy as np

from fifth_specs import PEOPLE
from mesh import FOURTH, HOLDOUT_SUBJECTS, SUBJECTS, head, resident, shape
from observations import check

EARLIER = tuple(SUBJECTS) + tuple(HOLDOUT_SUBJECTS) + tuple(FOURTH)


def digest(values):
    return hashlib.sha256(np.ascontiguousarray(values)).hexdigest()


def neutral(subject):
    poses, origin, unit = shape(subject)
    xyz = (poses[0] - origin) * unit
    # The same anterior face region defined against the neutral reference.
    x, y, z = xyz.T
    mask = (abs(x) < 0.071) & (y > -0.083) & (y < 0.047) & (z > -0.029)
    check(mask.sum() > 250, "too few facial vertices")
    return xyz, mask


def rms_mm(left, right):
    a, ma = left
    b, mb = right
    common = ma & mb
    check(common.sum() > 250, "too few common facial vertices")
    return float(np.sqrt(np.square(a[common] - b[common]).sum(axis=1).mean()) * 1000)


def audit():
    labels = EARLIER + tuple(PEOPLE)
    check(
        len(EARLIER) == 22 and len(PEOPLE) == 10 and len(set(labels)) == 32,
        "identity naming collision",
    )
    geometry = {label: neutral(resident(label)) for label in labels}
    meshes = set()
    skins = set()
    for label in labels:
        skin = next(m for m in head(label) if m.role == "skin")
        # Round the neutral cut mesh to 0.01 mm before hashing.
        mesh = digest(np.rint(skin.xyz * 1e5).astype("<i4"))
        material = digest(skin.texture)
        reserved = label in PEOPLE
        if reserved:
            check(
                mesh not in meshes and material not in skins,
                "duplicate geometry or atlas",
            )
        meshes.add(mesh)
        skins.add(material)
        distances = {
            other: rms_mm(geometry[label], geometry[other])
            for other in labels
            if other != label
        }
        if reserved:
            check(min(distances.values()) > 0.01, "effectively identical neutral face")
        yield {
            "set": "fifth" if reserved else "previous",
            "id": label,
            "skin_mesh_sha256": mesh,
            "skin_rgba_sha256": material,
            "min_previous_rms_mm": min(v for k, v in distances.items() if k in EARLIER),
            "min_fifth_rms_mm": min(v for k, v in distances.items() if k in PEOPLE),
        }
