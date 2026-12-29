"""Fourth reserve: unseen references and unknown visitors on common optics."""

from dataclasses import replace

from protocol import probe, references
from render import Lighting

SEED = "off-axis-448-four"
ENROLL = "ADGIST"
VISITORS = ENROLL + "EFUV"
ENTRY = Lighting((0.41, 0.61, 0.71), 0.91, 0.63)
SCHEDULE = (
    ("offset", 820, -8, 0, 5, False, Lighting((-0.8, 0.31, 0.58), 0.93, 0.50), 181),
    ("eyewear", 1150, 12, -6, 3, True, Lighting((0.51, 0.4, 0.77), 0.83, 0.48), 174),
    ("dusk", 1490, -23, 7, -2, False, Lighting((-0.38, 0.65, 0.43), 0.54, 0.58), 113),
    ("above", 1950, 0, 10, -6, False, Lighting((-0.22, 0.35, 0.92), 0.92, 0.52), 221),
)


def fourth(profile):
    for v in references(profile, ENROLL):
        frames = []
        for frame in v.frames:
            person = frame.people[0]
            revised = replace(
                person, x=0.018, y=-0.008, pose=replace(person.pose, roll=2.0)
            )
            frames.append(
                replace(frame, people=(revised,), light=ENTRY, background=202)
            )
        yield replace(v, frames=tuple(frames))
    for person in VISITORS:
        for condition, mm, yaw, pitch, roll, glasses, light, background in SCHEDULE:
            visit = probe(
                profile,
                person,
                mm,
                condition,
                yaw,
                pitch,
                roll,
                glasses,
                smile=0.11,
                room=light,
                background=background,
            )
            frames = []
            for i, frame in enumerate(visit.frames):
                sample = replace(
                    frame.people[0], x=0.047 - 0.005 * i, y=0.012 + 0.003 * i
                )
                frames.append(replace(frame, people=(sample,)))
            yield replace(visit, frames=tuple(frames))
