"""Recorded trajectories independent of the unpredictable camera challenge."""

import math
from dataclasses import replace

from camera import CAMERAS
from protocol import ROOM, Exposure, Visit
from render import Lighting, Pose
from scene import Placement

ATTEMPTS = "ABCDGHIJ"
VISITORS = "ABCDEFGHIJKL"


def sweep(t):
    """Look forward, then make a gentle continuous oval, then face the lens."""
    stage = min(1.0, max(0.0, (t - 1.0) / 4.0))
    blend = min(1.0, stage * 7, (1 - stage) * 7)
    blend = 0.5 - 0.5 * math.cos(math.pi * blend)
    yaw = 23 * math.cos(stage * math.tau) * blend
    pitch = 16 * math.sin(stage * math.tau) * blend
    return Pose(
        yaw + 0.6 * math.sin(t * 3),
        pitch + 0.4 * math.cos(t * 4),
        2 * math.sin(t * 2),
        blink=max(0.0, 1 - abs(t - 3.63) / 0.115),
        smile=0.1 + 0.06 * math.sin(t * 2.1),
    )


def repeat_sweep(t):
    # A second natural attempt in the opposite direction after returning to
    # centre. Preserve the complete first attempt including its timestamps.
    if t <= 5.4:
        return sweep(t)
    pose = sweep(t - 4.8)
    return replace(pose, yaw=-pose.yaw, roll=-pose.roll)


def sequence(profile, short=False, repeat=False):
    camera = CAMERAS[profile]
    for mm in (650,) if short else (650, 1000):
        for visitor in ATTEMPTS:
            capture = []
            for i in range(154 if repeat else 82):
                ms = camera.stamp(i * (camera.fps // 15))
                t = ms / 1000
                p = Placement(
                    visitor,
                    mm / 1000 + 0.004 * math.cos(t * 3),
                    repeat_sweep(t) if repeat else sweep(t),
                    0.003 * math.sin(t * 2),
                    0.003 * math.cos(t * 3),
                )
                capture.append(Exposure(ms, (p,), Lighting()))
            yield Visit(
                "enroll",
                profile,
                visitor,
                mm,
                "repeat" if repeat else "sweep",
                tuple(capture),
            )
    for visitor in VISITORS:
        for mm in (1000,) if short else (500, 1000, 1500, 2000):
            capture = []
            for i in range(16):
                ms = camera.stamp(i * (camera.fps // 10))
                t = ms / 1000
                pose = Pose(
                    4 * math.sin(t * 2.9),
                    2 * math.sin(t * 2),
                    1.5 * math.cos(t * 5),
                    smile=0.21,
                )
                p = Placement(
                    visitor,
                    mm / 1000 + 0.009 * math.cos(t * 2),
                    pose,
                    0.009 * math.sin(t * 3) - 0.004,
                    0.003 * math.cos(t),
                )
                capture.append(Exposure(ms, (p,), ROOM, 185))
            yield Visit("scan", profile, visitor, mm, "arrival", tuple(capture))
