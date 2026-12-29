"""Set five. A new enrollment and independent visits for all ten subjects."""

from dataclasses import replace

from fifth_specs import SLOTS
from protocol import probe, references
from render import Lighting

ENROLL = "BCHITG"
VISITORS = tuple(SLOTS)
ENTRY = Lighting((-0.32, 0.37, 0.88), 0.98, 0.51)

SCHEDULE = (
    ("counter", 730, 13, 4, 0, False, Lighting((0.48, 0.35, 0.79), 0.86, 0.54), 183),
    (
        "doorway",
        1230,
        -19,
        -8,
        7,
        False,
        Lighting((-0.47, 0.51, 0.42), 0.70, 0.60),
        233,
    ),
    ("lenses", 1420, 17, 0, -4, True, Lighting((-0.14, 0.65, 0.68), 1.03, 0.46), 155),
    ("corridor", 2000, -10, 8, 1, False, Lighting((0.30, 0.19, 0.91), 0.81, 0.59), 198),
)


def fifth(profile):
    for v in references(profile, ENROLL):
        frames = []
        for frame in v.frames:
            person = frame.people[0]
            ref = replace(
                person,
                label=SLOTS[v.subject],
                x=-0.011,
                y=0.003,
                pose=replace(person.pose, roll=-1.0),
            )
            frames.append(replace(frame, people=(ref,), light=ENTRY, background=171))
        yield replace(v, frames=tuple(frames))
    for person in VISITORS:
        for scene, mm, yaw, pitch, roll, glasses, light, background in SCHEDULE:
            v = probe(
                profile,
                person,
                mm,
                scene,
                yaw,
                pitch,
                roll,
                glasses,
                smile=0.07,
                room=light,
                background=background,
            )
            frames = []
            for i, frame in enumerate(v.frames):
                sample = replace(
                    frame.people[0],
                    label=SLOTS[person],
                    x=-0.032 + 0.006 * i,
                    y=-0.003 - 0.001 * i,
                )
                frames.append(replace(frame, people=(sample,)))
            yield replace(v, frames=tuple(frames))
