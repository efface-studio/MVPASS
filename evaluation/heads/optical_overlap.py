"""Input-only negative control. Compare luma change, never predict identities.

This module accepts only generated image patches grouped by the renderer.
No recognition code, learned features, scores or camera logs are consumed.
"""

from collections import defaultdict
from itertools import combinations

import numpy as np
from PIL import Image

from observations import check, unique


def pixels(tile, size=40):
    # Standard crop/output size and central ellipse limit background influence.
    yy, xx = np.mgrid[:size, :size]
    radius = (xx + 0.5 - size / 2) ** 2 + (yy + 0.5 - size / 2) ** 2
    sample = Image.fromarray(tile).resize((size, size), Image.Resampling.BILINEAR)
    return np.asarray(sample, dtype=np.float32)[radius <= (size * 0.39) ** 2]


def rms(a, b):
    return float(np.sqrt(np.mean((a - b) ** 2)))


def contrasts(patches):
    """Compare changes among same-visit frames vs changes at fixed time."""
    within, across = [], []
    check(
        len(patches) >= 2 and all(len(v) == 3 for v in patches.values()),
        "incomplete pixel groups",
    )
    for series in patches.values():
        within.extend(rms(a, b) for a, b in combinations(series, 2))
    for a, b in combinations(patches.values(), 2):
        across.extend(rms(i, j) for i, j in zip(a, b, strict=True))
    p95 = float(np.percentile(within, 95))
    return {
        "within_pairs": len(within),
        "within_median": float(np.median(within)),
        "within_p95": p95,
        "between_pairs": len(across),
        "between_min": min(across),
        "between_p05": float(np.percentile(across, 5)),
        "between_median": float(np.median(across)),
        "same_pixels": across.count(0),
        "within_noise": sum(d <= p95 for d in across),
    }


class Exposure:
    def __init__(self):
        self.scene = defaultdict(dict)

    def sample(self, visit, index, tile):
        if visit.mode == "probe":
            key = (visit.profile, visit.mm, visit.condition, visit.subject)
            unique(self.scene[key], index, pixels(tile))

    def summary(self):
        scenes = defaultdict(dict)
        for (profile, mm, condition, person), frames in self.scene.items():
            check(set(frames) == {0, 1, 2}, "unexpected frame sequence")
            unique(
                scenes[profile, mm, condition], person, [frames[i] for i in range(3)]
            )
        for (profile, mm, condition), patches in sorted(scenes.items()):
            yield {
                "camera": profile,
                "mm": mm,
                "condition": condition,
                **contrasts(patches),
            }
