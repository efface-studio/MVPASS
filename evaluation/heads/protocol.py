"""Preregistered exposure schedule. Never pick frames based on detector scores."""

import math
from dataclasses import dataclass

from camera import CAMERAS
from render import Lighting, Pose
from scene import Placement

ENROLLED = "ABCD"
SUBJECTS = ENROLLED + "EF"
DISTANCES = (500, 1000, 1500, 2000)
VIEWS = {
    "front": (0, 0),
    "left": (-30, 0),
    "right": (30, 0),
    "up": (0, 15),
    "down": (0, -15),
}
REFERENCE = [(0, 0), (-20, 0), (20, 0), (0, 12), (0, -12)]
ROOM = Lighting((0.42, 0.34, 1), 0.99, 0.55)


@dataclass(frozen=True)
class Exposure:
    ms: int
    people: tuple[Placement, ...]
    light: Lighting
    background: int = 198


@dataclass(frozen=True)
class Visit:
    mode: str
    profile: str
    subject: str
    mm: int
    condition: str
    frames: tuple[Exposure, ...]


def references(profile, enrolled=ENROLLED):
    """One 5-view set per registered subject at each enrollment distance."""
    for mm in (650, 1000):
        for visitor in enrolled:
            views = tuple(
                Exposure(
                    i * 400,
                    (Placement(visitor, mm / 1000, Pose(yaw, pitch)),),
                    Lighting(),
                )
                for i, (yaw, pitch) in enumerate(REFERENCE)
            )
            yield Visit("reference", profile, visitor, mm, "five", views)


def probe(
    profile,
    visitor,
    mm,
    condition,
    yaw=0,
    pitch=0,
    roll=0,
    glasses=False,
    fringe=False,
    smile=0.09,
    room=ROOM,
    background=178,
):
    camera = CAMERAS[profile]
    frames = []
    for i in range(3):
        # Camera timestamps are multiples of real frame periods. These are
        # consecutive analysis samples, not three copies of one photograph.
        ms = camera.stamp(i * (camera.fps // 10))
        pose = Pose(
            yaw + 0.8 * (i - 1),
            pitch + 0.7 * math.sin(i + 1),
            roll + 0.8 - i * 0.3,
            smile=smile + 0.015 * i,
            glasses=glasses,
            fringe=fringe,
        )
        p = Placement(
            visitor,
            mm / 1000 + 0.002 * (i - 1),
            pose,
            0.007 + 0.002 * i,
            0.003 - 0.001 * i,
        )
        frames.append(Exposure(ms, (p,), room, background))
    return Visit("probe", profile, visitor, mm, condition, tuple(frames))


def core(profile, smoke=False, extended=False):
    yield from references(profile, "ABCDGHIJ" if extended else ENROLLED)
    for visitor in "ABCDEFGHIJKL" if extended else SUBJECTS:
        for mm in (1000,) if smoke else DISTANCES:
            for name, (yaw, pitch) in VIEWS.items():
                yield probe(profile, visitor, mm, name, yaw, pitch)
