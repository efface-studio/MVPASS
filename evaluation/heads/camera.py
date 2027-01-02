"""Declared synthetic camera conditions. None are measured device calibrations."""

import math
from dataclasses import dataclass


@dataclass(frozen=True)
class Camera:
    width: int
    height: int
    fps: int
    long_fov: float  # degrees on the long side, never a diagonal specification
    sigma: float  # camera point spread, standard deviation in output pixels
    noise: float  # approximate RMS on an 8-bit neutral patch

    @property
    def focal(self):
        return max(self.width, self.height) / (
            2 * math.tan(math.radians(self.long_fov / 2))
        )

    def pixels(self, distance, size=0.15):
        """Pinhole estimate at the eye plane, not a detector measurement."""
        return self.focal * size / distance

    def stamp(self, exposure):
        return round(1000 * exposure / self.fps)


CAMERAS = {
    "hd": Camera(1280, 720, 30, 76, 0.85, 4.0),
    "fhd": Camera(1920, 1080, 30, 76, 0.6, 2.8),
    "upright": Camera(1080, 1920, 30, 76, 0.6, 2.8),
    "wide": Camera(1920, 1080, 30, 106, 0.6, 2.8),
    "five": Camera(2592, 1944, 30, 76, 0.6, 2.8),
    "fast": Camera(1920, 1080, 60, 76, 0.42, 1.6),
}
