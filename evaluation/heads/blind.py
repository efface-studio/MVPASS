"""Hold posture and sensor noise fixed for the four lighting/eyewear controls."""

from dataclasses import replace

from protocol import ENROLLED, SUBJECTS, probe, references
from render import Lighting

SEED = "separate-replay-448-v2"
PRIMARY = Lighting((-0.22, 0.41, 0.96), 1.00, 0.56)
SCENES = (
    ("control", 1100, 0, 0, 0, False, PRIMARY, 188),
    ("glasses", 1100, 0, 0, 0, True, PRIMARY, 188),
    ("backlight", 1100, 0, 0, 0, False, Lighting((0.25, 0.42, -0.76), 0.91, 0.35), 245),
    ("dim", 1100, 0, 0, 0, False, Lighting((-0.22, 0.41, 0.96), 0.53, 0.56), 99),
    ("turn", 1780, -19, -7, 6, False, PRIMARY, 188),
)


def blind(profile):
    yield from references(profile, ENROLLED)
    yield from expose(profile, SUBJECTS + "OP")


def expose(profile, visitors):
    for visitor in visitors:
        for condition, mm, yaw, pitch, roll, glasses, light, background in SCENES:
            visit = probe(
                profile,
                visitor,
                mm,
                condition,
                yaw,
                pitch,
                roll,
                glasses,
                smile=0.06,
                room=light,
                background=background,
            )
            frames = []
            for i, frame in enumerate(visit.frames):
                child = replace(
                    frame.people[0], x=0.018 - 0.004 * i, y=-0.003 + 0.001 * i
                )
                frames.append(replace(frame, people=(child,)))
            yield replace(visit, frames=tuple(frames))
