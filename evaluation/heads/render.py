"""Metric, perspective 3D rendering with independently projected surface depth."""

from dataclasses import dataclass

import numpy as np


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
