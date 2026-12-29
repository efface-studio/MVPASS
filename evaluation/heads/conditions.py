"""Independent camera perturbations. No study results enter this schedule."""

from protocol import probe
from render import Lighting

SCENES = {
    "control": {},
    "glasses": {"glasses": True},
    "fringe": {"fringe": True},
    "smile": {"smile": 0.72},
    "roll-left": {"roll": -18},
    "roll-right": {"roll": 18},
    "yaw-left": {"yaw": -45},
    "yaw-right": {"yaw": 45},
    "side-light": {"room": Lighting((-0.95, 0.25, 0.15), 0.95, 0.30)},
    "bright": {"room": Lighting((0.15, 0.32, 0.9), 1.65, 0.64), "background": 228},
    "dim": {"room": Lighting((0.42, 0.34, 1), 0.34, 0.55), "background": 60},
    "backlit": {"room": Lighting((0.5, 0.35, -0.8), 0.88, 0.22), "background": 248},
}


def changes(profile):
    for subject in "ABCDEFGHIJKL":
        for mm in (1000, 2000):
            for label, condition in SCENES.items():
                yield probe(profile, subject, mm, label, **condition)
