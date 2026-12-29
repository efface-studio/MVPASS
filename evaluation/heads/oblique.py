"""Predeclared transfer study for oblique views. Three fixed camera pairs."""

from arc import SUBJECTS, TRANSFER_CAMERAS
from protocol import Lighting, probe, references

PAIRINGS = {
    "standard": ("fhd", "hd"),
    "field": ("wide", "five"),
    "rate": ("upright", "fast"),
}

# Each angle has the same signed tilt, roll and illumination on both sides.
# Render the entire person and camera noise anew, independent of the gallery.
POSES = (
    (35, 5, -6, Lighting((0.2, 0.56, 0.9), 0.91, 0.49)),
    (40, -5, 4, Lighting((-0.35, 0.42, 1), 1.18, 0.47)),
    (45, 3, 5, Lighting((0.12, 0.36, 0.84), 1.07, 0.44)),
)


def transfer(profile):
    if profile not in TRANSFER_CAMERAS:
        raise ValueError("invalid transfer camera")
    yield from references(profile, SUBJECTS)
    for visitor in "ABCDEFGHIJKL":
        for mm in (1000, 2000):
            for degrees, tilt, roll, light in POSES:
                for sign, hand in ((-1, "left"), (1, "right")):
                    yield probe(
                        profile,
                        visitor,
                        mm,
                        f"yaw-{hand}-{degrees}",
                        yaw=sign * degrees,
                        pitch=tilt,
                        roll=roll,
                        room=light,
                        background=143,
                    )
