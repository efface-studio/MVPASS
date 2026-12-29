"""Fixed mesh-only control exercise. No camera rendering or biometric engine."""

from dataclasses import replace

import numpy as np

from mesh import SUBJECTS, head
from observations import check
from render import Pose

# Each control varies exactly one axis. Nothing here depends on a replay,
# a user instruction, challenge, or the result of an identity comparison.
CONTROLS = {
    "blink": ("blink", 1.0),
    "jaw": ("jaw", 1.0),
    "smile": ("smile", 1.0),
    "left": ("yaw", -15.0),
    "right": ("yaw", 15.0),
    "up": ("pitch", 12.0),
    "down": ("pitch", -12.0),
}
PHASES = (0.0, 0.5, 1.0, 0.5, 0.0)


def displacement(skin, label):
    # Ignore the neck, which uses a separate blend when rendered.
    keep = skin.xyz[:, 1] > -0.09
    base = skin.xyz[keep]
    channel, amplitude = CONTROLS[label]
    steps = []
    for phase in PHASES:
        pose = replace(Pose(), **{channel: phase * amplitude})
        rotation = pose.rotation()
        check(
            np.allclose(rotation.T @ rotation, np.eye(3), atol=1e-6)
            and np.isclose(np.linalg.det(rotation), 1.0),
            "invalid rigid pose",
        )
        points = base
        if channel in ("blink", "jaw", "smile"):
            points = points + getattr(skin, channel)[keep] * getattr(pose, channel)
        delta = (points @ rotation.T) - base
        check(np.isfinite(delta).all(), "non-finite control")
        steps.append(delta)
    mm = np.linalg.norm(np.array(steps), axis=2) * 1000
    peak = mm.max(axis=1)
    check(
        peak[0] == peak[-1] == 0
        and 0 < peak[1] < peak[2]
        and np.array_equal(steps[1], steps[3]),
        "incomplete movement",
    )
    return float(peak[2]), float(base[mm[2].argmax(), 1] * 1000), steps[2]


def controls():
    for subject in sorted(SUBJECTS):
        skin = head(subject)[0]
        check(skin.role == "skin", "unexpected mesh")
        data = {label: displacement(skin, label) for label in CONTROLS}
        check(data["blink"][1] > data["jaw"][1], "unexpected deformation region")
        for a, b in (("left", "right"), ("up", "down")):
            check(np.isclose(data[a][0], data[b][0], atol=1e-4), "asymmetry")
            check(not np.array_equal(data[a][2], data[b][2]), "duplicated direction")
        for label, (peak, y, _) in data.items():
            yield {
                "subject": subject,
                "control": label,
                "states": len(PHASES),
                "max_displacement_mm": peak,
                "peak_y_from_eye_level_mm": y,
            }
