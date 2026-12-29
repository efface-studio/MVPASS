"""A registered virtual depth imager, not an Apple depth or infrared recording."""

import numpy as np


def sample_depth(metric, seed, *, mode="mesh"):
    if metric.shape != (1080, 1920):
        raise ValueError("Depth reference requires landscape 1080p")
    if mode not in ("mesh", "plane", "absent"):
        raise ValueError(mode)
    # Independent grid at the centre ray of each 3x3 area. Do not average
    # across silhouettes or fill disocclusions with the subject's range.
    z = metric[1::3, 1::3].copy()
    valid = np.isfinite(z)
    rng = np.random.default_rng(seed)
    if mode == "absent":
        return np.zeros_like(z, dtype="<u2")
    values = z[valid]
    if mode == "plane":
        # Negative control: same visible RGB but a constant-range surface.
        values.fill(np.median(values))
    # Integer millimetres. Precision and dropouts are controlled assumptions.
    noise = rng.standard_normal(len(values)) * (0.65 + 1.5 * values**2)
    measured = np.clip(np.rint(1000 * values + noise), 1, 65535)
    measured[rng.random(len(values)) < 0.01] = 0
    out = np.zeros_like(z, dtype="<u2")
    out[valid] = measured
    return out
