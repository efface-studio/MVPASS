"""Generate new exposures from geometry. No rescaling or reuse of a reference photo."""

from dataclasses import dataclass

import numpy as np
from scipy.ndimage import gaussian_filter

from camera import Camera
from render import Lighting, Pose, draw


@dataclass(frozen=True)
class Placement:
    label: str
    distance: float
    pose: Pose
    x: float = 0  # offset from the optical axis, metres at the eye plane
    y: float = 0


def image(
    camera: Camera, visitors, light: Lighting, seed, background=198, with_depth=False
):
    """Render a full-size sensor frame. Work on subregions to bound CPU and RAM."""
    w, h = camera.width, camera.height
    frame = np.empty((h, w, 3), np.uint8)
    frame[:] = [background - 8, background, min(255, background + 6)]
    depth = np.full((h, w), np.inf, dtype=np.float32)
    rng = np.random.default_rng(seed)
    for v in sorted(visitors, key=lambda p: p.distance, reverse=True):
        scale = camera.focal / v.distance
        cx, cy = w * 0.5 + v.x * scale, h * 0.46 - v.y * scale
        # Extra room for the shoulders. This is a scissor rectangle, not an
        # input crop. Detection always sees the entire original projection.
        dx = int(0.32 * scale + 6)
        x0, x1 = max(0, int(cx) - dx), min(w, int(cx) + dx)
        y0 = max(0, int(cy - 0.235 * scale) - 6)
        if y0 >= h or x0 >= x1:
            continue
        patch = frame[y0:, x0:x1]
        z = depth[y0:, x0:x1]
        rgb, metric = draw(
            v.label,
            v.pose,
            x1 - x0,
            h - y0,
            camera.focal,
            v.distance,
            light,
            ((w - x1 - x0) * 0.5, h * 0.46 - (y0 + h) * 0.5),
            samples=2 if scale <= 1024 else 1,
            offset=(v.x, v.y),
        )
        visible = (rgb[:, :, 3] > 0) & (metric < z)
        z[visible] = metric[visible]
        alpha = (rgb[:, :, 3:] / 255.0).astype(np.float32) * visible[:, :, None]
        linear = rgb[:, :, :3] * alpha + patch * (1 - alpha)
        # Approximate optical defocus before the sensor readout. Darkness
        # increases grain. Both are assumptions, not a particular ISP model.
        linear = gaussian_filter(
            linear, sigma=(camera.sigma, camera.sigma, 0), mode="nearest"
        )
        noise = rng.standard_normal((*z.shape, 1), dtype=np.float32)
        noise *= camera.noise / np.sqrt(light.exposure)
        linear += noise * (gaussian_filter(alpha[:, :, 0], 1.0)[:, :, None])
        patch[:] = np.clip(linear + 0.5, 0, 255).astype(np.uint8)
    if not with_depth:
        return frame, None
    return frame, depth
