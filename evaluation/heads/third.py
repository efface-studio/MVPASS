"""Independent, paired validation on a changed six-person registration set."""

from dataclasses import replace

from protocol import probe, references
from render import Lighting

SEED = "new-roster-448-v3"
ENROLL = "CDGHIJ"
VISITORS = ENROLL + "EFQR"
KEY = Lighting((0.18, 0.62, 0.75), 0.93, 0.52)
SCHEDULE = (
    ("near", 910, 7, -3, 2, False, KEY, 191),
    ("far", 1980, 7, -3, 2, False, KEY, 191),
    ("reading", 1280, -16, 6, -5, True, Lighting((-0.39, 0.28, 0.74), 0.89, 0.53), 158),
    ("sidelight", 1560, 24, 9, 3, False, Lighting((0.82, 0.34, 0.21), 1.05, 0.39), 208),
)


def third(profile):
    # Fresh enrollment render; never copy a successful subset from another run.
    for ref in references(profile, ENROLL):
        revised = []
        for frame in ref.frames:
            p = frame.people[0]
            subject = replace(p, x=-0.006, y=0.005, pose=replace(p.pose, roll=-1.5))
            revised.append(replace(frame, people=(subject,), light=KEY, background=185))
        yield replace(ref, frames=tuple(revised))
    for label in VISITORS:
        for key, mm, yaw, pitch, roll, glasses, lighting, background in SCHEDULE:
            visit = probe(
                profile,
                label,
                mm,
                key,
                yaw,
                pitch,
                roll,
                glasses,
                smile=0.035,
                room=lighting,
                background=background,
            )
            frames = []
            for i, frame in enumerate(visit.frames):
                p = frame.people[0]
                child = replace(p, x=-0.024 + 0.003 * i, y=-0.005 + 0.001 * i)
                frames.append(replace(frame, people=(child,)))
            yield replace(visit, frames=tuple(frames))
