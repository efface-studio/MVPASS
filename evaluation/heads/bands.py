"""Extra distance sweep. A pixel band is assigned only after face detection."""

from protocol import VIEWS, probe, references

# Include observations beyond the 2m goal only as a sensitivity check.
DISTANCE_MM = (1450, 1600, 1700, 1800, 1900, 2050, 2150, 2250, 2350, 2450, 2550, 2650)


def sweep(profile):
    yield from references(profile, "ABCDGHIJ")
    for subject in "ABCDEFGHIJKL":
        for mm in DISTANCE_MM:
            for label, (yaw, pitch) in VIEWS.items():
                yield probe(profile, subject, mm, label, yaw, pitch)
