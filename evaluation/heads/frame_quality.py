"""Label-independent optical diagnostics on generated RGB input, before inference.

Projection follows the renderer. No face model or matching threshold is tested here.
"""

from functools import lru_cache

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from camera import CAMERAS
from mesh import head
from observations import check
from produce import visits


@lru_cache(maxsize=18)
def landmarks(label):
    # Anterior skin band only. Exclude the hair, neck, ear tips and back of head.
    pieces = head(label)
    skin = next(p for p in pieces if p.role == "skin")
    _, y, z = skin.xyz.T
    front = (y > -0.096) & (y < 0.065) & (z > -0.055)
    eyes = next(p for p in pieces if p.role == "eyes")
    sides = [eyes.xyz[:, 0] < 0, eyes.xyz[:, 0] > 0]

    def sample(role, points):
        if role == "skin":
            return points[front].copy()
        return np.stack([points[side].mean(axis=0) for side in sides])

    return [
        tuple(
            sample(piece.role, v)
            for v in (piece.xyz, piece.smile, piece.blink, piece.jaw)
        )
        for piece in (skin, eyes)
    ]


def project(camera, person, cloud):
    body, smile, blink, jaw = cloud
    pose = person.pose
    points = (
        body + smile * pose.smile + blink * pose.blink + jaw * pose.jaw
    ) @ pose.rotation().T
    x, y, z = points.T
    scale = camera.focal / (person.distance - z)
    return np.column_stack(
        (
            camera.width * 0.5 + scale * (x + person.x),
            camera.height * 0.46 - scale * (y + person.y),
        )
    )


def geometry(camera, person):
    face, eyes = [project(camera, person, part) for part in landmarks(person.label)]
    x0, y0 = np.floor(face.min(axis=0)).astype(int)
    x1, y1 = np.ceil(face.max(axis=0)).astype(int)
    fits = 0 <= x0 < x1 <= camera.width and 0 <= y0 < y1 <= camera.height
    check(np.isfinite(eyes).all() and np.isfinite(face).all(), "projection")
    return {
        "x0": int(max(0, x0)),
        "x1": int(min(camera.width, x1)),
        "y0": int(max(0, y0)),
        "y1": int(min(camera.height, y1)),
        "face_band_px": float(np.ptp(face[:, 0])),
        "eyes_px": float(np.linalg.norm(eyes[1] - eyes[0])),
        "inside": int(fits),
    }


def quality(path, box, *, exposure=None, visit=None, index=None):
    with Image.open(path) as img:
        area = (box["x0"], box["y0"], box["x1"], box["y1"])
        tile = np.array(img.crop(area).convert("L"), dtype=np.float32)
    h, w = tile.shape
    check(min(h, w) >= 4, "unmeasurable input")
    if exposure is not None:
        exposure.sample(visit, index, tile)
    yy, xx = np.mgrid[:h, :w]
    ellipse = ((xx + 0.5 - w / 2) / (w * 0.39)) ** 2 + (
        (yy + 0.5 - h / 2) / (h * 0.39)
    ) ** 2 <= 1
    center = tile[ellipse]
    lo, hi = np.percentile(center, [5, 95])
    gy, gx = np.gradient(gaussian_filter(tile, 0.8))
    return {
        "luma_mean": float(center.mean()),
        "luma_p95_p05": float(hi - lo),
        "clipped_fraction": float(((center <= 2) | (center >= 253)).mean()),
        "edge_rms": float(np.sqrt(np.mean((gx**2 + gy**2)[ellipse]))),
    }


def frames_for(root, visits, *, exposure=None):
    for number, v in enumerate(visits):
        camera = CAMERAS[v.profile]
        for i, step in enumerate(v.frames):
            check(len(step.people) == 1, "expected single-person quality audit")
            tag = f"{number:05}_{i:04}"
            bounds = geometry(camera, step.people[0])
            yield {
                "camera": v.profile,
                "task": v.mode,
                "subject": v.subject,
                "frame": tag,
                "mm": v.mm,
                "condition": v.condition,
                **bounds,
                **quality(
                    root / (tag + ".jpg"), bounds, exposure=exposure, visit=v, index=i
                ),
            }


def campaign(root, study, *, exposure=None):
    for profile in CAMERAS:
        path = root / study / f"{study}-{profile}"
        yield from frames_for(path, visits(study, profile), exposure=exposure)


def summary(rows):
    """Physical projection size is a diagnostic, never an authorization rule."""
    for camera in CAMERAS:
        probes = [r for r in rows if r["camera"] == camera and r["task"] == "probe"]
        check(probes, "missing optical samples")
        yield {
            "camera": camera,
            "probes": len(probes),
            "inside": sum(r["inside"] for r in probes),
            "under_93": sum(r["face_band_px"] < 93 for r in probes),
            "min_face_px": min(r["face_band_px"] for r in probes),
            "max_face_px": max(r["face_band_px"] for r in probes),
            "min_eyes_px": min(r["eyes_px"] for r in probes),
            "min_contrast": min(r["luma_p95_p05"] for r in probes),
            "max_clipped": max(r["clipped_fraction"] for r in probes),
            "min_edge": min(r["edge_rms"] for r in probes),
        }
