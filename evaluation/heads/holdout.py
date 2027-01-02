"""Prospective RGB visit schedule. No outcomes, scores, or camera tuning inputs."""

from dataclasses import replace

from protocol import ENROLLED, SUBJECTS, probe, references
from render import Lighting

SEED = "holdout-448-v1"
# The number of clips is intentionally fixed before any replay. These are
# composite scenes, not independent ablations of any one nuisance variable.
SCENES = (
    ("entry", 720, 4, 2, 0, False, 0.04, Lighting((-0.3, 0.51, 0.81), 1.02, 0.50), 187),
    (
        "spectacles",
        920,
        -24,
        0,
        -7,
        True,
        0.12,
        Lighting((-0.33, 0.5, 0.91), 1, 0.55),
        168,
    ),
    (
        "window",
        1260,
        23,
        3,
        2,
        False,
        0.08,
        Lighting((0.78, 0.31, 0.52), 0.94, 0.40),
        207,
    ),
    (
        "backlit",
        1620,
        -3,
        12,
        -2,
        False,
        0.03,
        Lighting((0.50, 0.37, -0.52), 0.86, 0.35),
        238,
    ),
    (
        "distant",
        1930,
        5,
        -12,
        4,
        False,
        0.15,
        Lighting((0.41, 0.64, 0.81), 1.01, 0.53),
        161,
    ),
)


def holdout(profile):
    yield from references(profile, ENROLLED)
    for visitor in SUBJECTS + "MN":
        for name, mm, yaw, pitch, roll, glasses, smile, light, background in SCENES:
            visit = probe(
                profile,
                visitor,
                mm,
                name,
                yaw,
                pitch,
                roll,
                glasses,
                smile=smile,
                room=light,
                background=background,
            )
            frames = []
            for i, frame in enumerate(visit.frames):
                p = frame.people[0]
                child = replace(p, x=-0.017 + 0.002 * i, y=0.004 - 0.0015 * i)
                frames.append(replace(frame, people=(child,)))
            yield replace(visit, frames=tuple(frames))
